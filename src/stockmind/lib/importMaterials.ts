export const MAX_IMPORT_ROWS = 1000;
export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;

export interface ImportPreview {
  rows: Record<string, unknown>[];
  validRows: Record<string, unknown>[];
  errors: string[];
  duplicateSkus: string[];
}

const FIELD_ALIASES: Record<string, string> = {
  sku: "sku",
  "material code": "sku",
  "item code": "sku",
  name: "name",
  "material name": "name",
  "item name": "name",
  category: "category",
  warehouse: "warehouse",
  "warehouse code": "warehouse",
  supplier: "supplier",
  "material type": "materialType",
  materialtype: "materialType",
  composition: "composition",
  color: "color",
  colour: "color",
  "color family": "colorFamily",
  "colour family": "colorFamily",
  gsm: "gsm",
  width: "widthInches",
  "width (in)": "widthInches",
  "width inches": "widthInches",
  construction: "construction",
  grade: "qualityGrade",
  "quality grade": "qualityGrade",
  uom: "uom",
  unit: "uom",
  quantity: "availableQty",
  qty: "availableQty",
  "available qty": "availableQty",
  "available quantity": "availableQty",
  "opening qty": "availableQty",
  "opening quantity": "availableQty",
  price: "purchasePrice",
  "purchase price": "purchasePrice",
  "unit price": "purchasePrice",
  "unit price (usd)": "purchasePrice",
  "batch number": "batchNumber",
  batch: "batchNumber",
  lot: "batchNumber",
  "min stock level": "minStockLevel",
  "minimum stock": "minStockLevel",
  "lead time days": "leadTimeDays",
  "lead time": "leadTimeDays",
};

const NUMERIC_FIELDS = [
  "gsm",
  "widthInches",
  "availableQty",
  "purchasePrice",
  "minStockLevel",
  "leadTimeDays",
] as const;

function normalizeHeader(header: string): string {
  return header.trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
}

export function normalizeImportRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [header, value] of Object.entries(row)) {
    const field = FIELD_ALIASES[normalizeHeader(header)] ?? header.trim();
    if (value === undefined || value === null || value === "") continue;
    out[field] = typeof value === "string" ? value.trim() : value;
  }
  for (const field of NUMERIC_FIELDS) {
    if (out[field] !== undefined && out[field] !== "") {
      const numeric = Number(String(out[field]).replace(/,/g, ""));
      out[field] = numeric;
    }
  }
  if (typeof out["sku"] === "string") out["sku"] = out["sku"].trim().toUpperCase();
  if (typeof out["uom"] === "string") out["uom"] = out["uom"].trim().toLowerCase();
  if (typeof out["qualityGrade"] === "string")
    out["qualityGrade"] = out["qualityGrade"].trim().toUpperCase();
  return out;
}

/**
 * Client-side preview validation for real factory CSV/Excel imports.
 * The database function still enforces role, duplicate SKU and atomic writes;
 * this preview prevents obvious bad files from being sent at all.
 */
export function previewMaterialImport(inputRows: Record<string, unknown>[]): ImportPreview {
  const errors: string[] = [];
  if (inputRows.length === 0) errors.push("The file has no data rows.");
  if (inputRows.length > MAX_IMPORT_ROWS) {
    errors.push(
      `The file has ${inputRows.length} rows. Split it into files of at most ${MAX_IMPORT_ROWS} rows.`,
    );
  }

  const rows = inputRows.slice(0, MAX_IMPORT_ROWS).map(normalizeImportRow);
  const seen = new Set<string>();
  const duplicateSkus: string[] = [];
  const validRows: Record<string, unknown>[] = [];

  rows.forEach((row, index) => {
    const rowNumber = index + 2; // header is spreadsheet row 1
    const rowErrors: string[] = [];
    const sku = typeof row["sku"] === "string" ? row["sku"] : "";
    const name = typeof row["name"] === "string" ? row["name"] : "";
    if (!sku) rowErrors.push(`Row ${rowNumber}: SKU is required.`);
    if (!name) rowErrors.push(`Row ${rowNumber}: Material Name is required.`);
    if (sku && seen.has(sku)) {
      duplicateSkus.push(sku);
      rowErrors.push(`Row ${rowNumber}: duplicate SKU ${sku} in this file.`);
    }
    if (sku) seen.add(sku);

    for (const field of NUMERIC_FIELDS) {
      const value = row[field];
      if (
        value !== undefined &&
        (typeof value !== "number" || !Number.isFinite(value) || value < 0)
      ) {
        rowErrors.push(`Row ${rowNumber}: ${field} must be a number of 0 or more.`);
      }
    }
    if (
      row["qualityGrade"] !== undefined &&
      !["A", "B", "C"].includes(String(row["qualityGrade"]))
    ) {
      rowErrors.push(`Row ${rowNumber}: qualityGrade must be A, B or C.`);
    }
    if (
      row["uom"] !== undefined &&
      !["kg", "meters", "cones", "pcs"].includes(String(row["uom"]))
    ) {
      rowErrors.push(`Row ${rowNumber}: uom must be kg, meters, cones or pcs.`);
    }

    if (rowErrors.length > 0) errors.push(...rowErrors);
    else validRows.push(row);
  });

  return { rows, validRows, errors, duplicateSkus: [...new Set(duplicateSkus)] };
}

export const MATERIAL_IMPORT_TEMPLATE_CSV = [
  "SKU,Material Name,Category,Warehouse,Composition,Color,GSM,Width (in),Construction,Grade,UOM,Available Qty,Purchase Price,Batch Number,Min Stock Level,Lead Time Days",
  "EXAMPLE-001,Example Single Jersey Fabric,Knitted Fabric,WH-01,100% Cotton,Navy Blue,180,72,Single Jersey,A,kg,500,5.80,LOT-001,200,14",
].join("\n");
