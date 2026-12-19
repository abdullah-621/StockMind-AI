#!/usr/bin/env python3
"""Prepares the synthetic dataset v2 CSV files for StockMind.

Usage: python3 scripts/synthetic-v2-to-sql.py <folder with the CSV files> <function.sql> <staging.json.gz>

Writes (1) the SQL of the Admin-only import function sm_apply_synthetic_v2, which reads staged rows with
fixed statements only, and (2) the rows to stage, one list per entity.

Values are copied exactly. Only formats are converted where the tables need it (see the comments
marked "format"). Every row is flagged synthetic. External CSV ids are kept in import_id_map.
"""
import gzip
import json
import sys

import pandas as pd

src, out, out_rows = sys.argv[1], sys.argv[2], sys.argv[3]
DATASET = "synthetic-v2"
staged = {}  # entity key -> list of row objects (all values text or null)
rd = lambda n: pd.read_csv(f"{src}/{n}.csv", dtype=str, keep_default_na=False)

wh, sup, mat = rd("warehouses"), rd("suppliers"), rd("materials")
bal, opening = rd("inventory_balances"), rd("opening_balances")
prod, bom = rd("production_orders"), rd("bom_items")
po, pol = rd("purchase_orders"), rd("purchase_order_lines")
mov, snap = rd("stock_movements"), rd("inventory_snapshots")
comp, rec, act = rd("material_compatibility"), rd("recovery_recommendations"), rd("recovery_actions")

for df in (wh, sup, mat, bal, opening, prod, bom, po, pol, mov, snap, comp, rec, act):
    assert (df["source"] == "synthetic").all()


def s(v):  # text value
    return None if v is None or v == "" else str(v)


def n(v):  # numeric value, kept exactly as written in the CSV
    if v is None or v == "":
        return None
    float(v)
    return str(v)


def lit(v):
    return "'" + str(v).replace("'", "''") + "'"


def stage(key, cols, rows):
    """Registers rows for staging and returns the SQL source that reads them back."""
    staged[key] = [dict(zip(cols, r)) for r in rows]
    spec = ", ".join(f"{c} text" for c in cols)
    return (f"select x.* from public.import_staging st cross join lateral jsonb_to_recordset(st.rows) as x({spec}) "
            f"where st.dataset = '{DATASET}' and st.entity = '{key}'")


def map_join(alias, entity, col, left=False):
    return f"{'left ' if left else ''}join public.import_id_map {alias} on {alias}.entity = '{entity}' and {alias}.external_id = s.{col}"


def mapped_insert(entity, table, cols, src_cols, rows, select, joins="", natural=None, update=None, guard=""):
    """One statement: resolve ids (existing mapping, natural key, or a new id), upsert, record the mapping."""
    nat = f"(select t.id from public.{table} t where {natural}), " if natural else ""
    upd = ", ".join(f"{c} = excluded.{c}" for c in (update or [c for c in cols if c != "id"]))
    return f"""
  with s as (
    {stage(table, src_cols, rows)}
  ),
  r as (
  select s.*, coalesce(
    (select x.internal_id from public.import_id_map x where x.entity = '{entity}' and x.external_id = s.ext),
    {nat}nextval(pg_get_serial_sequence('public.{table}', 'id'))::int) as new_id
  from s
),
ins as (
  insert into public.{table} ({", ".join(cols)})
  select {select}
  from r s {joins}
  on conflict (id) do update set {upd}{guard}
  returning id
)
insert into public.import_id_map (entity, external_id, internal_id)
select '{entity}', ext, new_id from r
on conflict (entity, external_id) do update set internal_id = excluded.internal_id;
"""


sql = []
steps = {}


def STEP(k):
    global sql
    sql = steps.setdefault(k, [])


STEP(1)

# ---------- Remove the v1 synthetic sample (rows flagged synthetic, and what hangs off them) ----------
sql.append("""
delete from public.notifications where id is not null;
delete from public.inventory_risk_assessments where material_id in (select id from public.materials where is_synthetic);
delete from public.demand_forecasts where material_id in (select id from public.materials where is_synthetic);
delete from public.financial_records where material_id in (select id from public.materials where is_synthetic);
delete from public.material_compatibility where is_synthetic
  or source_material_id in (select id from public.materials where is_synthetic)
  or candidate_material_id in (select id from public.materials where is_synthetic);
delete from public.recovery_actions where is_synthetic
  or recommendation_id in (select id from public.recovery_recommendations where is_synthetic or material_id in (select id from public.materials where is_synthetic));
delete from public.recovery_recommendations where is_synthetic or material_id in (select id from public.materials where is_synthetic);
delete from public.stock_movements where is_synthetic or material_id in (select id from public.materials where is_synthetic);
delete from public.purchase_order_items where is_synthetic or material_id in (select id from public.materials where is_synthetic);
delete from public.purchase_orders po where po.is_synthetic or not exists (select 1 from public.purchase_order_items i where i.purchase_order_id = po.id);
delete from public.bom_items where is_synthetic or material_id in (select id from public.materials where is_synthetic);
delete from public.production_orders where is_synthetic;
delete from public.inventory_snapshots where is_synthetic or material_id in (select id from public.materials where is_synthetic);
delete from public.buyer_restrictions where is_synthetic;
delete from public.inventory_balances where source = 'synthetic';
delete from public.opening_balances where source = 'synthetic';
delete from public.materials where is_synthetic;
delete from public.import_id_map where entity not in ('warehouse', 'supplier');
""")
wh_codes = ",".join(lit(c) for c in wh["warehouse_id"])
sup_codes = ",".join(lit(c) for c in sup["supplier_id"])
sql.append(f"""
delete from public.warehouses w where w.is_synthetic and w.code not in ({wh_codes})
  and not exists (select 1 from public.materials x where x.warehouse_id = w.id)
  and not exists (select 1 from public.purchase_orders x where x.warehouse_id = w.id)
  and not exists (select 1 from public.production_orders x where x.warehouse_id = w.id)
  and not exists (select 1 from public.inventory_snapshots x where x.warehouse_id = w.id)
  and not exists (select 1 from public.stock_movements x where x.warehouse_id = w.id)
  and not exists (select 1 from public.inventory_balances x where x.warehouse_id = w.id)
  and not exists (select 1 from public.opening_balances x where x.warehouse_id = w.id);
delete from public.suppliers p where p.is_synthetic and p.code not in ({sup_codes})
  and not exists (select 1 from public.materials x where x.supplier_id = p.id)
  and not exists (select 1 from public.purchase_orders x where x.supplier_id = p.id);
""")

# ---------- warehouses (code = CSV id) and suppliers (reliability_score -> on_time_rate) ----------
sql.append(mapped_insert(
    "warehouse", "warehouses", ["id", "code", "name", "location", "capacity_units", "manager_name", "is_synthetic"],
    ["ext", "name", "location", "capacity"],
    [[s(r.warehouse_id), s(r.name), s(r.location), n(r.capacity_units)] for r in wh.itertuples()],
    "s.new_id, s.ext, s.name, s.location, s.capacity::double precision, 'Not recorded', true",
    natural="t.code = s.ext", update=["name", "location", "capacity_units", "is_synthetic"]))
sql.append(mapped_insert(
    "supplier", "suppliers", ["id", "code", "name", "country", "avg_lead_time_days", "on_time_rate", "contact_email", "is_synthetic"],
    ["ext", "name", "country", "lead", "rel"],
    [[s(r.supplier_id), s(r.name), s(r.country), n(r.lead_time_days), n(r.reliability_score)] for r in sup.itertuples()],
    "s.new_id, s.ext, s.name, s.country, s.lead::int, s.rel::double precision, '', true",
    natural="t.code = s.ext", update=["name", "country", "avg_lead_time_days", "on_time_rate", "is_synthetic"]))

# ---------- categories: CSV category name -> the app's category (looked up by name, created if missing) ----------
CATS = {
    "knitted_fabric": "Knitted Fabrics", "woven_fabric": "Woven Fabrics", "yarn": "Spinning Yarns",
    "trims": "Trims & Accessories", "dyeing_auxiliary": "Dyeing Auxiliaries",
}
assert set(mat["category"]) <= set(CATS)
sql.append("insert into public.material_categories (name, description)\nselect v.name, 'Created by the synthetic v2 import' from (values "
           + ",".join(f"({lit(v)})" for v in CATS.values())
           + ") v(name)\nwhere not exists (select 1 from public.material_categories c where c.name = v.name);\n")

# ---------- materials ----------
balf = bal.assign(a=bal["available_qty"].astype(float))
movs = mov.sort_values("movement_date")
rows = []
for r in mat.itertuples():
    b = balf[balf.material_id == r.material_id]
    assert len(b) > 0, r.material_id
    by_wh = b.groupby("warehouse_id").a.sum()
    primary_wh = sorted(by_wh.index, key=lambda w: (-by_wh[w], w))[0]  # warehouse holding the most stock
    primary_batch = b[b.warehouse_id == primary_wh].sort_values(["a", "batch_number"], ascending=[False, True]).iloc[0].batch_number
    m = movs[movs.material_id == r.material_id]
    ob = opening[opening.material_id == r.material_id]
    ins = m[m.movement_type == "IN"]
    first_in = ins.movement_date.min() if len(ins) else None
    first_open = ob.balance_date.min() if len(ob) else None
    purchase_date = min(d for d in (first_in, first_open) if d)  # first time the material entered stock
    last_move = m.movement_date.max() if len(m) else purchase_date
    peaks = json.dumps([int(x) for x in r.seasonal_peak_months.split(";") if x])  # format: "4;5" -> "[4,5]"
    rows.append([
        s(r.material_id), s(r.sku), s(r.name), s(CATS[r.category]), s(r.construction.replace("_", " ").title()), s(r.composition),
        s(r.composition_json), s(r.construction), n(r.gsm), n(r.width_inches), s(r.color), s(r.color_family), s(r.quality_grade),
        s(r.uom), n(r.unit_cost), n(r.min_stock_level), n(r.lead_time_days), n(r.shelf_life_days), s(peaks), n(r.shrinkage_pct),
        n(r.color_fastness), s(r.primary_supplier_id), s(primary_wh), s(primary_batch), s(purchase_date), s(last_move),
    ])
mat_cols = ["id", "sku", "name", "category_id", "material_type", "composition", "composition_json", "color", "color_family", "gsm",
            "width_inches", "construction", "quality_grade", "uom", "warehouse_id", "supplier_id", "purchase_price", "purchase_date",
            "last_movement_date", "batch_number", "min_stock_level", "lead_time_days", "shelf_life_days", "seasonal_peak_months",
            "shrinkage_pct", "color_fastness_rating", "is_synthetic"]
sql.append(mapped_insert(
    "material", "materials", mat_cols,
    ["ext", "sku", "name", "cat", "mtype", "composition", "cjson", "construction", "gsm", "width", "color", "family", "grade", "uom",
     "cost", "minstock", "lead", "shelf", "peaks", "shrink", "fast", "sup_ext", "wh_ext", "batch", "pdate", "ldate"],
    rows,
    # format: materials without a GSM or width (yarn, trims, chemicals) store 0, as the app does for "not applicable"
    "s.new_id, s.sku, s.name, c.id, s.mtype, s.composition, s.cjson::jsonb, s.color, s.family, coalesce(s.gsm::double precision, 0), "
    "coalesce(s.width::double precision, 0), s.construction, s.grade, s.uom, mw.internal_id, ms.internal_id, s.cost::double precision, "
    "s.pdate, s.ldate, s.batch, s.minstock::double precision, s.lead::int, s.shelf::int, s.peaks, s.shrink::double precision, "
    "s.fast::double precision, true",
    joins="join public.material_categories c on c.name = s.cat " + map_join("mw", "warehouse", "wh_ext") + " " + map_join("ms", "supplier", "sup_ext"),
    natural="t.sku = s.sku", guard=" where public.materials.is_synthetic"))

# ---------- buyer restrictions noted on materials ----------
BR = {
    "Approved buyers only": ("All buyers", "approved_buyers_only"),
    "Shade approval required": ("All buyers", "shade_approval_required"),
    "No Buyer-B": ("Buyer-B (US)", "excluded_material"),
}
rows = []
for r in mat.itertuples():
    if r.buyer_restrictions:
        buyer, rule = BR[r.buyer_restrictions]
        rows.append([s(f"{r.material_id}:{rule}"), s(r.material_id), s(buyer), s(rule), s(r.buyer_restrictions), s(f"From materials.csv for {r.sku}")])
sql.append(mapped_insert(
    "buyer_restriction", "buyer_restrictions", ["id", "buyer_name", "rule_type", "rule_value", "notes", "is_synthetic", "material_id"],
    ["ext", "mat_ext", "buyer", "rule", "val", "notes"], rows,
    "s.new_id, s.buyer, s.rule, s.val, s.notes, true, mm.internal_id", joins=map_join("mm", "material", "mat_ext")))

# ---------- inventory balances (exact quantities) and opening balances (reconciliation only) ----------
sql.append(f"""
with s as (
    {stage("inventory_balances", ["mat_ext", "wh_ext", "batch", "avail", "reserved", "cost", "uom"], [[s(r.material_id), s(r.warehouse_id), s(r.batch_number), n(r.available_qty), n(r.reserved_qty), n(r.unit_cost), s(r.uom)] for r in bal.itertuples()])}
)
insert into public.inventory_balances (material_id, warehouse_id, batch_number, available_qty, reserved_qty, unit_cost, uom, source)
select mm.internal_id, mw.internal_id, s.batch, s.avail::double precision, s.reserved::double precision, s.cost::double precision, s.uom, 'synthetic'
from s {map_join("mm", "material", "mat_ext")} {map_join("mw", "warehouse", "wh_ext")}
on conflict on constraint inventory_balances_key do update set available_qty = excluded.available_qty, reserved_qty = excluded.reserved_qty,
  unit_cost = excluded.unit_cost, uom = excluded.uom, source = excluded.source, updated_at = now();
""")
sql.append(f"""
with s as (
    {stage("opening_balances", ["mat_ext", "wh_ext", "batch", "bdate", "qty", "cost"], [[s(r.material_id), s(r.warehouse_id), s(r.batch_number), s(r.balance_date), n(r.opening_qty), n(r.unit_cost)] for r in opening.itertuples()])}
)
insert into public.opening_balances (material_id, warehouse_id, batch_number, balance_date, opening_qty, unit_cost, source)
select mm.internal_id, mw.internal_id, s.batch, s.bdate, s.qty::double precision, s.cost::double precision, 'synthetic'
from s {map_join("mm", "material", "mat_ext")} {map_join("mw", "warehouse", "wh_ext")}
on conflict on constraint opening_balances_key do update set balance_date = excluded.balance_date, opening_qty = excluded.opening_qty,
  unit_cost = excluded.unit_cost, source = excluded.source;
""")

STEP(2)
# ---------- production orders and BOM lines ----------
assert set(prod["status"]) <= {"Planned", "In Progress", "Completed", "Cancelled"}
sql.append(mapped_insert(
    "production_order", "production_orders",
    ["id", "order_code", "style_name", "buyer_name", "warehouse_id", "status", "target_qty", "due_date", "created_at", "is_synthetic"],
    ["ext", "style", "buyer", "wh_ext", "odate", "due", "qty", "status"],
    [[s(r.production_order_id), s(r.style), s(r.buyer), s(r.warehouse_id), s(r.order_date), s(r.due_date), n(r.target_qty_pcs), s(r.status)] for r in prod.itertuples()],
    "s.new_id, s.ext, s.style, s.buyer, mw.internal_id, s.status, s.qty::int, s.due, s.odate::timestamptz, true",
    joins=map_join("mw", "warehouse", "wh_ext"), natural="t.order_code = s.ext"))
assert set(bom["production_order_id"]) <= set(prod["production_order_id"]) and set(bom["material_id"]) <= set(mat["material_id"])
sql.append(mapped_insert(
    "bom_item", "bom_items", ["id", "production_order_id", "material_id", "required_qty", "allocated_qty", "issued_qty", "is_synthetic"],
    ["ext", "prod_ext", "mat_ext", "req", "alloc", "issued"],
    [[s(r.bom_item_id), s(r.production_order_id), s(r.material_id), n(r.required_qty), n(r.allocated_qty), n(r.issued_qty)] for r in bom.itertuples()],
    "s.new_id, mp.internal_id, mm.internal_id, s.req::double precision, s.alloc::double precision, s.issued::double precision, true",
    joins=map_join("mp", "production_order", "prod_ext") + " " + map_join("mm", "material", "mat_ext")))

# ---------- purchase orders (po_number = CSV id) and lines ----------
assert set(po["status"]) <= {"Draft", "Pending Approval", "Approved", "Ordered", "Partially Received", "Received", "Cancelled"}
totals = pol.assign(v=pol.quantity_ordered.astype(float) * pol.unit_price.astype(float)).groupby("purchase_order_id").v.sum()
sql.append(mapped_insert(
    "purchase_order", "purchase_orders",
    ["id", "po_number", "supplier_id", "warehouse_id", "status", "expected_delivery_date", "total_amount", "notes", "created_at",
     "order_date", "received_date", "is_synthetic"],
    ["ext", "sup_ext", "wh_ext", "odate", "edate", "status", "reason", "rdate", "total"],
    [[s(r.purchase_order_id), s(r.supplier_id), s(r.warehouse_id), s(r.order_date), s(r.expected_date), s(r.status), s(r.reason),
      s(r.received_date), n(f"{totals[r.purchase_order_id]:.2f}")] for r in po.itertuples()],
    "s.new_id, s.ext, ms.internal_id, mw.internal_id, s.status, s.edate, s.total::double precision, s.reason, s.odate::timestamptz, "
    "s.odate, s.rdate, true",
    joins=map_join("ms", "supplier", "sup_ext") + " " + map_join("mw", "warehouse", "wh_ext"), natural="t.po_number = s.ext"))
sql.append(mapped_insert(
    "purchase_order_line", "purchase_order_items",
    ["id", "purchase_order_id", "material_id", "ordered_qty", "received_qty", "unit_price", "is_synthetic"],
    ["ext", "po_ext", "mat_ext", "ordered", "received", "price"],
    [[s(r.purchase_order_line_id), s(r.purchase_order_id), s(r.material_id), n(r.quantity_ordered), n(r.quantity_received), n(r.unit_price)] for r in pol.itertuples()],
    "s.new_id, mp.internal_id, mm.internal_id, s.ordered::double precision, s.received::double precision, s.price::double precision, true",
    joins=map_join("mp", "purchase_order", "po_ext") + " " + map_join("mm", "material", "mat_ext")))

STEP(3)
# ---------- stock movements: signed change -> type + unsigned quantity ----------
assert set(mov["movement_type"]) <= {"IN", "OUT", "ADJUST", "TRANSFER_IN", "TRANSFER_OUT", "RETURN", "SCRAP"}
assert set(mov.purchase_order_id) - {""} <= set(po.purchase_order_id) and set(mov.production_order_id) - {""} <= set(prod.production_order_id)
rows = []
for r in mov.itertuples():
    q = r.quantity_change.lstrip("-")  # format: the sign is carried by the movement type
    rows.append([s(r.movement_id), s(r.movement_date), s(r.material_id), s(r.warehouse_id), s(r.batch_number), s(r.movement_type), n(q),
                 n(r.before_qty), n(r.after_qty), s(r.reference_code), s(r.purchase_order_id), s(r.production_order_id), s(r.notes)])
sql.append(mapped_insert(
    "stock_movement", "stock_movements",
    ["id", "material_id", "warehouse_id", "movement_type", "quantity", "reference_code", "batch_number", "notes", "movement_date",
     "is_synthetic", "created_at", "before_qty", "after_qty", "purchase_order_id", "production_order_id"],
    ["ext", "mdate", "mat_ext", "wh_ext", "batch", "mtype", "qty", "before", "after", "ref", "po_ext", "prod_ext", "notes"], rows,
    "s.new_id, mm.internal_id, mw.internal_id, s.mtype, s.qty::double precision, s.ref, s.batch, coalesce(s.notes, ''), s.mdate, true, "
    "s.mdate::timestamptz, s.before::double precision, s.after::double precision, mp.internal_id, mr.internal_id",
    joins=map_join("mm", "material", "mat_ext") + " " + map_join("mw", "warehouse", "wh_ext") + " "
    + map_join("mp", "purchase_order", "po_ext", left=True) + " " + map_join("mr", "production_order", "prod_ext", left=True)))

# ---------- monthly snapshots per material, warehouse and month ----------
STEP(4)
if True:
    sql.append(f"""
with s as (
    {stage("inventory_snapshots", ["mat_ext", "wh_ext", "period", "received", "consumed", "closing", "val"], [[s(r.material_id), s(r.warehouse_id), s(r.period_month), n(r.received_qty), n(r.consumed_qty), n(r.closing_qty), n(r.closing_value)] for r in snap.itertuples()])}
)
insert into public.inventory_snapshots (material_id, warehouse_id, period_ym, closing_qty, consumed_qty, received_qty, snapshot_value, is_synthetic)
select mm.internal_id, mw.internal_id, s.period, s.closing::double precision, s.consumed::double precision, s.received::double precision, s.val::double precision, true
from s {map_join("mm", "material", "mat_ext")} {map_join("mw", "warehouse", "wh_ext")}
on conflict on constraint inventory_snapshots_material_warehouse_period_key do update set closing_qty = excluded.closing_qty,
  consumed_qty = excluded.consumed_qty, received_qty = excluded.received_qty, snapshot_value = excluded.snapshot_value, is_synthetic = true;
""")

STEP(5)
# ---------- material compatibility (QC status kept, including rejected) ----------
assert set(comp["qc_status"]) <= {"Pending QC", "Approved", "Rejected"}
rows = []
for r in comp.itertuples():
    # format: the app stores similarity as a percentage (0-100); the CSV holds a 0-1 fraction
    score = f"{float(r.similarity_score) * 100:.4f}".rstrip("0").rstrip(".")
    decided = r.review_date if r.qc_status != "Pending QC" else ""
    rows.append([s(r.compatibility_id), s(r.source_material_id), s(r.candidate_material_id), n(score), s(r.qc_status),
                 s(f"Reviewer: {r.reviewer}" if r.reviewer else "Awaiting review"), s(r.reason), s(r.review_date), s(decided)])
sql.append(mapped_insert(
    "compatibility", "material_compatibility",
    ["id", "source_material_id", "candidate_material_id", "similarity_score", "qc_status", "notes", "created_at", "decision_reason",
     "decided_at", "is_synthetic"],
    ["ext", "src_ext", "cand_ext", "score", "status", "notes", "reason", "rdate", "ddate"], rows,
    "s.new_id, m1.internal_id, m2.internal_id, s.score::double precision, s.status, s.notes, s.rdate::timestamptz, coalesce(s.reason, ''), "
    "s.ddate::timestamptz, true",
    joins=map_join("m1", "material", "src_ext") + " " + map_join("m2", "material", "cand_ext")))

# ---------- recovery recommendations and actions (estimated and realized stay in separate fields) ----------
STRAT = {"Internal Reuse": "Reuse in Production", "Inter-Warehouse Transfer": "Inter-Warehouse Transfer",
         "Resale / Liquidation": "Resale / Liquidation", "Recycling": "Recycling"}
APPR = {"Pending Approval": "Pending Review", "Approved": "Approved", "Rejected": "Rejected", "Executed": "Executed"}
VTYPE = {"recovery_revenue": "Recovery Revenue", "avoided_procurement_cost": "Avoided Procurement Cost"}
sql.append(mapped_insert(
    "recovery_recommendation", "recovery_recommendations",
    ["id", "material_id", "strategy", "recoverable_qty", "gross_estimated_value", "estimated_costs", "net_estimated_value", "value_type",
     "assumptions_json", "approval_status", "notes", "created_at", "updated_at", "is_synthetic"],
    ["ext", "mat_ext", "strategy", "qty", "gross", "costs", "net", "vtype", "assumptions", "status", "cdate"],
    [[s(r.recommendation_id), s(r.material_id), s(STRAT[r.strategy]), n(r.recoverable_qty), n(r.estimated_gross_value), n(r.estimated_costs),
      n(r.estimated_net_value), s(VTYPE[r.value_type]), s(json.dumps([r.assumptions])), s(APPR[r.approval_status]), s(r.created_date)] for r in rec.itertuples()],
    "s.new_id, mm.internal_id, s.strategy, s.qty::double precision, s.gross::double precision, s.costs::double precision, s.net::double precision, "
    "s.vtype, s.assumptions, s.status, '', s.cdate::timestamptz, s.cdate::timestamptz, true",
    joins=map_join("mm", "material", "mat_ext")))
assert set(act["recommendation_id"]) <= set(rec["recommendation_id"])
sql.append(mapped_insert(
    "recovery_action", "recovery_actions",
    ["id", "recommendation_id", "action_type", "actual_recovered_qty", "realized_net_value", "outcome_notes", "executed_at", "is_synthetic"],
    ["ext", "rec_ext", "atype", "qty", "val", "notes", "edate"],
    [[s(r.action_id), s(r.recommendation_id), s(STRAT[r.strategy] + " Executed"), n(r.executed_qty), n(r.realized_net_value),
      s(f"Synthetic v2 action from warehouse {r.warehouse_id}"), s(r.execution_date)] for r in act.itertuples()],
    "s.new_id, mr.internal_id, s.atype, s.qty::double precision, s.val::double precision, s.notes, s.edate::timestamptz, true",
    joins=map_join("mr", "recovery_recommendation", "rec_ext")))

# ---------- the sample that "Restore sample data" puts back is now v2 ----------
TABLES = ["materials", "inventory_balances", "opening_balances", "inventory_snapshots", "production_orders", "bom_items", "purchase_orders",
          "purchase_order_items", "stock_movements", "recovery_recommendations", "recovery_actions", "material_compatibility",
          "financial_records", "buyer_restrictions"]
# Only synthetic rows go into the sample baseline; factory rows are never part of it.
FLAG = {"inventory_balances": "t.source = 'synthetic'", "opening_balances": "t.source = 'synthetic'", "financial_records": "false"}
sql.append("delete from public.dataset_baselines where table_name is not null;\ninsert into public.dataset_baselines (table_name, load_order, rows) values\n"
           + ",\n".join(f"  ('{t}', {i + 1}, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.{t} t where {FLAG.get(t, 't.is_synthetic')}))" for i, t in enumerate(TABLES))
           + f",\n  ('import_id_map', {len(TABLES) + 1}, (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.import_id_map t));\n")

sql.append(f"delete from public.import_staging where dataset = '{DATASET}';\n")

body = ""
for k in sorted(steps):
    body += f"  {'if' if k == 1 else 'elsif'} p_step = {k} then\n" + "".join(steps[k])
body += "  else\n    raise exception 'Unknown import step.' using errcode = 'SM400';\n  end if;\n"

fn = f"""-- Admin-only import of the synthetic dataset v2 from staged rows. Generated by scripts/synthetic-v2-to-sql.py; do not edit by hand.
-- Fixed statements only (no dynamic SQL). Run steps 1 to {max(steps)} in order; each step can be repeated safely.
create or replace function public.sm_apply_synthetic_v2(p_step int)
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare _mid int := public.sm_require_roles('{{Admin}}');
begin
  if not exists (select 1 from public.import_staging where dataset = '{DATASET}') then
    raise exception 'No staged rows found for the synthetic v2 dataset.' using errcode = 'SM400';
  end if;
{body}
  perform public.sm_audit(_mid, 'IMPORT_SYNTHETIC_V2', 'dataset', 'synthetic-v2', 'Applied synthetic dataset v2 import step ' || p_step);
  return jsonb_build_object('step', p_step, 'materials', (select count(*) from public.materials),
    'stockMovements', (select count(*) from public.stock_movements));
end $fn$;
revoke execute on function public.sm_apply_synthetic_v2(int) from public, anon;
grant execute on function public.sm_apply_synthetic_v2(int) to authenticated, service_role;
"""
open(out, "w").write(fn)
with gzip.open(out_rows, "wt", compresslevel=9) as f:
    json.dump(staged, f, separators=(",", ":"))
print("wrote", out, round(len(fn) / 1e3, 1), "KB;", out_rows, {k: len(v) for k, v in staged.items()})
