# StockMind AI — on Lovable Cloud

AI-powered inventory intelligence and dead-stock recovery for knitwear & textile manufacturing.
Migrated from the original React + Express + Neon PostgreSQL archive to **TanStack Start + Lovable Cloud**.

## What moved where

| Original | Now |
| --- | --- |
| `src/pages/*` (11 screens) | `src/stockmind/pages/*`, routed at `/dashboard`, `/inventory`, `/movements`, `/risk`, `/forecasting`, `/matching`, `/recovery`, `/financial`, `/copilot`, `/reports`, `/settings` |
| `src/engine/*` (pure TS engines) | `src/stockmind/engine/*` (unchanged logic, tests in `src/test/engines.test.ts`) |
| `server.ts` Express `/api/*` | `src/routes/api/$.ts` → `src/lib/stockmind/api.server.ts` (same paths & response shapes) |
| `server/services.ts` | `src/lib/stockmind/services.server.ts` + `db.server.ts` |
| `server/copilot.ts` (Gemini) | `src/lib/stockmind/copilot.server.ts` (still Gemini via `GEMINI_API_KEY`) |
| `server/db/migrations/001_initial_schema.sql` | Lovable Cloud migration `0000_stockmind_schema_and_seed` (21 tables + synthetic seed) |
| `users` + bcrypt + JWT | Lovable Cloud email/password auth + `team_members` (original integer ids kept) + `user_roles` |
| `requireRoles(...)` | `sm_*` Postgres functions: role check + write in one transaction |

## Sign-in model

- Only emails on the **team list** can get in. Admins add people in **Settings → Add to Team List**.
- First visit: **Activate Account** → verify email → choose a password. The account is linked to its team-list entry by verified email; roles come from `user_roles`.
- First Admin: `abdullah.masum.cse@gmail.com`.
- Old passwords and JWT sessions do not carry over.

## Configuration (Project Settings → Secrets)

- `GEMINI_API_KEY` — required for the AI Inventory Copilot.
- `GEMINI_MODEL` — optional, defaults to `gemini-2.5-flash`.
- `REFERENCE_DATE_ISO` — optional fixed "today" for reproducible demos.

## Checks

- Engine tests: `bunx vitest run src/test/engines.test.ts` (6 tests).
- Type check: `npx tsgo -b --noEmit`.

## Still to import

Real records and users from the old Neon database: per-table CSV/JSON exports (materials, snapshots, movements, orders, recovery history, users with id/email/name/role/department). The workspace currently holds the original **synthetic** dataset (26 SKUs, 4 warehouses, 14 months of history).

## Deploy on Render (self-hosted Node)

This copy is adapted for Render: the Nitro preset is pinned to `node-server`
in `vite.config.ts`, so the build emits a plain Node server.

- Build command: `bun install --frozen-lockfile && bun run build`
  (Render build image must provide Bun, or install it in the build command:
  `curl -fsSL https://bun.sh/install | bash && export PATH="$HOME/.bun/bin:$PATH" && bun install --frozen-lockfile && bun run build`)
- Start command: `node .output/server/index.mjs`
  The server listens on `PORT` (Render sets it automatically; default 3000).
- Health check path: `/`

Environment variables to set on Render (names only — never commit values):

| Variable | Required | Notes |
| --- | --- | --- |
| `SUPABASE_URL` | yes | External Supabase project URL |
| `SUPABASE_PUBLISHABLE_KEY` | yes | Publishable/anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | Server-only; used by admin/import paths |
| `VITE_SUPABASE_URL` | yes (build time) | Same value as `SUPABASE_URL`; baked into client bundle |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | yes (build time) | Same publishable key |
| `GEMINI_API_KEY` | for Copilot | Without it the Copilot returns an honest 503 |
| `GEMINI_MODEL` | optional | Defaults to `gemini-2.5-flash` |
| `REFERENCE_DATE_ISO` | optional | Fixed "today" for the synthetic v2 demo (e.g. 2025-12-31) |
| `LOVABLE_CRON_SECRET` | if cron used | Reserved for cron guarding; set your own random value |
| `ML_SERVICE_URL` | optional | Separate ML service URL; app falls back to precomputed predictions |
| `ML_SERVICE_TIMEOUT_MS` | optional | Live ML call timeout, default 3000 ms |
| `ML_SERVICE_TOKEN` | optional | App sends it if set; ML service must validate it before treating it as protection |
| `PORT` | set by Render | Do not hardcode |

Database: create an external Supabase project and replay
`drizzle/migrations/0000`–`0008` in order (SQL editor or psql). Migrations
alone do NOT load synthetic v2. Then insert the first Admin row into
`public.team_members` (invited_role='Admin') BEFORE creating/confirming the
Supabase Auth user with the same email (the confirmation trigger links them
by email), and load synthetic v2 with `scripts/load-synthetic-v2.py`
(stages `data/synthetic-v2-staging.json.gz`, applies `sm_apply_synthetic_v2`
steps 1-5 as Admin, verifies counts). See CHECKLIST-FOR-ABDULLAH.md.
`.env` is gitignored and must never be committed.

## Full workable package (2026-12-17)

Includes: app (TanStack Start), `ml-service/` (FastAPI, trained models in
`ml-service/models/`, model card with honest synthetic-only metrics),
`dataset/` (synthetic v2 generator, benchmark, CSVs), migrations 0000-0008.

ML: forecast HistGradientBoosting (walk-forward WAPE 65.4% on synthetic v2),
dead-stock 90d HistGradientBoosting (F1 0.615, AUC 0.807, synthetic only).
App shows ML dead-stock probability next to rule risk score; without
`ML_SERVICE_URL` it uses precomputed predictions from the same models.
Synthetic v2 loaded: 150 SKUs, 724 batch balances, 6,593 movements,
inventory value USD 2,278,613.34. App treats 31 Dec 2025 as "today"
(`REFERENCE_DATE_ISO=2025-12-31`) while sample data is loaded.
Git sync: Lovable project syncs to private repo abdullah-621/project-revival.

### Setup order
1. Create external Supabase project.
2. Replay `drizzle/migrations/0000`..`0008` in order (SQL editor/psql).
3. Insert Admin row into `public.team_members` first, then create/confirm
   the Supabase Auth user with the same email; test sign-in.
4. Load synthetic v2: `python3 scripts/load-synthetic-v2.py` (env vars in
   CHECKLIST-FOR-ABDULLAH.md); verify counts + value above.
5. Deploy ML service (optional): Render web service from `ml-service/`
   (see render.yaml), set app env `ML_SERVICE_URL` to its URL.
6. Deploy app on the EXISTING Render service (never delete/recreate it, so
   https://stockmind-ai-ynrn.onrender.com/ stays unchanged). Env vars (names
   only): SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SERVICE_ROLE_KEY,
   VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, GEMINI_API_KEY,
   ML_SERVICE_URL (optional), REFERENCE_DATE_ISO=2025-12-31.
7. Smoke test: login, dashboard value, inventory batches, one movement,
   forecast, Copilot.
8. Scheduled jobs: see `scripts/cron-jobs.sql` (pg_cron, manual enable).
   Cleanup leftovers: `scripts/cleanup.sql`.
9. Retrain ML on real factory data before any financial reliance:
   `python ml-service/train_models.py` with STOCKMIND_DATA pointing at real CSVs.

## Copilot fix and operations readiness (2026-12-19)

- Copilot questions now appear immediately with a typing indicator; answers
  render safe Markdown (headings, bold, bullets, tables) without raw HTML.
- Copilot context is question-scoped: exact portfolio counts first, top
  records only, aggregated open BOM demand, and methodology docs only when
  the user asks how/why something is calculated or governed.
- A false-zero guard blocks answers claiming 0 active/at-risk materials when
  the database counts are above zero; it retries once, then uses a
  deterministic grounded fallback.
- Factory material import now has preview/validation/template download and
  server-side row limits.
- Items 10–16 status, account steps and real-data blockers are documented in
  `docs/OPERATIONS-10-16.md`. ML deploy, pg_cron enablement and retraining
  are prepared, not claimed as deployed/done.

