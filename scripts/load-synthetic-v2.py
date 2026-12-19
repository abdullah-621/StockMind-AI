#!/usr/bin/env python3
"""Load synthetic dataset v2 into an external Supabase project.

Why this exists: replaying drizzle/migrations/0000-0008 only creates the
schema, the old 26-SKU seed and the sm_apply_synthetic_v2 function. The v2
rows live in data/synthetic-v2-staging.json.gz and must be staged into
public.import_staging (service-role only), then applied in 5 steps by an
authenticated Admin (sm_apply_synthetic_v2 checks the caller's role).

Usage (values stay in your terminal, never commit or paste them in chat):
  SUPABASE_URL=https://<project>.supabase.co \
  SUPABASE_SERVICE_ROLE_KEY=<service role key> \
  ADMIN_EMAIL=<your admin email> \
  python3 scripts/load-synthetic-v2.py            # prompts for password
  python3 scripts/load-synthetic-v2.py --dry-run  # local check only

Prerequisites, in this order:
  1. Migrations 0000-0008 replayed in the Supabase SQL editor.
  2. Admin row inserted into public.team_members (invited_role='Admin')
     with the same email, BEFORE the auth user is created/confirmed,
     so the on_auth_user_confirmed trigger links them.
  3. Auth user created in Supabase Auth with that email and confirmed.

Stdlib only. Safe to re-run: staging is replaced and each apply step is
idempotent by design (see migration 0008 header).
"""
import getpass
import gzip
import json
import os
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STAGING = ROOT / "data" / "synthetic-v2-staging.json.gz"
EXPECTED = {
    "warehouses": 4, "suppliers": 8, "materials": 150,
    "inventory_balances": 724, "stock_movements": 6593,
    "inventory_snapshots": 14400, "purchase_orders": 1493,
    "bom_items": 1735, "recovery_recommendations": 65,
}


def load_staging():
    with gzip.open(STAGING, "rt", encoding="utf-8") as fh:
        data = json.load(fh)
    for entity, count in EXPECTED.items():
        got = len(data.get(entity, []))
        if got != count:
            raise SystemExit(f"Staging check failed: {entity} has {got} rows, expected {count}.")
    return data


def call(method, url, key, token=None, body=None, extra_headers=None):
    headers = {"apikey": key, "Content-Type": "application/json"}
    headers["Authorization"] = f"Bearer {token or key}"
    if extra_headers:
        headers.update(extra_headers)
    req = urllib.request.Request(
        url, method=method, headers=headers,
        data=json.dumps(body).encode() if body is not None else None,
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            text = resp.read().decode()
            parsed = json.loads(text) if text else None
            if extra_headers and "count=exact" in extra_headers.get("Prefer", ""):
                return resp.headers.get("Content-Range", "")
            return parsed
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode(errors="replace")[:500]
        raise SystemExit(f"{method} {url.split('?')[0]} failed ({exc.code}): {detail}")


def main():
    data = load_staging()
    print("Staging file OK:", {k: len(v) for k, v in data.items()})
    if "--dry-run" in sys.argv:
        print("Dry run only — nothing sent.")
        return

    base = os.environ.get("SUPABASE_URL", "").rstrip("/")
    service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    email = os.environ.get("ADMIN_EMAIL", "")
    if not (base and service_key and email):
        raise SystemExit("Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and ADMIN_EMAIL first.")
    password = os.environ.get("ADMIN_PASSWORD") or getpass.getpass(f"Password for {email}: ")

    # 1) Stage rows (service role; import_staging is revoked from everyone else).
    call("DELETE", f"{base}/rest/v1/import_staging?dataset=eq.synthetic-v2", service_key)
    for entity, rows in data.items():
        # One row per entity; rows is the full jsonb array the SQL reads.
        call("POST", f"{base}/rest/v1/import_staging", service_key,
             body={"dataset": "synthetic-v2", "entity": entity, "rows": rows})
        print(f"staged {entity}: {len(rows)}")

    # 2) Sign in as Admin and apply steps 1-5 (role is checked server-side).
    auth = call("POST", f"{base}/auth/v1/token?grant_type=password", service_key,
                body={"email": email, "password": password})
    token = auth["access_token"]
    for step in range(1, 6):
        result = call("POST", f"{base}/rest/v1/rpc/sm_apply_synthetic_v2",
                      service_key, token=token, body={"p_step": step})
        print(f"apply step {step}: {result}")

    # 3) Verify headline counts.
    for table, expected in [("materials", 150), ("inventory_balances", 724),
                            ("stock_movements", 6593)]:
        content_range = call("GET", f"{base}/rest/v1/{table}?select=id", service_key,
                             extra_headers={"Prefer": "count=exact", "Range": "0-0"})
        total = content_range.rsplit("/", 1)[-1] if content_range else "?"
        status = "OK" if total == str(expected) else "MISMATCH"
        print(f"{table}: {total} rows (expected {expected}) {status}")
    print("Done. Log in and check the dashboard shows $2,278,613.34 "
          "(REFERENCE_DATE_ISO=2025-12-31).")


if __name__ == "__main__":
    main()
