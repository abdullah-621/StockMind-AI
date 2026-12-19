#!/usr/bin/env python3
"""StockMind AI synthetic dataset v2 generator.

Deterministic, stdlib-only, causal simulation:
seasonal production orders -> BOM -> reservation/issue -> procurement PO
(partial/full receipts) -> transfers/returns/adjustments/scrap -> QC ->
recovery -> dead-stock labels. Balances/snapshots derive from the ledger.

Attribute ranges are domain-plausible assumptions informed by the Mendeley
knitting dataset description (composition/construction/GSM/rejection);
actual Mendeley rows were NOT downloaded, so this is not row-level calibration.
All data is synthetic (source=synthetic) and must never be presented as
real factory data.
"""
import argparse, csv, hashlib, json, math, os, random
from collections import defaultdict
from datetime import date, timedelta

START = date(2024, 1, 1)
MONTHS = 24
END = date(2025, 12, 31)

def daterange_months():
    y, m = START.year, START.month
    for i in range(MONTHS):
        yield i, y, m
        m += 1
        if m > 12: m, y = 1, y + 1

def month_start(i):
    y = START.year + (START.month - 1 + i) // 12
    m = (START.month - 1 + i) % 12 + 1
    return date(y, m, 1)

def add_months(d, n):
    y = d.year + (d.month - 1 + n) // 12
    m = (d.month - 1 + n) % 12 + 1
    day = min(d.day, [31,29 if y%4==0 and (y%100!=0 or y%400==0) else 28,31,30,31,30,31,31,30,31,30,31][m-1])
    return date(y, m, day)

COLORS = [("Navy","blue"),("Black","black"),("White","white"),("Grey Melange","grey"),
          ("Maroon","red"),("Olive","green"),("Sky Blue","blue"),("Beige","neutral"),
          ("Charcoal","grey"),("Mustard","yellow"),("Teal","green"),("Burgundy","red")]
BUYERS = ["Buyer-A (EU)","Buyer-B (US)","Buyer-C (UK)","Buyer-D (JP)","Buyer-E (AU)"]
STYLES = ["Basic Tee","Polo Shirt","Hoodie","Sweatshirt","Tank Top","Legging","Jogger",
          "Denim Jacket","Chino Pant","Kids Set","Active Tee","Henley"]

CAT_SPEC = {
    # category: (count, uom, constructions, gsm range, width range, cost range, qty scale)
    "knitted_fabric": (60, "kg", ["single_jersey","rib","interlock","pique","fleece","french_terry"], (120,320), (36,72), (3.2,7.5), 900),
    "woven_fabric":   (35, "meters", ["poplin","twill","denim","canvas","oxford","chambray"], (90,380), (44,64), (1.8,5.5), 1600),
    "yarn":           (25, "kg", ["ring_spun","open_end","compact","melange_yarn"], (0,0), (0,0), (2.4,4.8), 1100),
    "trims":          (20, "pcs", ["button","zipper","elastic","drawcord","label","thread_cone"], (0,0), (0,0), (0.02,0.45), 22000),
    "dyeing_auxiliary":(10, "kg", ["reactive_dye","disperse_dye","softener","enzyme","salt","soda_ash"], (0,0), (0,0), (1.2,6.0), 500),
}
COMPOSITIONS = {
    "knitted_fabric": [("cotton",100),("cotton/polyester",None),("cotton/elastane",None),("polyester",100),("viscose/elastane",None),("cotton/viscose",None)],
    "woven_fabric": [("cotton",100),("cotton/polyester",None),("cotton/elastane",None),("polyester/viscose",None)],
    "yarn": [("cotton",100),("polyester",100),("cotton/polyester",None),("viscose",100)],
    "trims": [("polyester",100),("nylon",100),("metal",100),("cotton",100)],
    "dyeing_auxiliary": [("chemical",100)],
}

def composition(rng, cat):
    kind, fixed = rng.choice(COMPOSITIONS[cat])
    if fixed: return f"100% {kind}", {kind:100}
    a, b = kind.split("/")
    pa = rng.choice([95,90,85,80,70,65,60,50])
    if b == "elastane": pa = rng.choice([95,92,90,88])
    return f"{pa}% {a} / {100-pa}% {b}", {a:pa, b:100-pa}

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "data"))
    args = ap.parse_args()
    rng = random.Random(args.seed)
    os.makedirs(args.out, exist_ok=True)

    warehouses = [
        {"warehouse_id":"WH-01","name":"Central Fabric Store","location":"Gazipur","capacity_units":250000,"source":"synthetic"},
        {"warehouse_id":"WH-02","name":"Knitwear Unit Store","location":"Narayanganj","capacity_units":180000,"source":"synthetic"},
        {"warehouse_id":"WH-03","name":"Woven Unit Store","location":"Ashulia","capacity_units":160000,"source":"synthetic"},
        {"warehouse_id":"WH-04","name":"Trims & Accessories Store","location":"Dhaka EPZ","capacity_units":400000,"source":"synthetic"},
    ]
    suppliers = []
    sup_names = ["Dhaka Textile Mills","Padma Yarn Ltd","Bengal Fabrics Co","Delta Trims BD",
                 "Surma DyeChem","Meghna Knit Composite","Jamuna Weaving Ltd","Karatoa Accessories"]
    for i, n in enumerate(sup_names, 1):
        suppliers.append({"supplier_id":f"SUP-{i:02d}","name":n,"country":"BD",
                          "lead_time_days":rng.randint(7,35),
                          "reliability_score":round(rng.uniform(0.78,0.98),3),"source":"synthetic"})

    materials = []
    sku_n = 0
    for cat, (count, uom, constructions, gsm_r, width_r, cost_r, scale) in CAT_SPEC.items():
        for _ in range(count):
            sku_n += 1
            comp, compd = composition(rng, cat)
            color, family = rng.choice(COLORS)
            construction = rng.choice(constructions)
            gsm = rng.randint(*gsm_r) if gsm_r[1] else ""
            width = rng.randint(*width_r) if width_r[1] else ""
            peak = sorted(rng.sample(range(1,13), rng.choice([2,3,3,4])))
            materials.append({
                "material_id": f"MAT-{sku_n:04d}", "sku": f"SM-{cat[:4].upper()}-{sku_n:04d}",
                "name": f"{construction.replace('_',' ').title()} {color} {comp}",
                "category": cat, "composition": comp,
                "composition_json": json.dumps(compd, sort_keys=True),
                "construction": construction, "gsm": gsm, "width_inches": width,
                "color": color, "color_family": family,
                "quality_grade": rng.choices(["A","B","C"], weights=[0.65,0.27,0.08])[0],
                "uom": uom, "unit_cost": round(rng.uniform(*cost_r),4),
                "min_stock_level": round(scale*rng.uniform(0.15,0.4),1),
                "lead_time_days": rng.randint(7,35),
                "shelf_life_days": rng.choice([365,540,720,900]),
                "seasonal_peak_months": ";".join(map(str,peak)),
                "shrinkage_pct": round(rng.uniform(1,7),2) if "fabric" in cat else "",
                "color_fastness": rng.randint(3,5) if cat!="trims" else "",
                "buyer_restrictions": rng.choice(["","","","No Buyer-B","Approved buyers only","Shade approval required"]),
                "primary_supplier_id": rng.choice(suppliers)["supplier_id"],
                "source": "synthetic", "_scale": scale, "_peak": peak,
            })
    mat_by_id = {m["material_id"]: m for m in materials}
    by_cat = defaultdict(list)
    for m in materials: by_cat[m["category"]].append(m)

    # --- ledger state ---
    balances = {}   # (mat, wh, batch) -> [available, reserved, unit_cost]
    opening = []    # opening balance rows
    movements = []
    batch_counter = defaultdict(int)
    mov_n = 0
    def new_batch(mat_id, when):
        batch_counter[mat_id] += 1
        return f"B{when.strftime('%y%m')}-{batch_counter[mat_id]:03d}"
    def bal(mat, wh, batch, cost):
        return balances.setdefault((mat,wh,batch), [0.0,0.0,cost])
    def move(when, mat, wh, batch, mtype, qty, ref, po="", prod="", notes=""):
        nonlocal mov_n
        b = bal(mat, wh, batch, mat_by_id[mat]["unit_cost"])
        before = b[0]
        b[0] = round(b[0] + qty, 3)
        assert b[0] >= -1e-9, (mat,wh,batch,mtype,qty,before)
        mov_n += 1
        movements.append({"movement_id":f"MOV-{mov_n:06d}","movement_date":when.isoformat(),
            "material_id":mat,"warehouse_id":wh,"batch_number":batch,"movement_type":mtype,
            "quantity_change":round(qty,3),"before_qty":round(before,3),"after_qty":b[0],
            "reference_code":ref,"purchase_order_id":po,"production_order_id":prod,
            "notes":notes,"source":"synthetic"})
    def free_batches(mat, wh):
        return sorted([(k,v) for k,v in balances.items()
                       if k[0]==mat and k[1]==wh and v[0]-v[1] > 1e-9], key=lambda x:x[0][2])
    def total_free(mat, wh=None):
        return sum(v[0]-v[1] for k,v in balances.items() if k[0]==mat and (wh is None or k[1]==wh))
    def total_avail(mat):
        return sum(v[0] for k,v in balances.items() if k[0]==mat)

    # opening balances (before START; movements start at START)
    for m in materials:
        whs = rng.sample(warehouses, rng.choice([1,2,2,3]))
        for w in whs:
            batch = new_batch(m["material_id"], START)
            qty = round(m["_scale"]*rng.uniform(0.4,1.6),1)
            b = bal(m["material_id"], w["warehouse_id"], batch, m["unit_cost"])
            b[0] = qty
            opening.append({"material_id":m["material_id"],"warehouse_id":w["warehouse_id"],
                "batch_number":batch,"balance_date":(START-timedelta(days=1)).isoformat(),
                "opening_qty":qty,"unit_cost":m["unit_cost"],"source":"synthetic"})

    purchase_orders, po_lines = [], []
    production_orders, bom_items = [], []
    po_n = prod_n = bom_n = 0
    scheduled = defaultdict(list)  # date -> list of callables-as-tuples
    # event tuples: ("receipt", po_id) ("issue", prod_id) ("cancel_release", prod_id)

    def create_po(when, mat, wh, qty, reason):
        nonlocal po_n
        po_n += 1
        po_id = f"PO-{po_n:05d}"
        sup = next(s for s in suppliers if s["supplier_id"]==mat["primary_supplier_id"])
        lead = max(3, int(rng.gauss(sup["lead_time_days"], 4)))
        if rng.random() > sup["reliability_score"]: lead += rng.randint(3,12)
        expected = when + timedelta(days=lead)
        cancelled = rng.random() < 0.03
        purchase_orders.append({"purchase_order_id":po_id,"supplier_id":sup["supplier_id"],
            "warehouse_id":wh,"order_date":when.isoformat(),"expected_date":expected.isoformat(),
            "status":"Cancelled" if cancelled else "Ordered","reason":reason,"source":"synthetic",
            "_received_date":""})
        po_lines.append({"purchase_order_line_id":f"{po_id}-L1","purchase_order_id":po_id,
            "material_id":mat["material_id"],"quantity_ordered":round(qty,1),"quantity_received":0.0,
            "unit_price":round(mat["unit_cost"]*rng.uniform(0.95,1.08),4),"source":"synthetic"})
        if not cancelled:
            scheduled[expected].append(("receipt", po_id, 1.0))
        return po_id

    def receive_po(when, po_id):
        po = next(p for p in purchase_orders if p["purchase_order_id"]==po_id)
        line = next(l for l in po_lines if l["purchase_order_id"]==po_id)
        remaining = line["quantity_ordered"] - line["quantity_received"]
        if remaining <= 0: return
        if rng.random() < 0.25 and remaining > 10:  # partial receipt
            qty = round(remaining*rng.uniform(0.4,0.7),1)
            scheduled[when+timedelta(days=rng.randint(4,10))].append(("receipt", po_id, 1.0))
        else:
            qty = remaining
        mat = mat_by_id[line["material_id"]]
        batch = new_batch(mat["material_id"], when)
        move(when, mat["material_id"], po["warehouse_id"], batch, "IN", qty,
             f"GRN-{po_id}", po=po_id, notes="PO receipt")
        line["quantity_received"] = round(line["quantity_received"]+qty,1)
        po["_received_date"] = when.isoformat()
        po["status"] = "Received" if line["quantity_received"] >= line["quantity_ordered"]-1e-9 else "Partially Received"
        # QC scrap on receipt sometimes
        if rng.random() < 0.10:
            scrap = round(qty*rng.uniform(0.01,0.05),1)
            if scrap > 0:
                move(when, mat["material_id"], po["warehouse_id"], batch, "SCRAP", -scrap,
                     f"QC-{po_id}", po=po_id, notes="QC reject on receipt")

    def reserve(prod, bom):
        need = bom["required_qty"] - bom["allocated_qty"]
        for (mat,wh,batch), v in free_batches(bom["material_id"], prod["warehouse_id"]):
            if need <= 0: break
            take = min(need, v[0]-v[1])
            v[1] = round(v[1]+take,3); bom["allocated_qty"] = round(bom["allocated_qty"]+take,3)
            bom["_alloc"].append((wh,batch,take)); need -= take

    def issue(prod, bom, frac):
        qty = round(min(bom["allocated_qty"]-bom["issued_qty"], bom["required_qty"]*frac),3)
        if qty <= 0: return
        left = qty
        for wh,batch,take in list(bom["_alloc"]):
            if left <= 0: break
            b = balances[(bom["material_id"],wh,batch)]
            use = min(left, take, b[1], b[0])
            if use <= 0: continue
            b[1] = round(b[1]-use,3)
            move(prod["_issue_date"], bom["material_id"], wh, batch, "OUT", -use,
                 f"ISS-{prod['production_order_id']}", prod=prod["production_order_id"],
                 notes="BOM issue")
            left -= use
        bom["issued_qty"] = round(bom["issued_qty"]+(qty-left),3)

    def release_reservations(prod):
        for bom in [b for b in bom_items if b["production_order_id"]==prod["production_order_id"]]:
            for wh,batch,take in bom["_alloc"]:
                b = balances[(bom["material_id"],wh,batch)]
                # release only the unissued part proportionally: cap by current reserved
                rel = min(b[1], max(0.0, take - bom["issued_qty"]*take/max(bom["allocated_qty"],1e-9)) if bom["allocated_qty"] else 0)
                b[1] = round(b[1]-rel,3)

    # --- main simulation ---
    for mi, y, mo in daterange_months():
        mstart = month_start(mi)
        # seasonal production orders
        season = 1.0 + 0.45*math.sin((mo-2)/12*2*math.pi)  # peak ~ spring/autumn orders
        n_orders = max(10, int(rng.gauss(24*season, 4)))
        for _ in range(n_orders):
            prod_n += 1
            prod_id = f"PROD-{prod_n:05d}"
            wh = rng.choice(warehouses)["warehouse_id"]
            order_date = mstart + timedelta(days=rng.randint(0,27))
            if order_date > END: order_date = END
            target = rng.choice([2000,3000,5000,8000,12000,18000])
            prod = {"production_order_id":prod_id,"style":rng.choice(STYLES),
                    "buyer":rng.choice(BUYERS),"warehouse_id":wh,
                    "order_date":order_date.isoformat(),
                    "due_date":(order_date+timedelta(days=rng.randint(35,75))).isoformat(),
                    "target_qty_pcs":target,"status":"Planned","source":"synthetic",
                    "_issue_date":order_date+timedelta(days=rng.randint(10,25))}
            production_orders.append(prod)
            # BOM: 1-2 fabrics + yarn/trims/dye
            cats = [rng.choice(["knitted_fabric","knitted_fabric","woven_fabric"])]
            if rng.random()<0.6: cats.append("yarn")
            if rng.random()<0.8: cats.append("trims")
            if rng.random()<0.4: cats.append("dyeing_auxiliary")
            if rng.random()<0.25: cats.append(rng.choice(["knitted_fabric","woven_fabric"]))
            for cat in cats:
                # prefer materials whose seasonal peak includes this month
                pool = by_cat[cat]
                core = pool[:max(4,int(len(pool)*0.45))]  # core range repeats; tail risks dead stock
                seasonal_pool = [m for m in pool if mo in m["_peak"]]
                r = rng.random()
                if r < 0.55: mat = rng.choice(core)
                elif seasonal_pool and r < 0.85: mat = rng.choice(seasonal_pool)
                else: mat = rng.choice(pool)
                per_pc = {"knitted_fabric":0.22,"woven_fabric":1.4,"yarn":0.18,"trims":3.0,"dyeing_auxiliary":0.03}[cat]
                required = round(target*per_pc*rng.uniform(0.9,1.12),1)
                bom_n += 1
                bom = {"bom_item_id":f"BOM-{bom_n:06d}","production_order_id":prod_id,
                       "material_id":mat["material_id"],"required_qty":required,
                       "allocated_qty":0.0,"issued_qty":0.0,"uom":mat["uom"],"source":"synthetic","_alloc":[]}
                bom_items.append(bom)
                reserve(prod, bom)
                shortage = required - bom["allocated_qty"]
                if shortage > required*0.05:
                    create_po(order_date, mat, wh, shortage*rng.uniform(1.0,1.25), "BOM shortage")
            cancelled = rng.random() < 0.08
            if cancelled:
                prod["status"] = "Cancelled"
                scheduled[order_date+timedelta(days=rng.randint(15,30))].append(("cancel", prod_id, 0))
            else:
                prod["status"] = "In Progress"
                scheduled[prod["_issue_date"]].append(("issue", prod_id, 0.34))
                scheduled[prod["_issue_date"]+timedelta(days=rng.randint(7,14))].append(("issue", prod_id, 0.67))
                scheduled[prod["_issue_date"]+timedelta(days=rng.randint(15,28))].append(("issue", prod_id, 1.0))
        # monthly replenishment review
        for m in materials:
            if total_free(m["material_id"]) < m["min_stock_level"] and rng.random() < 0.4:
                wh = rng.choice(warehouses)["warehouse_id"]
                create_po(mstart+timedelta(days=rng.randint(0,10)), m, wh,
                          m["_scale"]*rng.uniform(0.5,1.0), "Reorder point")
        # transfers / returns / adjustments / scrap
        for _ in range(rng.randint(4,9)):
            m = rng.choice(materials)
            src, dst = rng.sample(warehouses,2)
            fb = free_batches(m["material_id"], src["warehouse_id"])
            if not fb: continue
            (mat,wh,batch), v = rng.choice(fb)
            qty = round(min(v[0]-v[1], m["_scale"]*rng.uniform(0.05,0.3)),1)
            if qty <= 0: continue
            when = mstart+timedelta(days=rng.randint(0,27))
            ref = f"TRF-{when.strftime('%y%m')}-{rng.randint(1000,9999)}-{mov_n}"
            move(when, mat, wh, batch, "TRANSFER_OUT", -qty, ref, notes="Inter-warehouse transfer")
            move(when, mat, dst["warehouse_id"], batch, "TRANSFER_IN", qty, ref, notes="Inter-warehouse transfer")
        for _ in range(rng.randint(2,6)):
            m = rng.choice(materials); wh = rng.choice(warehouses)["warehouse_id"]
            when = mstart+timedelta(days=rng.randint(0,27))
            kind = rng.choice(["RETURN","ADJUST","SCRAP"])
            if kind == "RETURN":
                batch = new_batch(m["material_id"], when)
                move(when, m["material_id"], wh, batch, "RETURN",
                     round(m["_scale"]*rng.uniform(0.02,0.12),1), f"RET-{mov_n}", notes="Production return")
            else:
                fb = free_batches(m["material_id"], wh)
                if not fb: continue
                (mat,w2,batch), v = rng.choice(fb)
                qty = round(min(v[0]-v[1], m["_scale"]*rng.uniform(0.01,0.06)),1)
                if qty <= 0: continue
                move(when, mat, w2, batch, kind, -qty if kind=="SCRAP" else rng.choice([-qty,qty]),
                     f"{kind[:3]}-{mov_n}", notes="Cycle count adjustment" if kind=="ADJUST" else "Damaged/obsolete scrap")
        # process scheduled events up to month end
        month_end = add_months(mstart,1)-timedelta(days=1)
        for day in sorted(d for d in scheduled if d <= month_end):
            for kind, ref_id, frac in scheduled.pop(day):
                if day > END and kind != "receipt": continue
                if kind == "receipt":
                    receive_po(min(day,END), ref_id)
                    # after receipt, try to reserve for open BOMs of that material
                    line = next(l for l in po_lines if l["purchase_order_id"]==ref_id)
                    for bom in bom_items:
                        if bom["material_id"]==line["material_id"] and bom["allocated_qty"] < bom["required_qty"]:
                            prod = next(p for p in production_orders if p["production_order_id"]==bom["production_order_id"])
                            if prod["status"] in ("Planned","In Progress"):
                                reserve(prod, bom)
                elif kind == "issue":
                    prod = next(p for p in production_orders if p["production_order_id"]==ref_id)
                    if prod["status"] == "Cancelled": continue
                    prod["_issue_date"] = min(day,END)
                    for bom in [b for b in bom_items if b["production_order_id"]==ref_id]:
                        issue(prod, bom, frac)
                    if frac >= 1.0: prod["status"] = "Completed"
                elif kind == "cancel":
                    prod = next(p for p in production_orders if p["production_order_id"]==ref_id)
                    release_reservations(prod)
    # flush remaining receipts/issues within horizon
    for day in sorted(list(scheduled)):
        if day > END: continue
        for kind, ref_id, frac in scheduled.pop(day):
            if kind == "receipt": receive_po(day, ref_id)
            elif kind == "issue":
                prod = next(p for p in production_orders if p["production_order_id"]==ref_id)
                if prod["status"] != "Cancelled":
                    prod["_issue_date"] = day
                    for bom in [b for b in bom_items if b["production_order_id"]==ref_id]:
                        issue(prod, bom, frac)
                    if frac >= 1.0: prod["status"] = "Completed"
            elif kind == "cancel":
                prod = next(p for p in production_orders if p["production_order_id"]==ref_id)
                release_reservations(prod)
    for p in purchase_orders:
        if p["status"] == "Ordered": p["status"] = "Ordered"  # still in transit at horizon end

    # --- compatibility / QC ---
    compatibility = []
    comp_n = 0
    for cat in ["knitted_fabric","woven_fabric","yarn"]:
        pool = by_cat[cat]
        for _ in range(160 if cat=="knitted_fabric" else 90):
            a, b = rng.sample(pool, 2)
            score = 0.0
            ca, cb = json.loads(a["composition_json"]), json.loads(b["composition_json"])
            keys = set(ca)|set(cb)
            comp_sim = 1 - sum(abs(ca.get(k,0)-cb.get(k,0)) for k in keys)/200
            score += 0.32*comp_sim
            score += 0.24*(1.0 if a["construction"]==b["construction"] else 0.35)
            if a["gsm"] and b["gsm"]:
                score += 0.20*max(0,1-abs(a["gsm"]-b["gsm"])/150)
            else: score += 0.20*0.7
            if a["width_inches"] and b["width_inches"]:
                score += 0.12*max(0,1-abs(a["width_inches"]-b["width_inches"])/30)
            else: score += 0.12*0.7
            score += 0.12*(1.0 if a["color_family"]==b["color_family"] else 0.3)
            comp_n += 1
            r = rng.random()
            if score >= 0.78 and r < 0.8: status, reason = "Approved", "Meets GSM/composition/shade tolerance"
            elif score < 0.55 and r < 0.8: status, reason = "Rejected", "Composition/GSM drift beyond tolerance"
            elif r < 0.45: status, reason = "Pending QC", "Awaiting lab test"
            else: status, reason = ("Approved","Meets tolerance") if score>=0.65 else ("Rejected","Shade/fastness risk")
            compatibility.append({"compatibility_id":f"CMP-{comp_n:05d}","source_material_id":a["material_id"],
                "candidate_material_id":b["material_id"],"similarity_score":round(score,4),
                "qc_status":status,"reviewer":rng.choice(["QC Lab","Production Head","Merchandiser"]) if status!="Pending QC" else "",
                "reason":reason,"review_date":(START+timedelta(days=rng.randint(30,700))).isoformat(),
                "source":"synthetic"})

    # --- recovery recommendations/actions (end-of-horizon review) ---
    # consumption in last 180 days per material
    recent_out = defaultdict(float)
    for mv in movements:
        if mv["movement_type"]=="OUT" and mv["movement_date"] >= (END-timedelta(days=180)).isoformat():
            recent_out[mv["material_id"]] += -mv["quantity_change"]
    recommendations, actions = [], []
    rec_n = act_n = 0
    strategies = ["Internal Reuse","Inter-Warehouse Transfer","Resale / Liquidation","Recycling"]
    for m in materials:
        avail, free = total_avail(m["material_id"]), total_free(m["material_id"])
        excess = free - m["min_stock_level"]
        if excess <= 0 or free <= 0: continue
        if recent_out[m["material_id"]] > excess and rng.random() < 0.8: continue
        if rng.random() < 0.35: continue
        rec_n += 1
        strategy = rng.choice(strategies)
        qty = round(min(excess, free)*rng.uniform(0.5,1.0),1)
        gross_rate = {"Internal Reuse":0.92,"Inter-Warehouse Transfer":0.85,
                      "Resale / Liquidation":rng.uniform(0.35,0.6),"Recycling":rng.uniform(0.08,0.2)}[strategy]
        gross = qty*m["unit_cost"]*gross_rate
        costs = gross*rng.uniform(0.03,0.15)
        est_net = round(gross-costs,2)
        status = rng.choices(["Approved","Pending Approval","Rejected","Executed"], weights=[0.3,0.3,0.15,0.25])[0]
        rec_id = f"REC-{rec_n:05d}"
        recommendations.append({"recommendation_id":rec_id,"material_id":m["material_id"],
            "strategy":strategy,"recoverable_qty":qty,"uom":m["uom"],
            "estimated_gross_value":round(gross,2),"estimated_costs":round(costs,2),
            "estimated_net_value":est_net,
            "value_type":"avoided_procurement_cost" if strategy in ("Internal Reuse","Inter-Warehouse Transfer") else "recovery_revenue",
            "assumptions":f"rate={gross_rate:.2f} of unit cost; costs 3-15% of gross (synthetic assumption)",
            "approval_status":status,"created_date":(END-timedelta(days=rng.randint(5,120))).isoformat(),
            "source":"synthetic"})
        if status == "Executed":
            # deduct exactly once from free batches
            left, wh_used = qty, None
            for (mat,wh,batch), v in sorted(balances.items()):
                if mat!=m["material_id"] or left<=0: continue
                use = min(left, v[0]-v[1])
                if use <= 0: continue
                move(END-timedelta(days=rng.randint(1,60)), mat, wh, batch, "OUT", -round(use,3),
                     f"RCV-{rec_id}", notes=f"Recovery execution: {strategy}")
                left -= use; wh_used = wh
            executed_qty = round(qty-left,1)
            act_n += 1
            actions.append({"action_id":f"ACT-{act_n:05d}","recommendation_id":rec_id,
                "material_id":m["material_id"],"strategy":strategy,"executed_qty":executed_qty,
                "realized_net_value":round(est_net*rng.uniform(0.75,1.05)*(executed_qty/qty if qty else 0),2),
                "execution_date":(END-timedelta(days=rng.randint(1,60))).isoformat(),
                "warehouse_id":wh_used or "","source":"synthetic"})

    # --- final balances ---
    balance_rows = []
    for (mat,wh,batch), (avail,reserved,cost) in sorted(balances.items()):
        if avail <= 1e-9 and reserved <= 1e-9: continue
        balance_rows.append({"material_id":mat,"warehouse_id":wh,"batch_number":batch,
            "available_qty":round(avail,3),"reserved_qty":round(min(reserved,avail),3),
            "free_qty":round(avail-min(reserved,avail),3),"unit_cost":cost,
            "uom":mat_by_id[mat]["uom"],"source":"synthetic"})

    # --- snapshots from opening + movements ---
    snap = []
    opening_map = defaultdict(float)
    for o in opening: opening_map[(o["material_id"],o["warehouse_id"])] += o["opening_qty"]
    mov_by = defaultdict(list)
    for mv in movements: mov_by[(mv["material_id"],mv["warehouse_id"])].append(mv)
    for m in materials:
        for w in warehouses:
            key = (m["material_id"], w["warehouse_id"])
            running = opening_map.get(key,0.0)
            mvs = sorted(mov_by.get(key,[]), key=lambda x:x["movement_date"])
            idx = 0
            for mi in range(MONTHS):
                ms, me = month_start(mi), add_months(month_start(mi),1)
                received = consumed = 0.0
                while idx < len(mvs) and mvs[idx]["movement_date"] < me.isoformat():
                    mv = mvs[idx]; idx += 1
                    if mv["movement_date"] >= ms.isoformat():
                        if mv["quantity_change"] > 0: received += mv["quantity_change"]
                        if mv["movement_type"]=="OUT": consumed += -mv["quantity_change"]
                    running += mv["quantity_change"]
                snap.append({"material_id":key[0],"warehouse_id":key[1],
                    "period_month":ms.strftime("%Y-%m"),"received_qty":round(received,3),
                    "consumed_qty":round(consumed,3),"closing_qty":round(running,3),
                    "closing_value":round(running*m["unit_cost"],2),"uom":m["uom"],"source":"synthetic"})

    # --- dead-stock labels ---
    out_by_mat = defaultdict(list)   # (date, qty)
    for mv in movements:
        if mv["movement_type"]=="OUT":
            out_by_mat[mv["material_id"]].append((mv["movement_date"], -mv["quantity_change"]))
    bom_by_mat = defaultdict(list)   # (order_date, due_date, required)
    prod_by_id = {p["production_order_id"]:p for p in production_orders}
    for b in bom_items:
        p = prod_by_id[b["production_order_id"]]
        if p["status"] != "Cancelled":
            bom_by_mat[b["material_id"]].append((p["order_date"], p["due_date"], b["required_qty"]))
    closing_by = {(s["material_id"],s["period_month"]):0.0 for s in snap}
    for s in snap: closing_by[(s["material_id"],s["period_month"])] += s["closing_qty"]
    labels = []
    for m in materials:
        for mi in range(MONTHS):
            ms = month_start(mi); me = add_months(ms,1)
            row = {"material_id":m["material_id"],"period_month":ms.strftime("%Y-%m"),
                   "closing_qty":round(closing_by[(m["material_id"],ms.strftime("%Y-%m"))],3),
                   "uom":m["uom"],"source":"synthetic"}
            for horizon in (90,180):
                end_h = me + timedelta(days=horizon)
                if end_h > END + timedelta(days=1):
                    row[f"dead_{horizon}d"] = ""; row[f"future_consumption_{horizon}d"] = ""
                    row[f"future_bom_demand_{horizon}d"] = ""
                else:
                    cons = sum(q for d,q in out_by_mat[m["material_id"]] if me.isoformat() <= d < end_h.isoformat())
                    bomd = sum(q for od,dd,q in bom_by_mat[m["material_id"]] if me.isoformat() <= od < end_h.isoformat())
                    row[f"future_consumption_{horizon}d"] = round(cons,3)
                    row[f"future_bom_demand_{horizon}d"] = round(bomd,3)
                    row[f"dead_{horizon}d"] = 1 if cons <= 1e-9 and bomd <= 1e-9 and row["closing_qty"] > 0 else 0
            labels.append(row)

    # strip private keys
    for m in materials: m.pop("_scale"); m.pop("_peak")
    for p in purchase_orders:
        p["received_date"] = p.pop("_received_date")
    for p in production_orders: p.pop("_issue_date")
    for b in bom_items: b.pop("_alloc")
    movements.sort(key=lambda x:(x["movement_date"], x["movement_id"]))

    tables = {"materials":materials,"warehouses":warehouses,"suppliers":suppliers,
              "opening_balances":opening,"inventory_balances":balance_rows,
              "stock_movements":movements,"purchase_orders":purchase_orders,
              "purchase_order_lines":po_lines,"production_orders":production_orders,
              "bom_items":bom_items,"inventory_snapshots":snap,
              "material_compatibility":compatibility,
              "recovery_recommendations":recommendations,"recovery_actions":actions,
              "labels_dead_stock":labels}
    manifest = {"seed":args.seed,"generated":"deterministic synthetic v2","source":"synthetic",
                "date_range":[START.isoformat(),END.isoformat()],"tables":{}}
    for name, rows in tables.items():
        path = os.path.join(args.out, name+".csv")
        fields = list(rows[0].keys()) if rows else []
        with open(path,"w",newline="",encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=fields); w.writeheader(); w.writerows(rows)
        h = hashlib.sha256(open(path,"rb").read()).hexdigest()
        manifest["tables"][name] = {"rows":len(rows),"sha256":h}
    with open(os.path.join(args.out,"manifest.json"),"w",encoding="utf-8") as f:
        json.dump(manifest,f,indent=2)
    print(json.dumps({k:v["rows"] for k,v in manifest["tables"].items()},indent=2))

if __name__ == "__main__":
    main()
