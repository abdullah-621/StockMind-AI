-- StockMind optional scheduled housekeeping (Supabase pg_cron).
--
-- STATUS: prepared only. This file does not enable anything by itself.
-- Abdullah must run it manually in the Supabase SQL editor after checking
-- that pg_cron is available on the project plan.
--
-- Why only housekeeping here?
-- Alert sync, forecast and risk calculation run in the app as the signed-in
-- caller through sm_* functions so RLS and role checks apply. Do not add a
-- public HTTP cron endpoint that bypasses RLS with a service-role client.
-- Monthly snapshot refresh is handled by movement triggers.
--
-- Before running:
--   select jobid, jobname, schedule, command, active from cron.job;
-- After running, verify the same query shows stockmind-notification-cleanup.

create extension if not exists pg_cron;

-- Idempotent schedule: remove the old job with this name first, if present.
select cron.unschedule(jobid)
from cron.job
where jobname = 'stockmind-notification-cleanup';

-- Daily 02:00 UTC: delete only read notifications older than 90 days.
-- Audit logs, stock movements, recovery history and Copilot history are
-- intentionally not deleted by this job.
select cron.schedule(
  'stockmind-notification-cleanup',
  '0 2 * * *',
  $$ delete from public.notifications where is_read and created_at < now() - interval '90 days' $$
);

-- Verification query (run after the schedule call):
-- select jobid, jobname, schedule, command, active
-- from cron.job
-- where jobname = 'stockmind-notification-cleanup';
--
-- To disable later:
-- select cron.unschedule(jobid) from cron.job
-- where jobname = 'stockmind-notification-cleanup';
