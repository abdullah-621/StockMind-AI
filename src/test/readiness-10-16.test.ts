import { afterEach, describe, expect, it, vi } from "vitest";
import { previewMaterialImport } from "../stockmind/lib/importMaterials";
import { validReferenceDateIso } from "../lib/stockmind/db.server";
import { mlServiceStatus } from "../lib/stockmind/ml.server";
import { ML_MODEL_VERSION } from "../stockmind/mlPredictions";

describe("factory material import preview", () => {
  it("normalizes factory headers and accepts a valid row", () => {
    const preview = previewMaterialImport([
      {
        SKU: " fab-001 ",
        "Material Name": "Single Jersey Fabric",
        Warehouse: "WH-01",
        "Available Qty": "500",
        "Unit Price (USD)": "5.80",
        GSM: "180",
        UOM: "KG",
        Grade: "a",
      },
    ]);
    expect(preview.errors).toEqual([]);
    expect(preview.validRows[0]).toMatchObject({
      sku: "FAB-001",
      name: "Single Jersey Fabric",
      availableQty: 500,
      purchasePrice: 5.8,
      uom: "kg",
      qualityGrade: "A",
    });
  });

  it("reports missing fields, duplicates and negative numbers before import", () => {
    const preview = previewMaterialImport([
      { SKU: "FAB-001", "Material Name": "Fabric", "Available Qty": -1 },
      { SKU: "FAB-001", "Material Name": "Duplicate" },
      { SKU: "", "Material Name": "" },
    ]);
    expect(preview.validRows).toHaveLength(0);
    expect(preview.duplicateSkus).toEqual(["FAB-001"]);
    expect(preview.errors.join("\n")).toMatch(/availableQty/);
    expect(preview.errors.join("\n")).toMatch(/duplicate SKU/);
    expect(preview.errors.join("\n")).toMatch(/SKU is required/);
  });
});

describe("reference date validation", () => {
  it("accepts only real YYYY-MM-DD dates", () => {
    expect(validReferenceDateIso("2025-12-31")).toBe("2025-12-31");
    expect(validReferenceDateIso("2025-02-30")).toBeNull();
    expect(validReferenceDateIso("31-12-2025")).toBeNull();
    expect(validReferenceDateIso("")).toBeNull();
    expect(validReferenceDateIso(undefined)).toBeNull();
  });
});

describe("ML service status", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env["ML_SERVICE_URL"];
    delete process.env["ML_SERVICE_TOKEN"];
  });

  it("reports unconfigured fallback without calling the network", async () => {
    delete process.env["ML_SERVICE_URL"];
    await expect(mlServiceStatus()).resolves.toMatchObject({
      configured: false,
      healthy: false,
      expectedModelVersion: ML_MODEL_VERSION,
      fallback: "precomputed synthetic v2 predictions",
    });
  });

  it("verifies health and model version when configured", async () => {
    process.env["ML_SERVICE_URL"] = "https://ml.example.com/";
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              status: "ok",
              model_version: ML_MODEL_VERSION,
              data_source: "synthetic v2",
            }),
            {
              status: 200,
              headers: { "content-type": "application/json" },
            },
          ),
      ),
    );
    await expect(mlServiceStatus()).resolves.toMatchObject({
      configured: true,
      healthy: true,
      modelVersion: ML_MODEL_VERSION,
      versionMatches: true,
    });
  });

  it("rejects non-HTTPS ML URLs outside localhost", async () => {
    process.env["ML_SERVICE_URL"] = "http://ml.example.com";
    await expect(mlServiceStatus()).resolves.toMatchObject({ configured: false, healthy: false });
  });
});
