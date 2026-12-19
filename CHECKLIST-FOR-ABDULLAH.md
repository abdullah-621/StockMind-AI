# Checklist for Abdullah (account-level steps only)

Everything else is done in this ZIP. You only do these, **in this order**
(the Admin order matters — see step 3):

1. [ ] Supabase: create a free project (supabase.com). Note Project URL,
       publishable/anon key, service-role key (keep secret, do not paste in chat).
2. [ ] Supabase SQL editor: run migrations drizzle/migrations/0000..0008 in order.
       This creates schema + old 26-SKU seed + import functions. It does NOT
       load synthetic v2 by itself — that is step 4.
3. [ ] First Admin, in exactly this order:
       a. SQL editor (replace name/email with yours):
          insert into public.team_members (full_name, email, invited_role)
          values ('Abdullah Al Masum', 'YOUR_EMAIL', 'Admin');
       b. THEN Supabase Auth: create user with the SAME email, confirmed.
          (The trigger links team row + auth user by email on confirmation;
          creating the auth user first leaves you locked out of Admin.)
4. [ ] Load synthetic v2 (150 SKUs) from your computer, in the unzipped folder:
          SUPABASE_URL=https://<project>.supabase.co \
          SUPABASE_SERVICE_ROLE_KEY=<service role key> \
          ADMIN_EMAIL=YOUR_EMAIL \
          python3 scripts/load-synthetic-v2.py
       It prompts for your Admin password (never stored), stages the data,
       applies steps 1-5, and prints counts. Expect materials 150,
       inventory_balances 724, stock_movements 6593 — all "OK".
       Safe to re-run if it stops midway.
5. [ ] GitHub: push this code to a NEW BRANCH of abdullah-621/StockMind-AI
       (not main yet). Muse can prepare the exact commands.
6. [ ] Render: open the EXISTING StockMind service (do NOT delete/recreate —
       link must stay https://stockmind-ai-ynrn.onrender.com/), point it at
       the branch, set env vars listed in README (values only in Render UI),
       including REFERENCE_DATE_ISO=2025-12-31.
7. [ ] Optional ML service: create second Render web service from ml-service/,
       copy its URL into app env ML_SERVICE_URL. Without it, precomputed ML
       predictions still show.
8. [ ] Gemini: create API key (Google AI Studio), paste into Render env
       GEMINI_API_KEY only. Never share in chat.
9. [ ] After deploy: login, check dashboard value $2,278,613.34, tell Muse
       the result; merge branch to main only after smoke test passes.
10. [ ] When Lovable credits return: paste cleanup prompt (test transfer +
        temporary Admin removal) or run scripts/cleanup.sql in Supabase.
