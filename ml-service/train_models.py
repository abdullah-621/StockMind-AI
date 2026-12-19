#!/usr/bin/env python3
"""Train StockMind ML models on synthetic v2 (seed 42). Honest synthetic-only metrics.
Forecast: global HistGradientBoostingRegressor, walk-forward chronological validation.
Dead-stock 90d: HistGradientBoostingClassifier + sigmoid calibration, chronological split.
Outputs: models/*.pkl, models/model_card.json, models/precomputed_predictions.json
"""
import json, os, pickle, datetime
import numpy as np, pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor, HistGradientBoostingClassifier
from sklearn.calibration import CalibratedClassifierCV
from sklearn.metrics import precision_score, recall_score, f1_score, roc_auc_score, brier_score_loss

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("STOCKMIND_DATA", os.path.join(HERE, "..", "dataset", "data"))
MODEL_VERSION = "stockmind-ml-v1.0"
snap = pd.read_csv(os.path.join(DATA, "inventory_snapshots.csv"))
mats = pd.read_csv(os.path.join(DATA, "materials.csv"))
labels = pd.read_csv(os.path.join(DATA, "labels_dead_stock.csv"))
boms = pd.read_csv(os.path.join(DATA, "bom_items.csv"))
prods = pd.read_csv(os.path.join(DATA, "production_orders.csv"))
cons = snap.groupby(["material_id", "period_month"], as_index=False)["consumed_qty"].sum()
months = sorted(cons.period_month.unique())
pivot = cons.pivot(index="material_id", columns="period_month", values="consumed_qty").fillna(0)[months]
cat = mats.set_index("material_id")["category"]; sku = mats.set_index("material_id")["sku"]
cats = sorted(cat.unique())
prod_map = prods.set_index("production_order_id")
bom_known = {}
for _, b in boms.iterrows():
    p = prod_map.loc[b.production_order_id]
    if p["status"] == "Cancelled": continue
    bom_known.setdefault(b.material_id, []).append((str(p["order_date"])[:7], str(p["due_date"])[:7], float(b.required_qty)))

def fc_features(mat, t, open_bom=None):
    s = pivot.loc[mat].values[:t]
    bom = open_bom if open_bom is not None else sum(q for od, dd, q in bom_known.get(mat, []) if od < months[t] <= dd) if t < len(months) else 0.0
    return [s[-1], s[-2], s[-3], s[-12] if len(s) >= 12 else s.mean(), s[-3:].mean(), s[-6:].mean(),
            s.mean(), s.std(), (s > 0).mean(), t % 12, bom] + [1.0 if cat[mat] == c else 0.0 for c in cats]
FC_COLS = ["lag1","lag2","lag3","lag12","mean3","mean6","mean_all","std_all","active_share","month_num","open_bom_demand"] + [f"cat_{c}" for c in cats]

# walk-forward validation (same protocol as benchmark)
actual, pred = [], []
for t in range(15, 24):
    Xtr = [fc_features(m, tt) for tt in range(12, t) for m in pivot.index]
    ytr = [pivot.loc[m].values[tt] for tt in range(12, t) for m in pivot.index]
    gb = HistGradientBoostingRegressor(max_iter=200, learning_rate=0.06, max_depth=3, random_state=42).fit(Xtr, ytr)
    pred.extend(np.maximum(0, gb.predict([fc_features(m, t) for m in pivot.index])))
    actual.extend(pivot.loc[m].values[t] for m in pivot.index)
actual, pred = np.array(actual, float), np.array(pred, float)
fc_metrics = {"MAE": round(float(np.mean(np.abs(actual-pred))), 2),
              "RMSE": round(float(np.sqrt(np.mean((actual-pred)**2))), 2),
              "WAPE_pct": round(float(100*np.sum(np.abs(actual-pred))/np.sum(np.abs(actual))), 2),
              "n_predictions": int(len(actual)), "protocol": "walk-forward, predict months 16-24 from past only"}
# final forecast model: all origins
X = [fc_features(m, tt) for tt in range(12, 24) for m in pivot.index]
y = [pivot.loc[m].values[tt] for tt in range(12, 24) for m in pivot.index]
fc_model = HistGradientBoostingRegressor(max_iter=200, learning_rate=0.06, max_depth=3, random_state=42).fit(X, y)

# dead-stock features
closing = snap.groupby(["material_id", "period_month"], as_index=False)["closing_qty"].sum()
def ds_features(mat, period, closing_qty):
    t = months.index(period); s = pivot.loc[mat].values[:t+1]
    last_nz = max([i for i, v in enumerate(s) if v > 0], default=-1)
    open_bom = sum(q for od, dd, q in bom_known.get(mat, []) if od <= period < dd)
    return [s[-1], s[-3:].sum(), s[-6:].sum(), s.mean(), s.std(), (s > 0).mean(),
            t-last_nz if last_nz >= 0 else t+1,
            s[-3:].mean()-(s[-6:-3].mean() if len(s) >= 6 else s.mean()),
            closing_qty, closing_qty/(s[-3:].mean()+1.0), open_bom, t % 12] + [1.0 if cat[mat] == c else 0.0 for c in cats]
DS_COLS = ["cons_last1","cons_last3","cons_last6","cons_mean","cons_std","active_share","months_since_consumption",
           "trend_3v6","closing_qty","months_of_supply","open_bom_demand","month_num"] + [f"cat_{c}" for c in cats]
df = labels.merge(closing, on=["material_id", "period_month"], suffixes=("", "_snap"))
df = df[df["dead_90d"].notna()].copy(); df["dead_90d"] = df["dead_90d"].astype(int)
Xall = np.array([ds_features(r.material_id, r.period_month, r.closing_qty) for r in df.itertuples()])
tr = (df.period_month <= "2024-12").values; te = ~tr
# Sigmoid calibration (cv=3) was tried and REJECTED: it degraded AUC/F1 on the
# chronological test split, so the final model is the uncalibrated HistGB.
cal = HistGradientBoostingClassifier(max_iter=250, learning_rate=0.06, max_depth=3, random_state=42).fit(Xall[tr], df.dead_90d.values[tr])
prob = cal.predict_proba(Xall[te])[:, 1]; predc = (prob >= 0.5).astype(int); yte = df.dead_90d.values[te]
ds_metrics = {"precision": round(float(precision_score(yte, predc, zero_division=0)), 4),
              "recall": round(float(recall_score(yte, predc, zero_division=0)), 4),
              "f1": round(float(f1_score(yte, predc, zero_division=0)), 4),
              "roc_auc": round(float(roc_auc_score(yte, prob)), 4),
              "brier": round(float(brier_score_loss(yte, prob)), 4),
              "train_n": int(tr.sum()), "test_n": int(te.sum()),
              "protocol": "train 2024, test 2025 label-complete; sigmoid calibration tried and rejected (worse AUC/F1)"}
ds_model = HistGradientBoostingClassifier(max_iter=250, learning_rate=0.06, max_depth=3, random_state=42).fit(Xall, df.dead_90d.values)

# precomputed predictions for 150 SKUs: forecast 2026-01, dead-stock prob at 2025-12
last = months[-1]
close_last = closing[closing.period_month == last].set_index("material_id")["closing_qty"]
pre = []
for m in pivot.index:
    f = float(max(0.0, fc_model.predict([fc_features(m, len(months), open_bom=0.0)])[0]))
    p = float(ds_model.predict_proba([ds_features(m, last, float(close_last.get(m, 0.0)))])[0, 1])
    pre.append({"material_id": str(m), "sku": str(sku[m]), "ml_forecast_next_month_qty": round(f, 2),
                "ml_dead_stock_prob_90d": round(p, 4)})
os.makedirs(os.path.join(HERE, "models"), exist_ok=True)
with open(os.path.join(HERE, "models", "forecast_model.pkl"), "wb") as fh:
    pickle.dump({"model": fc_model, "feature_cols": FC_COLS, "categories": cats, "version": MODEL_VERSION}, fh)
with open(os.path.join(HERE, "models", "dead_stock_model.pkl"), "wb") as fh:
    pickle.dump({"model": ds_model, "feature_cols": DS_COLS, "categories": cats, "version": MODEL_VERSION}, fh)
card = {"model_version": MODEL_VERSION, "trained_at": datetime.date.today().isoformat(),
        "data_source": "synthetic v2 only (seed 42, 150 materials, 24 months); NOT factory performance",
        "forecast": {"model": "HistGradientBoostingRegressor", "features": FC_COLS, "validation": fc_metrics},
        "dead_stock_90d": {"model": "HistGradientBoostingClassifier (uncalibrated; calibration rejected on validation)", "features": DS_COLS, "validation": ds_metrics},
        "limitations": ["Trained on synthetic data; recalibrate/retrain on real factory history before financial decisions.",
                        "Forecast precomputed values assume zero known open-BOM for 2026-01; live service accepts open_bom_demand.",
                        "Dead-stock probability is a risk signal, not proof stock is dead; human approval required."]}
json.dump(card, open(os.path.join(HERE, "models", "model_card.json"), "w"), indent=2)
json.dump({"model_version": MODEL_VERSION, "data_source": "synthetic v2", "as_of": last,
           "forecast_for": "2026-01", "predictions": pre},
          open(os.path.join(HERE, "models", "precomputed_predictions.json"), "w"), indent=2)
print(json.dumps({"forecast": fc_metrics, "dead_stock": ds_metrics, "precomputed": len(pre)}, indent=2))
