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
    -- The hosted database refuses a DELETE without a WHERE clause.
    execute format('delete from public.%I where true', _t);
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