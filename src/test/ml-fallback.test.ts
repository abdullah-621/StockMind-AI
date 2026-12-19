import { describe, expect, it } from "vitest";
import { precomputedMlPrediction, getMlPredictions } from "@/lib/stockmind/ml.server";
import { ML_PREDICTIONS } from "@/stockmind/mlPredictions";

describe("ML precomputed fallback", () => {
  it("has predictions for 150 SKUs with valid probabilities", () => {
    const all = Object.values(ML_PREDICTIONS);
    expect(all.length).toBe(150);
    for (const p of all) {
      expect(p.mlDeadStockProb90d).toBeGreaterThanOrEqual(0);
      expect(p.mlDeadStockProb90d).toBeLessThanOrEqual(1);
      expect(p.mlForecastNextMonthQty).toBeGreaterThanOrEqual(0);
    }
  });
  it("unknown SKU falls back to null (rule engines still apply)", async () => {
    expect(precomputedMlPrediction("NOPE-999")).toBeNull();
    const m = await getMlPredictions(["NOPE-999"]);
    expect(m.size).toBe(0);
  });
});
