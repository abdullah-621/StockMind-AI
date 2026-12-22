"""StockMind ML service. Models trained on synthetic v2 only — see models/model_card.json."""
import json, os, pickle
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

HERE = os.path.dirname(os.path.abspath(__file__))
def load(name):
    with open(os.path.join(HERE, "models", name), "rb") as fh: return pickle.load(fh)
FC, DS = load("forecast_model.pkl"), load("dead_stock_model.pkl")
CARD = json.load(open(os.path.join(HERE, "models", "model_card.json")))
app = FastAPI(title="StockMind ML Service", version=CARD["model_version"])

class ForecastIn(BaseModel):
    lag1: float = Field(ge=0); lag2: float = Field(ge=0); lag3: float = Field(ge=0); lag12: float = Field(ge=0)
    mean3: float = Field(ge=0); mean6: float = Field(ge=0); mean_all: float = Field(ge=0); std_all: float = Field(ge=0)
    active_share: float = Field(ge=0, le=1); month_num: int = Field(ge=0, le=11)
    open_bom_demand: float = Field(default=0, ge=0); category: str
class DeadStockIn(BaseModel):
    cons_last1: float = Field(ge=0); cons_last3: float = Field(ge=0); cons_last6: float = Field(ge=0)
    cons_mean: float = Field(ge=0); cons_std: float = Field(ge=0); active_share: float = Field(ge=0, le=1)
    months_since_consumption: float = Field(ge=0); trend_3v6: float
    closing_qty: float = Field(ge=0); months_of_supply: float = Field(ge=0)
    open_bom_demand: float = Field(default=0, ge=0); month_num: int = Field(ge=0, le=11); category: str

def vector(bundle, payload, fields):
    if payload.category not in bundle["categories"]:
        raise HTTPException(422, f"unknown category; expected one of {bundle['categories']}")
    return [[getattr(payload, f) for f in fields] + [1.0 if payload.category == c else 0.0 for c in bundle["categories"]]]

@app.get("/health")
def health(): return {"status": "ok", "model_version": CARD["model_version"], "data_source": CARD["data_source"]}
@app.get("/model-card")
def model_card(): return CARD
@app.post("/predict/forecast")
def forecast(p: ForecastIn):
    x = vector(FC, p, ["lag1","lag2","lag3","lag12","mean3","mean6","mean_all","std_all","active_share","month_num","open_bom_demand"])
    return {"forecast_next_month_qty": round(float(max(0.0, FC["model"].predict(x)[0])), 2),
            "model_version": CARD["model_version"], "data_source": "synthetic v2"}
@app.post("/predict/dead-stock")
def dead_stock(p: DeadStockIn):
    x = vector(DS, p, ["cons_last1","cons_last3","cons_last6","cons_mean","cons_std","active_share",
                       "months_since_consumption","trend_3v6","closing_qty","months_of_supply","open_bom_demand","month_num"])
    return {"dead_stock_prob_90d": round(float(DS["model"].predict_proba(x)[0, 1]), 4),
            "model_version": CARD["model_version"], "data_source": "synthetic v2",
            "note": "Risk signal only; human approval required before recovery decisions."}

class BatchItem(BaseModel):
    sku: str
    forecast: ForecastIn
    dead_stock: DeadStockIn
class BatchIn(BaseModel):
    items: list[BatchItem]

@app.post("/predict/batch")
def predict_batch(p: BatchIn):
    """One call for portfolio analytics; per-item failures are skipped so the
    app can fall back to precomputed values for those SKUs only."""
    predictions = []
    for item in p.items:
        try:
            f = forecast(item.forecast)
            d = dead_stock(item.dead_stock)
        except HTTPException:
            continue
        predictions.append({"sku": item.sku,
                            "forecast_next_month_qty": f["forecast_next_month_qty"],
                            "dead_stock_prob_90d": d["dead_stock_prob_90d"],
                            "model_version": CARD["model_version"],
                            "data_source": "synthetic v2"})
    return {"predictions": predictions, "model_version": CARD["model_version"],
            "data_source": "synthetic v2",
            "note": "Risk signal only; human approval required before recovery decisions."}
