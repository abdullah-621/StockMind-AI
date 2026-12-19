# Roadmap

- [x] Migrate StockMind AI into Lovable Cloud (schema, sample data, sign-in, 11 screens, API)
- [x] Give abdullah.masum.cse@gmail.com Admin; team-list-only sign-up
- [x] Phase 2: risk engine + saved runs, walk-forward forecast, reorder planner + purchase orders, material matching + QC
- [x] Phase 3: recovery (true excess, assumptions, no double-counting), finance, Copilot grounding, reports + methodology, settings, alerts
- [x] Acceptance tests (26 passing, including database rules)
- [ ] Gemini API key for the Copilot's AI answers (waits on the user adding the key)
- [ ] "Prompt 1" stock movement/balance rules were never received; current rules are my own (waits on the user)
- [x] Shrinkage and colour fastness editable in the material detail panel
- [x] Settings: restore sample data / clear all data (Admin only)
- [x] Browser walk-through: PO approve and receive, QC, recovery queue to execution, phone layout
- [ ] Real data and user export from the old Neon database (waits on user)
- [x] User's own account activated

## Update 2026-12-17
Synthetic v2 loaded (150 SKUs, 6,593 movements, value $2,278,613.34);
batch balances + transfer fix live; Git sync to abdullah-621/project-revival;
ML models trained on synthetic v2 (forecast WAPE 65.4%, dead-stock F1 0.615)
with FastAPI service + precomputed fallback in app; Render node-server
adaptation done. Remaining: external Supabase, deploy to same Render
service, Gemini key, cleanup leftovers, retrain on real factory data.
