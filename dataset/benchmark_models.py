#!/usr/bin/env python3
"""Honest synthetic-only benchmarks for StockMind v2.
Run with .venv/bin/python (pandas/numpy/scikit-learn).
Chronological walk-forward forecasting + chronological dead-stock classifier.
Features use past data only. Metrics describe synthetic data, NOT factory performance.
Retail Kaggle benchmark skipped: Kaggle download needs account/auth.
"""
import json, os
import numpy as np, pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor, HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import precision_score, recall_score, f1_score, roc_auc_score, brier_score_loss

BASE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
snap = pd.read_csv(os.path.join(BASE,"inventory_snapshots.csv"))
mats = pd.read_csv(os.path.join(BASE,"materials.csv"))
labels = pd.read_csv(os.path.join(BASE,"labels_dead_stock.csv"))
boms = pd.read_csv(os.path.join(BASE,"bom_items.csv"))
prods = pd.read_csv(os.path.join(BASE,"production_orders.csv"))

# monthly consumption per material
cons = snap.groupby(["material_id","period_month"], as_index=False)["consumed_qty"].sum()
months = sorted(cons.period_month.unique())
pivot = cons.pivot(index="material_id", columns="period_month", values="consumed_qty").fillna(0)[months]
cat = mats.set_index("material_id")["category"]
cats = sorted(cat.unique())

def holt_forecast(series, alpha=0.4, beta=0.2):
    level, trend = series[0], (series[1]-series[0] if len(series)>1 else 0)
    for x in series[1:]:
        prev = level
        level = alpha*x + (1-alpha)*(level+trend)
        trend = beta*(level-prev) + (1-beta)*trend
    return max(0.0, level+trend)

prod_map0 = prods.set_index("production_order_id")
bom_known = {}
for _, b in boms.iterrows():
    p = prod_map0.loc[b.production_order_id]
    if p["status"] == "Cancelled": continue
    bom_known.setdefault(b.material_id, []).append((str(p["order_date"])[:7], str(p["due_date"])[:7], b.required_qty))
def features(mat, t):
    s = pivot.loc[mat].values[:t]  # months [0,t), predict t
    return [s[-1], s[-2], s[-3], s[-12] if len(s)>=12 else s.mean(),
            s[-3:].mean(), s[-6:].mean(), s.mean(), s.std(),
            (s>0).mean(), t % 12,
            sum(q for od,dd,q in bom_known.get(mat,[]) if od < months[t] <= dd)] + [1.0 if cat[mat]==c else 0.0 for c in cats]

# walk-forward: origins t=15..23 (predict month t from past only)
models = ["seasonal_naive","moving_average_3","holt","global_hist_gb"]
preds = {m:[] for m in models}; actual = []
for t in range(15, 24):
    Xtr, ytr = [], []
    for tt in range(12, t):
        for mat in pivot.index:
            Xtr.append(features(mat, tt)); ytr.append(pivot.loc[mat].values[tt])
    gb = HistGradientBoostingRegressor(max_iter=200, learning_rate=0.06, max_depth=3, random_state=42)
    gb.fit(np.array(Xtr), np.array(ytr))
    Xte = np.array([features(mat, t) for mat in pivot.index])
    preds["global_hist_gb"].extend(np.maximum(0, gb.predict(Xte)))
    for mat in pivot.index:
        s = pivot.loc[mat].values
        preds["seasonal_naive"].append(s[t-12])
        preds["moving_average_3"].append(s[t-3:t].mean())
        preds["holt"].append(holt_forecast(s[:t]))
        actual.append(s[t])
actual = np.array(actual, dtype=float)
pred_cats = [cat[mat] for t in range(15,24) for mat in pivot.index]
forecast_results = {}
for m in models:
    p = np.array(preds[m], dtype=float)
    forecast_results[m] = {
        "MAE": round(float(np.mean(np.abs(actual-p))),2),
        "RMSE": round(float(np.sqrt(np.mean((actual-p)**2))),2),
        "WAPE_pct": round(float(100*np.sum(np.abs(actual-p))/np.sum(np.abs(actual))),2),
        "n_predictions": int(len(actual)),
        "WAPE_pct_by_category": {c: round(float(100*np.sum(np.abs(actual[np.array(pred_cats)==c]-p[np.array(pred_cats)==c]))/max(np.sum(np.abs(actual[np.array(pred_cats)==c])),1e-9)),2) for c in cats}}

# dead-stock classifier, chronological split by period_month
closing = snap.groupby(["material_id","period_month"], as_index=False)["closing_qty"].sum()
df = labels.merge(closing, on=["material_id","period_month"], suffixes=("","_snap"))
df = df[df["dead_90d"].notna()].copy()
df["dead_90d"] = df["dead_90d"].astype(int)
# past-only features from consumption pivot + open BOM known at month end
prod_map = prods.set_index("production_order_id")
bom_open = {}
for _, b in boms.iterrows():
    p = prod_map.loc[b.production_order_id]
    if p["status"] == "Cancelled": continue
    bom_open.setdefault(b.material_id, []).append((str(p["order_date"])[:7], str(p["due_date"])[:7], b.required_qty))
rows = []
for _, r in df.iterrows():
    t = months.index(r.period_month)
    s = pivot.loc[r.material_id].values[:t+1]  # up to and including current month (known at month end)
    last_nz = max([i for i,v in enumerate(s) if v>0], default=-1)
    months_since = t - last_nz if last_nz>=0 else t+1
    open_bom = sum(q for od,dd,q in bom_open.get(r.material_id,[]) if od <= r.period_month < dd)
    rows.append({
        "material_id":r.material_id,"period_month":r.period_month,"y":r.dead_90d,
        "cons_last1":s[-1],"cons_last3":s[-3:].sum(),"cons_last6":s[-6:].sum(),
        "cons_mean":s.mean(),"cons_std":s.std(),"active_share":(s>0).mean(),
        "months_since_consumption":months_since,
        "trend_3v6":s[-3:].mean()-(s[-6:-3].mean() if len(s)>=6 else s.mean()),
        "closing_qty":r.closing_qty,
        "months_of_supply": r.closing_qty/(s[-3:].mean()+1.0),
        "open_bom_demand":open_bom,
        "month_num":t%12,
        **{f"cat_{c}":1.0 if cat[r.material_id]==c else 0.0 for c in cats}})
fdf = pd.DataFrame(rows)
feat_cols = [c for c in fdf.columns if c not in ("material_id","period_month","y")]
train = fdf[fdf.period_month <= "2024-12"]; test = fdf[fdf.period_month > "2024-12"]
clf_results = {}
for name, clf in {
    "logistic_regression": make_pipeline(StandardScaler(), LogisticRegression(max_iter=1000)),
    "hist_gradient_boosting": HistGradientBoostingClassifier(max_iter=250, learning_rate=0.06, max_depth=3, random_state=42),
    "random_forest": RandomForestClassifier(n_estimators=300, random_state=42, n_jobs=-1),
}.items():
    clf.fit(train[feat_cols], train.y)
    prob = clf.predict_proba(test[feat_cols])[:,1]
    pred = (prob >= 0.5).astype(int)
    # calibration: mean predicted vs observed in 5 bins
    bins = pd.cut(prob, [0,.2,.4,.6,.8,1.0], include_lowest=True)
    calib = pd.DataFrame({"bin":bins,"prob":prob,"y":test.y.values}).groupby("bin",observed=True).agg(
        n=("y","size"),mean_pred=("prob","mean"),observed=("y","mean")).round(3)
    clf_results[name] = {
        "precision":round(float(precision_score(test.y,pred,zero_division=0)),4),
        "recall":round(float(recall_score(test.y,pred,zero_division=0)),4),
        "f1":round(float(f1_score(test.y,pred,zero_division=0)),4),
        "roc_auc":round(float(roc_auc_score(test.y,prob)),4),
        "brier":round(float(brier_score_loss(test.y,prob)),4),
        "calibration_bins":calib.reset_index().astype(str).to_dict("records")}

result = {"data_source":"synthetic v2 only (seed 42); NOT factory performance",
          "retail_kaggle_benchmark":"skipped - Kaggle download requires account/auth",
          "forecast_walk_forward":{"origins":"predict months 16-24 from past only, 150 materials x 9 origins",
                                   "models":forecast_results},
          "dead_stock_90d":{"train_months":"2024-01..2024-12","test_months":"2025-01..2025-09 (label-complete)",
                            "train_n":int(len(train)),"test_n":int(len(test)),
                            "train_positive_rate":round(float(train.y.mean()),4),
                            "test_positive_rate":round(float(test.y.mean()),4),
                            "features":feat_cols,"models":clf_results}}
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "benchmark_results.json")
json.dump(result, open(out,"w"), indent=2)
print(json.dumps(result, indent=2))
