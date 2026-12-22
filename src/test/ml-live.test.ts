import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildDeadStockFeatures,
  buildForecastFeatures,
  getMlPredictionsForMaterials,
  mlCategorySlug,
  type MlFeatureInput,
} from "@/lib/stockmind/ml.server";
import { ML_MODEL_VERSION, ML_PREDICTIONS } from "@/stockmind/mlPredictions";

const SKU: string = Object.keys(ML_PREDICTIONS)[0]!;
const input: MlFeatureInput = {
  sku: SKU,
  categoryName: "Knitted Fabrics",
  monthlyConsumptions: [100, 120, 0, 140, 160, 180, 200, 190, 170, 150, 130, 110, 105, 115],
  closingQty: 900,
  openBomDemand: 250,
  monthNum: 0,
};

function jsonResponse(body: unknown, ok = true) {
  return { ok, status: ok ? 200 : 500, json: async () => body } as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env["ML_SERVICE_URL"];
});

describe("live ML feature building", () => {
  it("maps display categories to training slugs", () => {
    expect(mlCategorySlug("Knitted Fabrics")).toBe("knitted_fabric");
    expect(mlCategorySlug("Dyeing Auxiliaries")).toBe("dyeing_auxiliary");
    expect(mlCategorySlug("Unknown")).toBeNull();
  });
  it("builds forecast/dead-stock features like train_models.py", () => {
    const f = buildForecastFeatures(input, "knitted_fabric");
    expect(f.lag1).toBe(115);
    expect(f.lag12).toBe(0);
    expect(f.open_bom_demand).toBe(250);
    const d = buildDeadStockFeatures(input, "knitted_fabric");
    expect(d.cons_last1).toBe(115);
    expect(d.months_since_consumption).toBe(0);
    expect(d.closing_qty).toBe(900);
    expect(d.months_of_supply).toBeCloseTo(900 / ((105 + 110 + 115) / 3 + 1), 6);
  });
});

describe("live ML predictions with fallback", () => {
  it("uses live batch predictions and labels source live", async () => {
    process.env["ML_SERVICE_URL"] = "https://ml.example.com";
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/health"))
        return jsonResponse({
          status: "ok",
          model_version: ML_MODEL_VERSION,
          data_source: "synthetic v2",
        });
      if (url.endsWith("/predict/batch"))
        return jsonResponse({
          predictions: [{ sku: SKU, forecast_next_month_qty: 321.5, dead_stock_prob_90d: 0.42 }],
        });
      throw new Error(`unexpected ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const out = await getMlPredictionsForMaterials([input]);
    expect(out.get(SKU)).toMatchObject({
      mlForecastNextMonthQty: 321.5,
      mlDeadStockProb90d: 0.42,
      source: "live",
    });
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith("/predict/batch"))).toBe(true);
  });

  it("falls back to precomputed, labelled, when ML service is down", async () => {
    process.env["ML_SERVICE_URL"] = "https://ml.example.com";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("down");
      }),
    );
    const out = await getMlPredictionsForMaterials([{ ...input, closingQty: 901 }]);
    expect(out.get(SKU)?.source).toBe("precomputed");
    expect(out.get(SKU)?.mlForecastNextMonthQty).toBe(ML_PREDICTIONS[SKU]!.mlForecastNextMonthQty);
  });

  it("falls back when model version mismatches", async () => {
    process.env["ML_SERVICE_URL"] = "https://ml.example.com";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ status: "ok", model_version: "other-v9", data_source: "synthetic v2" }),
      ),
    );
    const out = await getMlPredictionsForMaterials([{ ...input, closingQty: 902 }]);
    expect(out.get(SKU)?.source).toBe("precomputed");
  });

  it("falls back to per-material endpoints when batch is unavailable (old ML deploy)", async () => {
    process.env["ML_SERVICE_URL"] = "https://ml.example.com";
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/health"))
        return jsonResponse({
          status: "ok",
          model_version: ML_MODEL_VERSION,
          data_source: "synthetic v2",
        });
      if (url.endsWith("/predict/batch")) return jsonResponse({ detail: "not found" }, false);
      if (url.endsWith("/predict/forecast")) return jsonResponse({ forecast_next_month_qty: 222 });
      if (url.endsWith("/predict/dead-stock")) return jsonResponse({ dead_stock_prob_90d: 0.33 });
      throw new Error(`unexpected ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const out = await getMlPredictionsForMaterials([{ ...input, closingQty: 903 }]);
    expect(out.get(SKU)).toMatchObject({ mlForecastNextMonthQty: 222, source: "live" });
  });
});
