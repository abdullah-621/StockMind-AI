<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `get_connector_setup_url` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## StockMind migration structure
- Keep the original `/api/*` contract in `src/lib/stockmind/api.server.ts`; `src/routes/api/$.ts` is only a dispatcher. Each request verifies the caller itself and runs queries as that caller (RLS).
- All writes go through `sm_*` Postgres functions, which enforce roles and run atomically. Never write to app tables with an admin client from the browser or a route.
- Roles live in `user_roles` (checked by `has_role`); `team_members.invited_role` is only the pending role before a person activates. Link accounts by verified email in the `sm_handle_auth_user` trigger.
- The original screens live in `src/stockmind/`; `src/routes/_authenticated/_workspace/*` are thin wrappers with per-page `head()`.
- Engines in `src/stockmind/engine/` are pure functions (no I/O); `services.server.ts` loads inputs and calls them, so every rule is unit-testable.
- Inventory value comes only from `engine/valuation.ts` and report rows only from `stockmind/lib/reports.ts`, so dashboard, finance and exports cannot drift apart.
- Recovery figures are recomputed on the server from stock and `recovery_assumptions` when queued; never trust values sent by the browser.
- Alerts are derived from live risk/reorder results and synced by `sm_sync_alerts`; do not insert fixed notification rows.
- `src/test/database-rules.test.ts` runs the real migrations in PGlite with a stub `auth` schema; add a case there for every new `sm_*` rule.
- Keep the Gemini Copilot (`GEMINI_API_KEY`) as the source provider unless the user asks to switch to the built-in Lovable AI gateway.
- Dataset reset goes only through `sm_reset_dataset` (Admin), which restores from `dataset_baselines` with fixed statements only (no dynamic SQL); add any new domain table to its delete, restore and sequence steps, and to the baseline if it holds sample rows, so a restore leaves no orphans.
