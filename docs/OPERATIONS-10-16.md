# StockMind operations readiness: items 10–16

This note separates code that is ready in this package from account steps
Abdullah must do and work that needs real factory data. Nothing here changes
the live link: the app must stay on the existing Render service so
https://stockmind-ai-ynrn.onrender.com/ remains the same.

## 10. ML service deploy

**Done in code/config**

- `ml-service/` contains the FastAPI service, trained synthetic-v2 models,
  model card, Dockerfile, requirements and tests.
- `render.yaml` documents the optional `stockmind-ml` service settings and
  warns not to recreate the existing app service from a Blueprint.
- When `ML_SERVICE_URL` is set, healthy and version-matched, analytics call
  the ML service live (`POST /predict/batch`, falling back to per-material
  `/predict/forecast` + `/predict/dead-stock` on older ML deploys) with
  features built from monthly consumption, closing qty and open BOM demand.
  Results are labelled `live ML` in the dashboard; any failure falls back
  per material to precomputed synthetic-v2 predictions, labelled
  `precomputed`. Live results are cached in-memory for 5 minutes.
- Admin-only `GET /api/settings/ml-status` reports whether the ML service is
  configured, healthy, and serving the expected model version.
- `ML_SERVICE_TIMEOUT_MS` bounds live ML calls. `ML_SERVICE_URL` must be
  HTTPS outside localhost.

**Needs Abdullah account step**

1. Create a separate Render web service manually from `ml-service/`
   (root directory `ml-service`, build `pip install -r requirements.txt`,
   start `uvicorn app:app --host 0.0.0.0 --port $PORT`, health `/health`).
2. Wait for `/health` to return `status: ok` and the expected model version.
3. On the existing StockMind app service only, set `ML_SERVICE_URL` to the
   ML service URL. Do not delete/recreate the app service.
4. Sign in as Admin and check `/api/settings/ml-status` through the app/API
   tooling available to you; confirm `healthy: true` and
   `versionMatches: true`.

**Not done / caution**

- Redeploy the ML service from this package to get `/predict/batch`;
  without it the app still works via per-material calls.
- The current ML service does not validate a shared token. The app can send
  `ML_SERVICE_TOKEN`, but do not treat that as protection until the ML
  service validates it. Before real factory data is used with a public ML
  endpoint, add token validation or keep the service private.

## 11. Cron enablement

**Done in code/config**

- Alert sync already runs in the app as the signed-in caller through
  `sm_sync_alerts`, preserving RLS/role checks.
- `scripts/cron-jobs.sql` is an idempotent, manual Supabase pg_cron script
  for deleting only read notifications older than 90 days.
- No public Render Cron HTTP endpoint was added, because bypassing RLS with
  a service-role client would weaken the security model.

**Needs Abdullah account step**

1. In Supabase, confirm pg_cron is available for the project.
2. Run `scripts/cron-jobs.sql` manually in the SQL editor.
3. Verify `cron.job` contains `stockmind-notification-cleanup` and is active.

**Not done**

- Cron is not enabled until Abdullah runs the script in Supabase.

## 12. Real factory CSV/Excel import

**Done in code**

- Inventory page accepts `.csv`, `.xlsx`, `.xls` up to 5 MB.
- Import now shows a preview before writing: valid row count, row errors,
  duplicate SKUs inside the file, and the first 10 valid rows.
- Header aliases are normalized (for example `Material Name`, `Available Qty`,
  `Unit Price (USD)`, `Width (in)`).
- A downloadable CSV template is available from the Inventory toolbar.
- Client and server both limit imports to 1,000 rows; the server validates
  required SKU/name and non-negative numeric fields before calling
  `sm_import_materials`.
- The database function still enforces Inventory/Warehouse Manager role,
  skips existing SKUs, creates factory batch balances, and writes an audit log.

**Needs Abdullah / factory data**

- Prepare real material master data with SKU, name, warehouse code, quantity,
  unit price, batch/lot and specs.
- Import a small test file first, check Inventory totals and batch balances,
  then import the rest in batches.
- Movements, BOMs, purchase orders and historical snapshots are not imported
  by the material import button; they need separate factory exports/import
  design before ML retraining or full historical analytics.

## 13. Retrain pipeline

**Done in code/config**

- Synthetic-v2 training code, model card and precomputed predictions remain
  clearly labelled synthetic-only.
- `scripts/validate-real-factory-data.py` checks real CSV folders for the
  files/columns/months/labels needed before retraining and reports whether
  the folder is directly compatible with the current training script.

**Needs real data + code update**

- Real factory history is required: materials, monthly snapshots, BOM items,
  production orders and dead-stock labels with enough months and both
  positive/negative labels.
- The current `ml-service/train_models.py` is synthetic-v2-shaped: 24 months,
  split at 2024-12, precomputed forecast for 2026-01, model version
  `stockmind-ml-v1.0`. For real data, update date windows, model version,
  model card data source and precomputed prediction generation first.
- Train offline, review walk-forward forecast metrics and chronological
  dead-stock metrics, then deploy the ML service manually. Never present
  synthetic WAPE/F1/AUC as factory performance.

## 14. Reference-date handling

**Done in code**

- `REFERENCE_DATE_ISO` is validated as a real `YYYY-MM-DD` date; invalid
  values are ignored with a server log instead of silently breaking ages.
- Without a fixed date, the app uses the synthetic dataset end date while
  synthetic materials are present, otherwise the real current date.
- Settings dataset summary exposes the active reference date and synthetic /
  factory counts.

**Needs Abdullah account step**

- While synthetic v2 is loaded, keep `REFERENCE_DATE_ISO=2025-12-31` on the
  existing Render app service.
- Before relying on real factory data, remove `REFERENCE_DATE_ISO` (preferred)
  or set it to the real current date during a controlled cutover, then check
  dashboard ages, reorder coverage and forecast months.

## 15. Security hardening

**Done in code**

- Copilot answers render through a safe Markdown renderer with no raw HTML.
- API JSON responses include `nosniff`, `no-referrer` and frame-deny headers.
- API request bodies over 2 MB are rejected; imports are capped at 1,000 rows.
- New account activation and password reset require at least 12 characters;
  existing sign-in passwords are not blocked by the new length rule.
- Activation errors no longer confirm whether an email is already registered.
- `.env.example` contains names only; `.gitignore` covers `.env.*` except the
  example, plus common key files.
- Auth remains team-list gated: Supabase sign-up alone does not grant app
  access unless the verified email is on `team_members`; API calls run as the
  signed-in caller with RLS and `sm_*` role checks.

**Needs Abdullah account step**

- Reset the Supabase Admin password that was pasted in chat; never share the
  new password or service-role key in chat/Git.
- In Supabase Auth settings, keep email confirmation on, set the production
  site URL/redirect URLs to the existing live link, and review password policy,
  rate limits and leaked-password protection if available on the plan.
- In Render, keep secret values only in environment settings. Browser
  `VITE_` variables must contain only the Supabase URL and publishable/anon key.
- Before real factory data: remove/rotate demo accounts, confirm Admin list,
  review team roles, test a non-team account is blocked, and decide whether
  the ML service needs token validation/private networking.

**Intentionally not changed yet**

- Open/demo posture remains until the end of the project, per Abdullah's
  direction. It must be tightened before real factory data is loaded.

## 16. Final cutover checklist

1. Deploy code to the existing Render app service from a branch; keep the
   same live link.
2. Smoke test login, dashboard value, inventory batches, Copilot question,
   import preview with a tiny test file, forecast and recovery pages.
3. Only after smoke test passes, restore/merge `main` safely without force push.
4. Deploy ML service separately if desired; set `ML_SERVICE_URL`; verify
   Admin ML status.
5. Enable pg_cron housekeeping manually if desired; verify `cron.job`.
6. Import real factory materials in small batches; reconcile totals.
7. Remove synthetic reference date before real-data reliance.
8. Validate real history, update retrain script, retrain offline, review
   metrics/model card, then deploy ML.
9. Complete security account steps before real factory data is trusted.
