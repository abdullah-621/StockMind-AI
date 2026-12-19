# StockMind AI — Benchmark Report (synthetic v2 only)

**Data source: synthetic v2, seed 42. These metrics describe simulated data and must never be presented as real factory performance.** Retail Kaggle benchmark skipped: Kaggle download requires account/auth.

## 1. Demand forecasting — chronological walk-forward
Monthly consumption (BOM issue OUT) per material; predict months 16–24 from past data only; 150 materials × 9 origins = 1,350 predictions. Global model features: lags 1/2/3/12, rolling means, active share, month, category, and **known open-BOM demand due in the target month** (orders already placed — legitimate at prediction time, no leakage).

| Model | MAE | RMSE | WAPE |
|---|---|---|---|
| Seasonal naive | 4,286.62 | 12,095.89 | 107.46% |
| Moving average (3) | 4,143.63 | 10,806.47 | 103.87% |
| Holt exponential smoothing | 4,335.43 | 11,281.00 | 108.68% |
| **Global HistGradientBoosting** | **2,608.88** | **7,663.23** | **65.40%** |

WAPE by category (global GB): trims 58.34%, woven fabric 74.28%, yarn 87.31%, knitted fabric 112.04%, dyeing auxiliary 119.68%.
Note: MAE/RMSE aggregate mixed UOM scales (pcs vs kg vs meters) — use WAPE, preferably per category. Naive WAPE >100% reflects lumpy, intermittent BOM-driven consumption; the known-BOM-demand feature is what makes forecasting workable. Without it the same global model scored WAPE 101.98% in an earlier run.

## 2. Dead-stock classifier — label: no consumption AND no new BOM demand in next 90 days, closing qty > 0
Chronological split: train 2024-01..2024-12 (n=1,800, positive rate 35.28%), test 2025-01..2025-09 label-complete (n=1,350, positive rate 30.22%). Features from past only: recent consumption (1/3/6m), mean/std, active share, months since consumption, trend, closing qty, months of supply, open BOM demand, month, category.

| Model | Precision | Recall | F1 | ROC-AUC | Brier |
|---|---|---|---|---|---|
| Logistic regression | 0.5877 | 0.4681 | 0.5211 | 0.7778 | 0.1733 |
| **HistGradientBoosting** | **0.5792** | **0.6544** | **0.6145** | **0.8065** | **0.1644** |
| Random forest | 0.5479 | 0.6029 | 0.5741 | 0.7985 | 0.1673 |

Calibration: gradient boosting probabilities are somewhat over-confident in the top bin (mean predicted 0.913 vs observed 0.781 in the earlier run's binning; see benchmark_results.json for current bins). Apply Platt/isotonic calibration on real data before using probabilities for financial decisions; use rank/score for prioritisation meanwhile.

## Interpretation
- Forecasting: ship the global model with known-BOM feature; keep moving-average/seasonal-naive as labelled baselines. Report WAPE per category with data-source label.
- Dead stock: gradient boosting is the candidate; human approval still required for recovery/procurement actions.
- Re-run both benchmarks unchanged on real factory history before any production claim.
