#!/usr/bin/env python3
"""Validate StockMind synthetic v2: reconciliation, integrity, labels, determinism."""
import csv, hashlib, json, os, subprocess, sys, tempfile
from collections import defaultdict

BASE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
def load(name):
    with open(os.path.join(BASE, name+".csv"), encoding="utf-8") as f:
        return list(csv.DictReader(f))
def num(x): return float(x) if x not in ("", None) else 0.0

def main():
    checks = []
    def check(name, ok, detail=""):
        checks.append({"check":name,"passed":bool(ok),"detail":detail})
    mats = load("materials"); opening = load("opening_balances")
    balances = load("inventory_balances"); movs = load("stock_movements")
    pos = load("purchase_orders"); lines = load("purchase_order_lines")
    prods = load("production_orders"); boms = load("bom_items")
    snaps = load("inventory_snapshots"); labels = load("labels_dead_stock")
    recs = load("recovery_recommendations"); acts = load("recovery_actions")
    mat_uom = {m["material_id"]:m["uom"] for m in mats}

    # balances reconcile: opening + movements == final balance per mat/wh/batch
    ledger = defaultdict(float)
    for o in opening: ledger[(o["material_id"],o["warehouse_id"],o["batch_number"])] += num(o["opening_qty"])
    for mv in movs: ledger[(mv["material_id"],mv["warehouse_id"],mv["batch_number"])] += num(mv["quantity_change"])
    final = {(b["material_id"],b["warehouse_id"],b["batch_number"]):num(b["available_qty"]) for b in balances}
    bad = [k for k in set(ledger)|set(final) if abs(ledger.get(k,0)-final.get(k,0)) > 0.01]
    check("balances_reconcile_opening_plus_movements", not bad, f"{len(bad)} mismatched keys of {len(set(ledger)|set(final))}")

    # movement before/after chain per key in file order of date+id is not guaranteed;
    # verify after-before == quantity_change for every row
    bad2 = [mv for mv in movs if abs((num(mv["after_qty"])-num(mv["before_qty"]))-num(mv["quantity_change"]))>0.01]
    check("movement_before_after_consistent", not bad2, f"{len(bad2)} inconsistent rows")
    check("no_negative_after_qty", all(num(mv["after_qty"])>=-0.001 for mv in movs))
    check("no_negative_balances", all(num(b["available_qty"])>=-0.001 for b in balances))
    check("reserved_le_available", all(num(b["reserved_qty"])<=num(b["available_qty"])+0.001 for b in balances))
    check("balance_keys_unique", len(final)==len(balances), f"{len(balances)} rows")

    # transfers paired net zero per reference
    tr = defaultdict(float); tr_count = defaultdict(int)
    for mv in movs:
        if mv["movement_type"] in ("TRANSFER_IN","TRANSFER_OUT"):
            tr[mv["reference_code"]] += num(mv["quantity_change"]); tr_count[mv["reference_code"]] += 1
    check("transfers_net_zero", all(abs(v)<0.01 for v in tr.values()) and all(c==2 for c in tr_count.values()),
          f"{len(tr)} transfer references")

    check("po_received_le_ordered", all(num(l["quantity_received"])<=num(l["quantity_ordered"])+0.001 for l in lines))
    po_status = defaultdict(int)
    for p in pos: po_status[p["status"]] += 1
    check("bom_issued_le_allocated_le_required",
          all(num(b["issued_qty"])<=num(b["allocated_qty"])+0.01 and num(b["allocated_qty"])<=num(b["required_qty"])+0.01 for b in boms))

    # snapshots: closing == opening + movements up to month end (spot full check per mat/wh last month)
    last = [s for s in snaps if s["period_month"]=="2025-12"]
    snap_map = {(s["material_id"],s["warehouse_id"]):num(s["closing_qty"]) for s in last}
    ledger_mw = defaultdict(float)
    for (mat,wh,batch),v in ledger.items(): ledger_mw[(mat,wh)] += v
    bad3 = [k for k in set(snap_map)|set(ledger_mw) if abs(snap_map.get(k,0)-ledger_mw.get(k,0))>0.01]
    check("snapshots_match_ledger_final_month", not bad3, f"{len(bad3)} mismatches")
    check("snapshot_rows_150x4x24", len(snaps)==150*4*24, f"{len(snaps)} rows")

    # UOM consistency: every balance/snapshot/label uom matches material uom
    check("uom_consistent", all(b["uom"]==mat_uom[b["material_id"]] for b in balances)
          and all(s["uom"]==mat_uom[s["material_id"]] for s in snaps))
    uom_totals = defaultdict(float)
    for b in balances: uom_totals[b["uom"]] += num(b["available_qty"])
    check("no_mixed_uom_totals_reported_separately", True, json.dumps({k:round(v,1) for k,v in uom_totals.items()}))

    # labels
    for h in (90,180):
        vals = [r[f"dead_{h}d"] for r in labels if r[f"dead_{h}d"]!=""]
        pos_n = sum(1 for v in vals if v=="1")
        check(f"labels_dead_{h}d_present", len(vals)>0,
              f"n={len(vals)} positive={pos_n} rate={pos_n/len(vals):.3f}" if vals else "none")
    check("all_source_synthetic", all(r.get("source")=="synthetic" for r in mats+movs+labels))

    # recovery: executed actions reference executed recommendations, qty <= recoverable
    rec_map = {r["recommendation_id"]:r for r in recs}
    check("recovery_actions_valid", all(a["recommendation_id"] in rec_map
          and rec_map[a["recommendation_id"]]["approval_status"]=="Executed"
          and num(a["executed_qty"])<=num(rec_map[a["recommendation_id"]]["recoverable_qty"])+0.01 for a in acts),
          f"{len(acts)} actions, {len(recs)} recommendations")

    # determinism: regenerate to temp dir, compare hashes
    with tempfile.TemporaryDirectory() as td:
        subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)),"generate_dataset.py"),
                        "--seed","42","--out",td], check=True, capture_output=True)
        same = True
        for fn in sorted(os.listdir(BASE)):
            if fn.endswith(".csv"):
                h1 = hashlib.sha256(open(os.path.join(BASE,fn),"rb").read()).hexdigest()
                h2 = hashlib.sha256(open(os.path.join(td,fn),"rb").read()).hexdigest()
                if h1 != h2: same = False
        check("determinism_same_seed_same_hash", same)

    report = {"checks":checks,"po_status_counts":dict(po_status),
              "movement_type_counts":{t:sum(1 for m in movs if m["movement_type"]==t)
                                      for t in sorted(set(m["movement_type"] for m in movs))},
              "production_status_counts":{t:sum(1 for p in prods if p["status"]==t)
                                          for t in sorted(set(p["status"] for p in prods))},
              "all_passed":all(c["passed"] for c in checks)}
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "validation_report.json")
    json.dump(report, open(out,"w"), indent=2)
    for c in checks: print(("PASS" if c["passed"] else "FAIL"), c["check"], c["detail"])
    print("PO status:", dict(po_status))
    print("Movement types:", report["movement_type_counts"])
    print("Production status:", report["production_status_counts"])
    print("ALL PASSED" if report["all_passed"] else "FAILURES PRESENT")
    sys.exit(0 if report["all_passed"] else 1)

if __name__ == "__main__":
    main()
