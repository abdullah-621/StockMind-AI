#!/usr/bin/env python3
"""Validate real factory CSVs before StockMind ML retraining.

This script only reads CSV files and prints a JSON readiness report. It does
not train a model, connect to Supabase, or modify data.

Usage:
  python3 scripts/validate-real-factory-data.py /path/to/factory-csv-folder

Expected files/columns match the current ml-service/train_models.py inputs:
materials.csv, inventory_snapshots.csv, bom_items.csv,
production_orders.csv and labels_dead_stock.csv.

Important: the current training script is still synthetic-v2-shaped
(24 monthly periods, chronological split at 2024-12, precomputed forecast
for 2026-01). This validator therefore reports both basic data readiness
and whether the folder is directly compatible with that script. Real data
with a different date range needs a training-script update before retrain;
do not rename dates just to make it pass.
"""

from __future__ import annotations

import csv
import json
import sys
from pathlib import Path

REQUIRED = {
    "materials.csv": {"material_id", "sku", "category"},
    "inventory_snapshots.csv": {"material_id", "period_month", "consumed_qty", "closing_qty"},
    "bom_items.csv": {"production_order_id", "material_id", "required_qty"},
    "production_orders.csv": {"production_order_id", "order_date", "due_date", "status"},
    "labels_dead_stock.csv": {"material_id", "period_month", "closing_qty", "dead_90d"},
}


def read_csv(path: Path) -> tuple[list[str], list[dict[str, str]]]:
    with path.open(newline="", encoding="utf-8-sig") as handle:
        reader = csv.DictReader(handle)
        return list(reader.fieldnames or []), list(reader)


def month_range(months: list[str]) -> dict[str, object]:
    unique = sorted({m for m in months if len(m) == 7 and m[4] == "-"})
    return {
        "count": len(unique),
        "first": unique[0] if unique else None,
        "last": unique[-1] if unique else None,
        "months": unique,
    }


def main() -> int:
    if len(sys.argv) != 2:
        print(json.dumps({"ok": False, "error": "Usage: validate-real-factory-data.py /path/to/factory-csv-folder"}, indent=2))
        return 2

    folder = Path(sys.argv[1])
    errors: list[str] = []
    warnings: list[str] = []
    files: dict[str, object] = {}
    rows_by_file: dict[str, list[dict[str, str]]] = {}

    if not folder.is_dir():
        print(json.dumps({"ok": False, "error": f"Folder not found: {folder}"}, indent=2))
        return 2

    for filename, required_columns in REQUIRED.items():
        path = folder / filename
        if not path.exists():
            errors.append(f"Missing {filename}")
            files[filename] = {"exists": False}
            continue
        columns, rows = read_csv(path)
        rows_by_file[filename] = rows
        missing = sorted(required_columns - set(columns))
        if missing:
            errors.append(f"{filename} missing columns: {', '.join(missing)}")
        if not rows:
            errors.append(f"{filename} has no data rows")
        files[filename] = {"exists": True, "rows": len(rows), "columns": columns, "missing_columns": missing}

    materials = rows_by_file.get("materials.csv", [])
    snapshots = rows_by_file.get("inventory_snapshots.csv", [])
    labels = rows_by_file.get("labels_dead_stock.csv", [])
    material_ids = {row.get("material_id", "") for row in materials if row.get("material_id")}
    snapshot_months = month_range([row.get("period_month", "") for row in snapshots])
    label_months = month_range([row.get("period_month", "") for row in labels])
    labelled = [row for row in labels if row.get("dead_90d") not in (None, "")]
    positive_labels = sum(1 for row in labelled if str(row.get("dead_90d")).strip() in {"1", "1.0", "true", "True"})

    if materials and len(material_ids) < 30:
        warnings.append("Fewer than 30 materials: ML metrics will be unstable; rule engines should remain primary.")
    if snapshot_months["count"] < 18:
        warnings.append("Fewer than 18 snapshot months: forecast validation will be weak; 24 months is preferred.")
    if labelled and positive_labels == 0:
        errors.append("labels_dead_stock.csv has no positive dead_90d labels; dead-stock classifier cannot be trained.")
    if labelled and positive_labels == len(labelled):
        errors.append("labels_dead_stock.csv has only positive dead_90d labels; dead-stock classifier cannot be trained.")

    # Current train_models.py compatibility, checked explicitly rather than assumed.
    direct_compatible = (
        not errors
        and snapshot_months["count"] == 24
        and snapshot_months["last"] == "2025-12"
        and any(month <= "2024-12" for month in snapshot_months["months"])  # type: ignore[operator]
        and any(month > "2024-12" for month in snapshot_months["months"])  # type: ignore[operator]
    )
    if not direct_compatible and not errors:
        warnings.append(
            "Data may be usable after updating train_models.py date windows/model version; "
            "it is not directly compatible with the current synthetic-v2-shaped training script."
        )

    report = {
        "ok": not errors,
        "folder": str(folder),
        "files": files,
        "materials": len(material_ids),
        "snapshot_months": snapshot_months,
        "label_months": label_months,
        "labelled_rows": len(labelled),
        "positive_dead_90d_labels": positive_labels,
        "directly_compatible_with_current_train_script": direct_compatible,
        "errors": errors,
        "warnings": warnings,
        "next_step": (
            "Update train_models.py for the real date range and a new model version, train offline, "
            "review metrics/model card, then deploy the ML service manually. Do not claim factory performance from synthetic metrics."
        ),
    }
    print(json.dumps(report, indent=2))
    return 0 if not errors else 1


if __name__ == "__main__":
    raise SystemExit(main())
