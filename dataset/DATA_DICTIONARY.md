# StockMind synthetic v2 — Data Dictionary

All rows source=synthetic. Quantities are in the material UOM (kg/meters/cones/pcs) and must never be summed across UOMs.

## materials (150 rows)
Garment material master with technical attributes (composition %, construction, GSM, width, shrinkage, fastness, buyer restrictions).

Columns: `material_id`, `sku`, `name`, `category`, `composition`, `composition_json`, `construction`, `gsm`, `width_inches`, `color`, `color_family`, `quality_grade`, `uom`, `unit_cost`, `min_stock_level`, `lead_time_days`, `shelf_life_days`, `seasonal_peak_months`, `shrinkage_pct`, `color_fastness`, `buyer_restrictions`, `primary_supplier_id`, `source`

## warehouses (4 rows)
4 warehouses with capacity.

Columns: `warehouse_id`, `name`, `location`, `capacity_units`, `source`

## suppliers (8 rows)
8 suppliers with lead time and reliability score.

Columns: `supplier_id`, `name`, `country`, `lead_time_days`, `reliability_score`, `source`

## opening_balances (302 rows)
Stock before 2024-01-01 per material x warehouse x batch. Ledger start point.

Columns: `material_id`, `warehouse_id`, `batch_number`, `balance_date`, `opening_qty`, `unit_cost`, `source`

## inventory_balances (724 rows)
Final balance per material x warehouse x batch: available/reserved/free/unit cost.

Columns: `material_id`, `warehouse_id`, `batch_number`, `available_qty`, `reserved_qty`, `free_qty`, `unit_cost`, `uom`, `source`

## stock_movements (6593 rows)
Signed movement ledger (IN/OUT/RETURN/TRANSFER_IN/TRANSFER_OUT/ADJUST/SCRAP) with before/after qty and references.

Columns: `movement_id`, `movement_date`, `material_id`, `warehouse_id`, `batch_number`, `movement_type`, `quantity_change`, `before_qty`, `after_qty`, `reference_code`, `purchase_order_id`, `production_order_id`, `notes`, `source`

## purchase_orders (1493 rows)
PO header: supplier, warehouse, dates, status, reason (BOM shortage/reorder).

Columns: `purchase_order_id`, `supplier_id`, `warehouse_id`, `order_date`, `expected_date`, `status`, `reason`, `source`, `received_date`

## purchase_order_lines (1493 rows)
PO line: material, ordered/received qty (partial receipts), unit price.

Columns: `purchase_order_line_id`, `purchase_order_id`, `material_id`, `quantity_ordered`, `quantity_received`, `unit_price`, `source`

## production_orders (572 rows)
Seasonal production orders: style, buyer, target pcs, due date, status incl. cancelled.

Columns: `production_order_id`, `style`, `buyer`, `warehouse_id`, `order_date`, `due_date`, `target_qty_pcs`, `status`, `source`

## bom_items (1735 rows)
BOM per production order: required/allocated(reserved)/issued qty.

Columns: `bom_item_id`, `production_order_id`, `material_id`, `required_qty`, `allocated_qty`, `issued_qty`, `uom`, `source`

## inventory_snapshots (14400 rows)
Monthly received/consumed/closing per material x warehouse, derived from opening+movements.

Columns: `material_id`, `warehouse_id`, `period_month`, `received_qty`, `consumed_qty`, `closing_qty`, `closing_value`, `uom`, `source`

## material_compatibility (340 rows)
Candidate substitute pairs, similarity score, QC status pending/approved/rejected with reason.

Columns: `compatibility_id`, `source_material_id`, `candidate_material_id`, `similarity_score`, `qc_status`, `reviewer`, `reason`, `review_date`, `source`

## recovery_recommendations (65 rows)
Recovery options with estimated gross/costs/net, value type, assumptions, approval status.

Columns: `recommendation_id`, `material_id`, `strategy`, `recoverable_qty`, `uom`, `estimated_gross_value`, `estimated_costs`, `estimated_net_value`, `value_type`, `assumptions`, `approval_status`, `created_date`, `source`

## recovery_actions (11 rows)
Executed recoveries: executed qty and realized net value (separate from estimate).

Columns: `action_id`, `recommendation_id`, `material_id`, `strategy`, `executed_qty`, `realized_net_value`, `execution_date`, `warehouse_id`, `source`

## labels_dead_stock (3600 rows)
Material-month labels: dead_90d/dead_180d = no consumption and no new BOM demand in horizon while closing qty > 0. Blank when horizon exceeds data.

Columns: `material_id`, `period_month`, `closing_qty`, `uom`, `source`, `future_consumption_90d`, `future_bom_demand_90d`, `dead_90d`, `future_consumption_180d`, `future_bom_demand_180d`, `dead_180d`
