from fastapi.testclient import TestClient
from app import app
c = TestClient(app)
def test_health():
    r = c.get("/health"); assert r.status_code == 200 and r.json()["model_version"]
def test_forecast():
    r = c.post("/predict/forecast", json={"lag1":100,"lag2":90,"lag3":80,"lag12":110,"mean3":90,"mean6":85,"mean_all":80,"std_all":20,"active_share":0.9,"month_num":0,"open_bom_demand":500,"category":"knitted_fabric"})
    assert r.status_code == 200 and r.json()["forecast_next_month_qty"] >= 0
def test_dead_stock_and_validation():
    r = c.post("/predict/dead-stock", json={"cons_last1":0,"cons_last3":0,"cons_last6":10,"cons_mean":50,"cons_std":80,"active_share":0.3,"months_since_consumption":8,"trend_3v6":-40,"closing_qty":5000,"months_of_supply":50,"month_num":11,"category":"knitted_fabric"})
    assert r.status_code == 200 and 0 <= r.json()["dead_stock_prob_90d"] <= 1
    assert c.post("/predict/forecast", json={"lag1":-1}).status_code == 422
def test_batch():
    item = {"sku": "SM-KNIT-0001",
            "forecast": {"lag1":100,"lag2":90,"lag3":80,"lag12":110,"mean3":90,"mean6":85,"mean_all":80,"std_all":20,"active_share":0.9,"month_num":0,"open_bom_demand":500,"category":"knitted_fabric"},
            "dead_stock": {"cons_last1":0,"cons_last3":0,"cons_last6":10,"cons_mean":50,"cons_std":80,"active_share":0.3,"months_since_consumption":8,"trend_3v6":-40,"closing_qty":5000,"months_of_supply":50,"month_num":11,"category":"knitted_fabric"}}
    r = c.post("/predict/batch", json={"items": [item]})
    assert r.status_code == 200 and r.json()["predictions"][0]["sku"] == "SM-KNIT-0001"
