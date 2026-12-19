create table public.dataset_baselines (
  table_name text primary key,
  load_order integer not null,
  rows jsonb not null,
  captured_at timestamptz not null default now()
);
alter table public.dataset_baselines enable row level security;
revoke all on public.dataset_baselines from public, anon, authenticated;
grant all on public.dataset_baselines to service_role;

insert into public.dataset_baselines (table_name, load_order, rows) values
  ('materials', 1, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.materials t)),
  ('inventory_snapshots', 2, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.inventory_snapshots t)),
  ('stock_movements', 3, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.stock_movements t)),
  ('production_orders', 4, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.production_orders t)),
  ('bom_items', 5, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.bom_items t)),
  ('purchase_orders', 6, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.purchase_orders t)),
  ('purchase_order_items', 7, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.purchase_order_items t)),
  ('recovery_recommendations', 8, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.recovery_recommendations t)),
  ('recovery_actions', 9, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.recovery_actions t)),
  ('material_compatibility', 10, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.material_compatibility t)),
  ('financial_records', 11, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.financial_records t)),
  ('buyer_restrictions', 12, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.buyer_restrictions t));

-- Admin-only: put the sample data back, or clear everything for a factory import.
create or replace function public.sm_reset_dataset(p_mode text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _mid int := public.sm_require_roles('{Admin}');
  _t text; b record; _restored int := 0; _n int;
  _wipe text[] := array['notifications','inventory_risk_assessments','demand_forecasts','engine_runs','financial_records',
    'material_compatibility','recovery_actions','recovery_recommendations','purchase_order_items','purchase_orders',
    'bom_items','production_orders','stock_movements','inventory_snapshots','buyer_restrictions','materials'];
begin
  if p_mode not in ('restore_sample', 'clear_all') then
    raise exception 'Unknown reset mode.' using errcode = 'SM400';
  end if;
  foreach _t in array _wipe loop
    execute format('delete from public.%I', _t);
  end loop;
  if p_mode = 'restore_sample' then
    for b in select table_name, rows from public.dataset_baselines order by load_order loop
      execute format('insert into public.%I select * from jsonb_populate_recordset(null::public.%I, $1)', b.table_name, b.table_name)
        using b.rows;
      get diagnostics _n = row_count;
      _restored := _restored + _n;
    end loop;
  end if;
  foreach _t in array _wipe loop
    execute format(
      'select setval(pg_get_serial_sequence(%L, ''id''), coalesce((select max(id) from public.%I), 1), (select max(id) from public.%I) is not null)',
      'public.' || _t, _t, _t);
  end loop;
  perform public.sm_audit(_mid, 'RESET_DATASET', 'dataset', p_mode,
    case when p_mode = 'restore_sample' then format('Restored the synthetic sample (%s rows); records entered since were removed.', _restored)
         else 'Cleared all materials, movements, orders and recoveries for a factory import.' end);
  return jsonb_build_object('mode', p_mode, 'restoredRows', _restored);
end $$;

revoke execute on function public.sm_reset_dataset(text) from public, anon;
grant execute on function public.sm_reset_dataset(text) to authenticated, service_role;