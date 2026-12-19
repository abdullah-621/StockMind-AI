create or replace function public.sm_reset_dataset(p_mode text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _mid int := public.sm_require_roles('{Admin}');
  _restored int := 0;
begin
  if p_mode is null or p_mode not in ('restore_sample', 'clear_all') then
    raise exception 'Unknown reset mode.' using errcode = 'SM400';
  end if;

  delete from public.notifications where id is not null;
  delete from public.inventory_risk_assessments where id is not null;
  delete from public.demand_forecasts where id is not null;
  delete from public.engine_runs where id is not null;
  delete from public.financial_records where id is not null;
  delete from public.material_compatibility where id is not null;
  delete from public.recovery_actions where id is not null;
  delete from public.recovery_recommendations where id is not null;
  delete from public.purchase_order_items where id is not null;
  delete from public.purchase_orders where id is not null;
  delete from public.bom_items where id is not null;
  delete from public.production_orders where id is not null;
  delete from public.stock_movements where id is not null;
  delete from public.inventory_snapshots where id is not null;
  delete from public.buyer_restrictions where id is not null;
  delete from public.materials where id is not null;

  if p_mode = 'restore_sample' then
    insert into public.materials select * from jsonb_populate_recordset(null::public.materials,
      (select b.rows from public.dataset_baselines b where b.table_name = 'materials'));
    insert into public.inventory_snapshots select * from jsonb_populate_recordset(null::public.inventory_snapshots,
      (select b.rows from public.dataset_baselines b where b.table_name = 'inventory_snapshots'));
    insert into public.stock_movements select * from jsonb_populate_recordset(null::public.stock_movements,
      (select b.rows from public.dataset_baselines b where b.table_name = 'stock_movements'));
    insert into public.production_orders select * from jsonb_populate_recordset(null::public.production_orders,
      (select b.rows from public.dataset_baselines b where b.table_name = 'production_orders'));
    insert into public.bom_items select * from jsonb_populate_recordset(null::public.bom_items,
      (select b.rows from public.dataset_baselines b where b.table_name = 'bom_items'));
    insert into public.purchase_orders select * from jsonb_populate_recordset(null::public.purchase_orders,
      (select b.rows from public.dataset_baselines b where b.table_name = 'purchase_orders'));
    insert into public.purchase_order_items select * from jsonb_populate_recordset(null::public.purchase_order_items,
      (select b.rows from public.dataset_baselines b where b.table_name = 'purchase_order_items'));
    insert into public.recovery_recommendations select * from jsonb_populate_recordset(null::public.recovery_recommendations,
      (select b.rows from public.dataset_baselines b where b.table_name = 'recovery_recommendations'));
    insert into public.recovery_actions select * from jsonb_populate_recordset(null::public.recovery_actions,
      (select b.rows from public.dataset_baselines b where b.table_name = 'recovery_actions'));
    insert into public.material_compatibility select * from jsonb_populate_recordset(null::public.material_compatibility,
      (select b.rows from public.dataset_baselines b where b.table_name = 'material_compatibility'));
    insert into public.financial_records select * from jsonb_populate_recordset(null::public.financial_records,
      (select b.rows from public.dataset_baselines b where b.table_name = 'financial_records'));
    insert into public.buyer_restrictions select * from jsonb_populate_recordset(null::public.buyer_restrictions,
      (select b.rows from public.dataset_baselines b where b.table_name = 'buyer_restrictions'));
    select coalesce(sum(jsonb_array_length(b.rows)), 0)::int into _restored from public.dataset_baselines b;
  end if;

  perform setval(pg_get_serial_sequence('public.notifications', 'id'), coalesce((select max(id) from public.notifications), 1), exists (select 1 from public.notifications));
  perform setval(pg_get_serial_sequence('public.inventory_risk_assessments', 'id'), coalesce((select max(id) from public.inventory_risk_assessments), 1), exists (select 1 from public.inventory_risk_assessments));
  perform setval(pg_get_serial_sequence('public.demand_forecasts', 'id'), coalesce((select max(id) from public.demand_forecasts), 1), exists (select 1 from public.demand_forecasts));
  perform setval(pg_get_serial_sequence('public.engine_runs', 'id'), coalesce((select max(id) from public.engine_runs), 1), exists (select 1 from public.engine_runs));
  perform setval(pg_get_serial_sequence('public.financial_records', 'id'), coalesce((select max(id) from public.financial_records), 1), exists (select 1 from public.financial_records));
  perform setval(pg_get_serial_sequence('public.material_compatibility', 'id'), coalesce((select max(id) from public.material_compatibility), 1), exists (select 1 from public.material_compatibility));
  perform setval(pg_get_serial_sequence('public.recovery_actions', 'id'), coalesce((select max(id) from public.recovery_actions), 1), exists (select 1 from public.recovery_actions));
  perform setval(pg_get_serial_sequence('public.recovery_recommendations', 'id'), coalesce((select max(id) from public.recovery_recommendations), 1), exists (select 1 from public.recovery_recommendations));
  perform setval(pg_get_serial_sequence('public.purchase_order_items', 'id'), coalesce((select max(id) from public.purchase_order_items), 1), exists (select 1 from public.purchase_order_items));
  perform setval(pg_get_serial_sequence('public.purchase_orders', 'id'), coalesce((select max(id) from public.purchase_orders), 1), exists (select 1 from public.purchase_orders));
  perform setval(pg_get_serial_sequence('public.bom_items', 'id'), coalesce((select max(id) from public.bom_items), 1), exists (select 1 from public.bom_items));
  perform setval(pg_get_serial_sequence('public.production_orders', 'id'), coalesce((select max(id) from public.production_orders), 1), exists (select 1 from public.production_orders));
  perform setval(pg_get_serial_sequence('public.stock_movements', 'id'), coalesce((select max(id) from public.stock_movements), 1), exists (select 1 from public.stock_movements));
  perform setval(pg_get_serial_sequence('public.inventory_snapshots', 'id'), coalesce((select max(id) from public.inventory_snapshots), 1), exists (select 1 from public.inventory_snapshots));
  perform setval(pg_get_serial_sequence('public.buyer_restrictions', 'id'), coalesce((select max(id) from public.buyer_restrictions), 1), exists (select 1 from public.buyer_restrictions));
  perform setval(pg_get_serial_sequence('public.materials', 'id'), coalesce((select max(id) from public.materials), 1), exists (select 1 from public.materials));

  perform public.sm_audit(_mid, 'RESET_DATASET', 'dataset', p_mode,
    case when p_mode = 'restore_sample' then format('Restored the synthetic sample (%s rows); records entered since were removed.', _restored)
         else 'Cleared all materials, movements, orders and recoveries for a factory import.' end);
  return jsonb_build_object('mode', p_mode, 'restoredRows', _restored);
end $$;

revoke execute on function public.sm_reset_dataset(text) from public, anon;
grant execute on function public.sm_reset_dataset(text) to authenticated, service_role;