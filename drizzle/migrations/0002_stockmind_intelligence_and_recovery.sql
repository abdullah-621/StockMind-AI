-- ===== Materials: optional technical attributes for matching =====
alter table public.materials add column shrinkage_pct double precision;
alter table public.materials add column color_fastness_rating double precision;

update public.materials m set
  shrinkage_pct = case
    when construction ilike '%single jersey%' then 5
    when construction ilike '%french terry%' then 4.5
    when construction ilike '%pique%' then 4
    when construction ilike '%rib%' then 6
    when construction ilike '%fleece%' then 4
    when construction ilike '%interlock%' then 3.5
    when construction ilike '%twill%' then 3
    else 2.5 end,
  color_fastness_rating = case quality_grade when 'A' then 4.5 when 'B' then 3.5 else 3 end
where is_synthetic and category_id in (select id from public.material_categories where name in ('Knitted Fabrics','Woven Fabrics'));

drop view public.v_materials;
create view public.v_materials with (security_invoker = on) as
  select m.*, c.name as category_name, w.code as warehouse_code, w.name as warehouse_name, s.name as supplier_name
  from public.materials m
  join public.material_categories c on c.id = m.category_id
  join public.warehouses w on w.id = m.warehouse_id
  join public.suppliers s on s.id = m.supplier_id;

-- ===== Buyer restrictions =====
create table public.buyer_restrictions (
  id serial primary key,
  buyer_name text not null,
  rule_type text not null check (rule_type in ('min_quality_grade','max_gsm_tolerance_pct','excluded_fiber','exact_colour_required')),
  rule_value text not null,
  notes text not null default '',
  is_synthetic boolean not null default false,
  created_at timestamptz not null default now()
);
create index idx_buyer_restrictions_buyer on public.buyer_restrictions(buyer_name);
grant select on public.buyer_restrictions to authenticated;
grant all on public.buyer_restrictions to service_role;
alter table public.buyer_restrictions enable row level security;
create policy "Members read buyer restrictions" on public.buyer_restrictions for select to authenticated using ((select public.is_member()));
insert into public.buyer_restrictions (buyer_name, rule_type, rule_value, notes, is_synthetic) values
('Nordic Apparel AB', 'min_quality_grade', 'A', 'Grade A lots only for basics programme', true),
('Nordic Apparel AB', 'max_gsm_tolerance_pct', '5', 'Fabric weight must stay within 5% of spec', true),
('Alpen Sport GmbH', 'excluded_fiber', 'viscose', 'No viscose blends in performance styles', true),
('Urban Loom UK', 'min_quality_grade', 'B', 'Grade B accepted with shade approval', true),
('Meridian Retail', 'min_quality_grade', 'A', 'Grade A lots only', true),
('Meridian Retail', 'excluded_fiber', 'elastane', 'Polo capsule must be elastane-free', true);

-- ===== Saved engine runs =====
create table public.engine_runs (
  id serial primary key,
  engine_kind text not null check (engine_kind in ('risk','forecast')),
  engine_name text not null,
  engine_version text not null,
  params_json text not null default '{}',
  metrics_json text not null default '{}',
  material_count integer not null default 0,
  created_by integer references public.team_members(id) on delete set null,
  created_at timestamptz not null default now()
);
create index idx_engine_runs_kind on public.engine_runs(engine_kind, id desc);
create index idx_engine_runs_created_by on public.engine_runs(created_by);
grant select on public.engine_runs to authenticated;
grant all on public.engine_runs to service_role;
alter table public.engine_runs enable row level security;
create policy "Members read engine runs" on public.engine_runs for select to authenticated using ((select public.is_member()));

alter table public.inventory_risk_assessments add column run_id integer references public.engine_runs(id) on delete cascade;
alter table public.inventory_risk_assessments add column details_json text not null default '{}';
create index idx_ira_run on public.inventory_risk_assessments(run_id);
alter table public.demand_forecasts add column run_id integer references public.engine_runs(id) on delete cascade;
create index idx_df_run on public.demand_forecasts(run_id);

create view public.v_engine_runs with (security_invoker = on) as
  select r.*, u.full_name as created_by_name
  from public.engine_runs r left join public.team_members u on u.id = r.created_by;
grant select on public.v_engine_runs to authenticated, service_role;

-- ===== Recovery assumptions (configurable rates and costs) =====
create table public.recovery_assumptions (
  key text primary key,
  label text not null,
  value double precision not null,
  unit text not null,
  sort_order integer not null default 0,
  updated_by integer references public.team_members(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index idx_recovery_assumptions_updated_by on public.recovery_assumptions(updated_by);
grant select on public.recovery_assumptions to authenticated;
grant all on public.recovery_assumptions to service_role;
alter table public.recovery_assumptions enable row level security;
create policy "Members read recovery assumptions" on public.recovery_assumptions for select to authenticated using ((select public.is_member()));
insert into public.recovery_assumptions (key, label, value, unit, sort_order) values
('target_coverage_months', 'Months of demand to keep before stock counts as excess', 3, 'months', 1),
('min_reuse_similarity_pct', 'Minimum match % for internal reuse', 70, '%', 2),
('reuse_processing_exact_pct', 'Reuse handling cost when the same material is needed', 2, '% of gross', 3),
('reuse_processing_substitute_pct', 'Reuse QC and finishing cost for a substitute', 8, '% of gross', 4),
('transfer_freight_per_unit', 'Transfer freight and re-binning', 0.18, '$ per unit', 5),
('transfer_dispatch_fee', 'Transfer dispatch fee', 35, '$ per transfer', 6),
('resale_yield_grade_a_pct', 'Resale yield, Grade A', 58, '% of book value', 7),
('resale_yield_grade_b_pct', 'Resale yield, Grade B', 40, '% of book value', 8),
('resale_yield_grade_c_pct', 'Resale yield, Grade C', 22, '% of book value', 9),
('resale_brokerage_pct', 'Resale brokerage and haulage', 12, '% of gross', 10),
('resale_loading_fee', 'Resale loading fee', 40, '$ per lot', 11),
('recycling_payout_cotton_per_unit', 'Recycler payout, cotton-rich', 0.55, '$ per unit', 12),
('recycling_payout_other_per_unit', 'Recycler payout, other fibres', 0.32, '$ per unit', 13),
('recycling_sorting_per_unit', 'Recycling sorting and transport', 0.14, '$ per unit', 14),
('recycling_manifest_fee', 'Recycling manifest fee', 25, '$ per lot', 15);

-- ===== Material compatibility: QC workflow fields =====
alter table public.material_compatibility add column required_qty double precision;
alter table public.material_compatibility add column production_order_code text;
alter table public.material_compatibility add column submitted_by integer references public.team_members(id) on delete set null;
alter table public.material_compatibility add column decision_reason text not null default '';
alter table public.material_compatibility add column decided_at timestamptz;
create index idx_mc_submitted_by on public.material_compatibility(submitted_by);

drop view public.v_compatibility_approvals;
create view public.v_compatibility_approvals with (security_invoker = on) as
  select mc.*, s.sku as source_sku, s.name as source_name, c.sku as candidate_sku, c.name as candidate_name,
         u.full_name as reviewer_name, sb.full_name as submitted_by_name
  from public.material_compatibility mc
  join public.materials s on s.id = mc.source_material_id
  join public.materials c on c.id = mc.candidate_material_id
  left join public.team_members u on u.id = mc.reviewed_by
  left join public.team_members sb on sb.id = mc.submitted_by;

-- ===== Recovery: transfer target and the settings used =====
alter table public.recovery_recommendations add column target_material_id integer references public.materials(id) on delete set null;
alter table public.recovery_recommendations add column assumption_settings_json text not null default '{}';
create index idx_rr_target_material on public.recovery_recommendations(target_material_id);

drop view public.v_recovery_recommendations;
create view public.v_recovery_recommendations with (security_invoker = on) as
  select rr.*, m.sku, m.name as material_name, m.uom, m.quality_grade, m.warehouse_id, m.category_id,
         w.code as warehouse_code, w.name as warehouse_name, u.full_name as approved_by_name
  from public.recovery_recommendations rr
  join public.materials m on m.id = rr.material_id
  join public.warehouses w on w.id = m.warehouse_id
  left join public.team_members u on u.id = rr.approved_by;

-- ===== Alerts generated from live results =====
alter table public.notifications add column alert_key text;
create unique index idx_notifications_alert_key on public.notifications(alert_key);
delete from public.notifications where alert_key is null;

drop view public.v_notifications;
create view public.v_notifications with (security_invoker = on) as
  select n.*, m.sku from public.notifications n left join public.materials m on m.id = n.material_id;

-- ===== Purchase orders: part receipts =====
alter table public.purchase_orders drop constraint purchase_orders_status_check;
alter table public.purchase_orders add constraint purchase_orders_status_check
  check (status in ('Draft','Pending Approval','Approved','Ordered','Partially Received','Received','Cancelled'));

-- ===== Real consumption from stock-out movements =====
create view public.v_real_monthly_consumption with (security_invoker = on) as
  select material_id, left(movement_date, 7) as period_ym, sum(quantity)::double precision as consumed_qty
  from public.stock_movements
  where not is_synthetic and movement_type = 'OUT' and reference_code not like 'REC-DISP-%'
  group by material_id, left(movement_date, 7);

grant select on public.v_materials, public.v_compatibility_approvals, public.v_recovery_recommendations,
  public.v_notifications, public.v_real_monthly_consumption to authenticated, service_role;

-- ===== Functions =====
create or replace function public.sm_update_material(p_id int, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _mid int := public.sm_require_roles('{Inventory Manager,Warehouse Manager}'); m record;
begin
  select * into m from public.materials where id = p_id for update;
  if m.id is null then raise exception 'Material not found.' using errcode = 'SM404'; end if;
  update public.materials set
    name = coalesce(p->>'name', m.name),
    composition = coalesce(p->>'composition', m.composition),
    color = coalesce(p->>'color', m.color),
    color_family = coalesce(p->>'colorFamily', m.color_family),
    gsm = coalesce((p->>'gsm')::double precision, m.gsm),
    width_inches = coalesce((p->>'widthInches')::double precision, m.width_inches),
    construction = coalesce(p->>'construction', m.construction),
    quality_grade = coalesce(p->>'qualityGrade', m.quality_grade),
    purchase_price = coalesce((p->>'purchasePrice')::double precision, m.purchase_price),
    min_stock_level = coalesce((p->>'minStockLevel')::double precision, m.min_stock_level),
    lead_time_days = coalesce((p->>'leadTimeDays')::int, m.lead_time_days),
    shrinkage_pct = coalesce(nullif(p->>'shrinkagePct', '')::double precision, m.shrinkage_pct),
    color_fastness_rating = coalesce(nullif(p->>'colorFastnessRating', '')::double precision, m.color_fastness_rating),
    reserved_qty = least(m.available_qty, greatest(0, coalesce((p->>'reservedQty')::double precision, m.reserved_qty))),
    updated_at = now()
  where id = p_id;
  perform public.sm_audit(_mid, 'UPDATE_MATERIAL', 'material', p_id::text, 'Updated SKU ' || m.sku);
  return jsonb_build_object('id', p_id);
end $$;

-- Buyer restrictions
create or replace function public.sm_add_buyer_restriction(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _mid int := public.sm_require_roles('{Production Planner,Inventory Manager}'); _id int;
  _buyer text := trim(coalesce(p->>'buyerName', '')); _type text := coalesce(p->>'ruleType', ''); _val text := trim(coalesce(p->>'ruleValue', ''));
begin
  if _buyer = '' or _val = '' then raise exception 'Buyer and rule value are required.' using errcode = 'SM400'; end if;
  if _type not in ('min_quality_grade','max_gsm_tolerance_pct','excluded_fiber','exact_colour_required') then
    raise exception 'Unknown rule type.' using errcode = 'SM400';
  end if;
  if _type = 'min_quality_grade' and _val not in ('A','B','C') then
    raise exception 'Minimum quality grade must be A, B or C.' using errcode = 'SM400';
  end if;
  if _type = 'max_gsm_tolerance_pct' and _val !~ '^\d+(\.\d+)?$' then
    raise exception 'GSM tolerance must be a number.' using errcode = 'SM400';
  end if;
  insert into public.buyer_restrictions (buyer_name, rule_type, rule_value, notes)
  values (_buyer, _type, _val, coalesce(p->>'notes', '')) returning id into _id;
  perform public.sm_audit(_mid, 'ADD_BUYER_RESTRICTION', 'buyer_restriction', _id::text, format('%s: %s = %s', _buyer, _type, _val));
  return jsonb_build_object('id', _id);
end $$;

create or replace function public.sm_delete_buyer_restriction(p_id int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _mid int := public.sm_require_roles('{Production Planner,Inventory Manager}');
begin
  delete from public.buyer_restrictions where id = p_id;
  if not found then raise exception 'Restriction not found.' using errcode = 'SM404'; end if;
  perform public.sm_audit(_mid, 'DELETE_BUYER_RESTRICTION', 'buyer_restriction', p_id::text, 'Removed buyer restriction');
  return jsonb_build_object('success', true);
end $$;

-- Saved runs
create or replace function public.sm_save_risk_run(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _mid int := public.sm_require_roles('{}'); _run int; _n int;
begin
  if jsonb_typeof(p->'rows') <> 'array' or jsonb_array_length(p->'rows') = 0 then
    raise exception 'A risk run needs at least one assessed material.' using errcode = 'SM400';
  end if;
  insert into public.engine_runs (engine_kind, engine_name, engine_version, params_json, metrics_json, material_count, created_by)
  values ('risk', coalesce(p->>'engineName', 'Risk engine'), coalesce(p->>'engineVersion', 'unknown'),
          coalesce(p->'params', '{}'::jsonb)::text, coalesce(p->'metrics', '{}'::jsonb)::text, jsonb_array_length(p->'rows'), _mid)
  returning id into _run;
  insert into public.inventory_risk_assessments (material_id, risk_category, risk_score, model_version, explanation, run_id, details_json)
  select (r->>'materialId')::int, r->>'riskCategory', (r->>'riskScore')::double precision, coalesce(p->>'engineVersion', 'unknown'),
         coalesce(r->>'explanation', ''), _run, coalesce(r->'details', '{}'::jsonb)::text
  from jsonb_array_elements(p->'rows') r
  where exists (select 1 from public.materials m where m.id = (r->>'materialId')::int);
  get diagnostics _n = row_count;
  perform public.sm_audit(_mid, 'SAVE_RISK_RUN', 'engine_run', _run::text, format('Saved risk assessment run for %s materials', _n));
  return jsonb_build_object('runId', _run, 'saved', _n);
end $$;

create or replace function public.sm_save_forecast_run(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _mid int := public.sm_require_roles('{}'); _run int; _n int;
begin
  if jsonb_typeof(p->'rows') <> 'array' or jsonb_array_length(p->'rows') = 0 then
    raise exception 'A forecast run needs at least one forecast period.' using errcode = 'SM400';
  end if;
  insert into public.engine_runs (engine_kind, engine_name, engine_version, params_json, metrics_json, material_count, created_by)
  values ('forecast', coalesce(p->>'engineName', 'Forecast engine'), coalesce(p->>'engineVersion', 'unknown'),
          coalesce(p->'params', '{}'::jsonb)::text, coalesce(p->'metrics', '{}'::jsonb)::text, 1, _mid)
  returning id into _run;
  insert into public.demand_forecasts (material_id, model_name, model_version, period_ym, forecast_qty, lower_bound, upper_bound, wape_score, run_id)
  select (r->>'materialId')::int, r->>'modelName', coalesce(p->>'engineVersion', 'unknown'), r->>'period',
         (r->>'forecastQty')::double precision, (r->>'lowerBound')::double precision, (r->>'upperBound')::double precision,
         coalesce((r->>'wape')::double precision, 0), _run
  from jsonb_array_elements(p->'rows') r
  where exists (select 1 from public.materials m where m.id = (r->>'materialId')::int);
  get diagnostics _n = row_count;
  perform public.sm_audit(_mid, 'SAVE_FORECAST_RUN', 'engine_run', _run::text, format('Saved forecast run (%s periods)', _n));
  return jsonb_build_object('runId', _run, 'saved', _n);
end $$;

-- Recovery assumptions
create or replace function public.sm_update_recovery_assumptions(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _mid int := public.sm_require_roles('{Inventory Manager}'); k text; v jsonb; _val double precision; _n int := 0;
begin
  if jsonb_typeof(p) <> 'object' then raise exception 'Settings must be a set of values.' using errcode = 'SM400'; end if;
  for k, v in select * from jsonb_each(p) loop
    if jsonb_typeof(v) <> 'number' then raise exception 'Value for % must be a number.', k using errcode = 'SM400'; end if;
    _val := (v #>> '{}')::double precision;
    if _val < 0 then raise exception 'Value for % cannot be negative.', k using errcode = 'SM400'; end if;
    if k like '%\_pct' and _val > 100 then raise exception 'Percentage for % cannot exceed 100.', k using errcode = 'SM400'; end if;
    update public.recovery_assumptions set value = _val, updated_by = _mid, updated_at = now() where key = k and value is distinct from _val;
    if found then _n := _n + 1; end if;
  end loop;
  perform public.sm_audit(_mid, 'UPDATE_RECOVERY_ASSUMPTIONS', 'recovery_assumptions', 'settings', format('Changed %s recovery assumption(s)', _n));
  return jsonb_build_object('updated', _n);
end $$;

-- Material compatibility: submit for QC, then decide
create or replace function public.sm_log_compatibility(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _mid int := public.sm_require_roles('{Production Planner,Inventory Manager}');
  _src int := (p->>'sourceMaterialId')::int; _cand int := (p->>'candidateMaterialId')::int; _id int;
begin
  if _src is null or _cand is null then
    raise exception 'Source and candidate material IDs are required.' using errcode = 'SM400';
  end if;
  if _src = _cand then
    raise exception 'A material cannot be submitted as its own substitute.' using errcode = 'SM400';
  end if;
  if not exists (select 1 from public.materials where id = _src) or not exists (select 1 from public.materials where id = _cand) then
    raise exception 'Material not found.' using errcode = 'SM404';
  end if;
  if exists (select 1 from public.material_compatibility where source_material_id = _src and candidate_material_id = _cand and qc_status = 'Pending QC') then
    raise exception 'This pair is already waiting for QC.' using errcode = 'SM409';
  end if;
  insert into public.material_compatibility (source_material_id, candidate_material_id, similarity_score, qc_status, submitted_by, notes, required_qty, production_order_code)
  values (_src, _cand, coalesce((p->>'similarityScore')::double precision, 0), 'Pending QC', _mid,
          coalesce(nullif(p->>'notes', ''), 'Submitted from Material Matching'),
          nullif(p->>'requiredQty', '')::double precision, nullif(p->>'productionOrderCode', ''))
  returning id into _id;
  perform public.sm_audit(_mid, 'QC_SUBMITTED', 'material_compatibility', _id::text,
    format('Submitted pair %s -> %s for QC', _src, _cand));
  return jsonb_build_object('id', _id, 'qcStatus', 'Pending QC');
end $$;

create or replace function public.sm_qc_decision(p_id int, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _mid int := public.sm_require_roles('{Production Planner,Inventory Manager}'); _d text := p->>'decision';
  _reason text := trim(coalesce(p->>'reason', '')); r record;
begin
  if _d is null or _d not in ('Approved','Rejected') then
    raise exception 'Decision must be Approved or Rejected.' using errcode = 'SM400';
  end if;
  if _reason = '' then raise exception 'A reason is required for a QC decision.' using errcode = 'SM400'; end if;
  select * into r from public.material_compatibility where id = p_id for update;
  if r.id is null then raise exception 'QC request not found.' using errcode = 'SM404'; end if;
  if r.qc_status <> 'Pending QC' then
    raise exception 'This QC request was already %.', lower(r.qc_status) using errcode = 'SM409';
  end if;
  update public.material_compatibility set qc_status = _d, reviewed_by = _mid, decision_reason = _reason, decided_at = now() where id = p_id;
  perform public.sm_audit(_mid, 'QC_' || upper(_d), 'material_compatibility', p_id::text, format('QC %s: %s', lower(_d), _reason));
  return jsonb_build_object('id', p_id, 'qcStatus', _d);
end $$;

-- Recovery: no double-counting, stock removed once on execution
create or replace function public.sm_create_recovery(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _mid int := public.sm_require_roles('{Inventory Manager,Production Planner}'); _id int; m record;
  _qty double precision := coalesce((p->>'recoverableQty')::double precision, 0);
  _open double precision; _left double precision; _f double precision := 1; _reduced boolean := false;
begin
  if p->>'materialId' is null or coalesce(p->>'strategy', '') = '' then
    raise exception 'materialId and strategy are required.' using errcode = 'SM400';
  end if;
  if p->>'strategy' not in ('Reuse in Production','Inter-Warehouse Transfer','Resale / Liquidation','Recycling') then
    raise exception 'Unknown recovery strategy.' using errcode = 'SM400';
  end if;
  if _qty <= 0 then raise exception 'Recoverable quantity must be greater than zero.' using errcode = 'SM400'; end if;
  select * into m from public.materials where id = (p->>'materialId')::int for update;
  if m.id is null then raise exception 'Material not found.' using errcode = 'SM404'; end if;
  select coalesce(sum(recoverable_qty), 0) into _open from public.recovery_recommendations
    where material_id = m.id and approval_status in ('Pending Review','Approved','Modified');
  _left := greatest(0, m.available_qty - m.reserved_qty - _open);
  if _left <= 0 then
    raise exception 'All free stock of % (% %) is already in the recovery queue. Reject or execute the existing recommendation first.',
      m.sku, greatest(0, m.available_qty - m.reserved_qty), m.uom using errcode = 'SM409';
  end if;
  if _qty > _left then _f := _left / _qty; _qty := _left; _reduced := true; end if;
  insert into public.recovery_recommendations (material_id, strategy, recoverable_qty, gross_estimated_value, estimated_costs,
    net_estimated_value, value_type, assumptions_json, target_reference, approval_status, notes, target_material_id, assumption_settings_json)
  values (m.id, p->>'strategy', _qty,
    round((coalesce((p->>'grossEstimatedValue')::double precision, 0) * _f)::numeric, 2)::double precision,
    round((coalesce((p->>'estimatedCosts')::double precision, 0) * _f)::numeric, 2)::double precision,
    round((coalesce((p->>'netEstimatedValue')::double precision, 0) * _f)::numeric, 2)::double precision,
    coalesce(nullif(p->>'valueType', ''), 'Avoided Procurement Cost'),
    case when jsonb_typeof(p->'assumptions') = 'array' then (p->'assumptions')::text else '[]' end,
    nullif(p->>'targetReference', ''), 'Pending Review',
    coalesce(p->>'notes', '') || case when _reduced then format(' Quantity reduced to %s %s because the rest is already queued; values scaled in proportion.', _qty, m.uom) else '' end,
    nullif(p->>'targetMaterialId', '')::int,
    case when jsonb_typeof(p->'assumptionSettings') = 'object' then (p->'assumptionSettings')::text else '{}' end)
  returning id into _id;
  perform public.sm_audit(_mid, 'CREATE_RECOVERY_PROPOSAL', 'recovery_recommendation', _id::text,
    format('Proposed %s for %s (%s %s)', p->>'strategy', m.sku, _qty, m.uom));
  return jsonb_build_object('id', _id, 'recoverableQty', _qty, 'reduced', _reduced);
end $$;

create or replace function public.sm_recovery_decision(p_id int, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _mid int := public.sm_require_roles('{Inventory Manager}'); _d text := p->>'decision'; rec record; m record;
  _new double precision := nullif(p->>'modifiedQty', '')::double precision; _others double precision; _f double precision := 1;
begin
  if _d is null or _d not in ('Approved','Rejected','Modified') then
    raise exception 'Decision must be Approved, Rejected, or Modified.' using errcode = 'SM400';
  end if;
  select * into rec from public.recovery_recommendations where id = p_id for update;
  if rec.id is null then raise exception 'Recommendation not found.' using errcode = 'SM404'; end if;
  if rec.approval_status in ('Executed','Rejected') then
    raise exception 'This recommendation is already % and cannot be changed.', lower(rec.approval_status) using errcode = 'SM409';
  end if;
  if _d = 'Modified' then
    if _new is null or _new <= 0 then raise exception 'A modified quantity greater than zero is required.' using errcode = 'SM400'; end if;
    select * into m from public.materials where id = rec.material_id for update;
    select coalesce(sum(recoverable_qty), 0) into _others from public.recovery_recommendations
      where material_id = rec.material_id and id <> p_id and approval_status in ('Pending Review','Approved','Modified');
    if _new > greatest(0, m.available_qty - m.reserved_qty - _others) then
      raise exception 'Only % % of % is free and not already queued.', greatest(0, m.available_qty - m.reserved_qty - _others), m.uom, m.sku using errcode = 'SM409';
    end if;
    if rec.recoverable_qty > 0 then _f := _new / rec.recoverable_qty; end if;
  else
    _new := rec.recoverable_qty;
  end if;
  update public.recovery_recommendations set
    approval_status = _d,
    recoverable_qty = _new,
    gross_estimated_value = round((gross_estimated_value * _f)::numeric, 2)::double precision,
    estimated_costs = round((estimated_costs * _f)::numeric, 2)::double precision,
    net_estimated_value = coalesce(nullif(p->>'modifiedNetValue', '')::double precision, round((net_estimated_value * _f)::numeric, 2)::double precision),
    approved_by = _mid,
    notes = coalesce(nullif(p->>'notes', ''), notes),
    updated_at = now()
  where id = p_id;
  perform public.sm_audit(_mid, 'RECOVERY_' || upper(_d), 'recovery_recommendation', p_id::text,
    format('Set recovery recommendation #%s to %s', p_id, _d));
  return jsonb_build_object('success', true);
end $$;

create or replace function public.sm_execute_recovery(p_id int, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _mid int := public.sm_require_roles('{Inventory Manager,Warehouse Manager}');
  rec record; m record; t record; _qty double precision; _val double precision; _act int; _ref text;
  _date text := coalesce((p->>'referenceDate')::date, current_date)::text; _type text;
begin
  select * into rec from public.recovery_recommendations where id = p_id for update;
  if rec.id is null then raise exception 'Recommendation not found.' using errcode = 'SM404'; end if;
  if rec.approval_status = 'Executed' then
    raise exception 'This recovery was already executed. Stock and realized value are recorded once.' using errcode = 'SM409';
  end if;
  if rec.approval_status not in ('Approved','Modified') then
    raise exception 'Only an approved recommendation can be executed (current status: %).', rec.approval_status using errcode = 'SM409';
  end if;
  begin
    _qty := (p->>'actualRecoveredQty')::double precision;
    _val := (p->>'realizedNetValue')::double precision;
  exception when others then _qty := null;
  end;
  if _qty is null or _qty <= 0 or _val is null or _val = 'NaN'::double precision then
    raise exception 'Valid actualRecoveredQty and realizedNetValue are required.' using errcode = 'SM400';
  end if;
  select * into m from public.materials where id = rec.material_id for update;
  if _qty > m.available_qty - m.reserved_qty then
    raise exception 'Only % % of % is free. Reserved stock cannot be recovered and negative stock is blocked.',
      greatest(0, m.available_qty - m.reserved_qty), m.uom, m.sku using errcode = 'SM400';
  end if;
  _type := case when rec.strategy = 'Inter-Warehouse Transfer' then 'TRANSFER_OUT' else 'OUT' end;
  _ref := case when rec.strategy = 'Reuse in Production' then 'REC-REUSE-' when rec.strategy = 'Inter-Warehouse Transfer' then 'REC-TRF-' else 'REC-DISP-' end || p_id;
  update public.materials set available_qty = available_qty - _qty, last_movement_date = _date, updated_at = now() where id = m.id;
  insert into public.stock_movements (material_id, warehouse_id, movement_type, quantity, reference_code, batch_number, notes, performed_by, movement_date, is_synthetic)
  values (m.id, m.warehouse_id, _type, _qty, _ref, m.batch_number,
          rec.strategy || coalesce(' -> ' || rec.target_reference, ''), _mid, _date, false);
  if rec.strategy = 'Inter-Warehouse Transfer' and rec.target_material_id is not null and rec.target_material_id <> m.id then
    select * into t from public.materials where id = rec.target_material_id for update;
    if t.id is not null then
      update public.materials set available_qty = available_qty + _qty, last_movement_date = _date, updated_at = now() where id = t.id;
      insert into public.stock_movements (material_id, warehouse_id, movement_type, quantity, reference_code, batch_number, notes, performed_by, movement_date, is_synthetic)
      values (t.id, t.warehouse_id, 'TRANSFER_IN', _qty, _ref || '-RCV', m.batch_number, 'Received recovery transfer of ' || m.sku, _mid, _date, false);
    end if;
  end if;
  update public.recovery_recommendations set approval_status = 'Executed', updated_at = now() where id = p_id;
  insert into public.recovery_actions (recommendation_id, action_type, actual_recovered_qty, realized_net_value, executed_by, outcome_notes)
  values (p_id, rec.strategy || ' Executed', _qty, _val, _mid, coalesce(nullif(p->>'outcomeNotes', ''), 'Realized recovery recorded'))
  returning id into _act;
  insert into public.financial_records (record_type, reference_id, material_id, amount, is_realized, description)
  values (rec.strategy, _act, rec.material_id, _val, true, format('Realized recovery via %s (%s units)', rec.strategy, _qty));
  perform public.sm_audit(_mid, 'EXECUTE_RECOVERY', 'recovery_recommendation', p_id::text,
    format('Executed recovery #%s: %s units, realized net value $%s', p_id, _qty, to_char(_val, 'FM999999990.00')));
  return jsonb_build_object('success', true, 'actionId', _act, 'newAvailableQty', m.available_qty - _qty);
end $$;

-- Purchase orders: ordered status steps and receipts
create or replace function public.sm_update_po_status(p_id int, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _mid int := public.sm_require_roles('{Procurement Officer}'); po record;
begin
  if p_status not in ('Approved','Ordered','Cancelled') then
    raise exception 'Invalid status transition.' using errcode = 'SM400';
  end if;
  select * into po from public.purchase_orders where id = p_id for update;
  if po.id is null then raise exception 'Purchase order not found.' using errcode = 'SM404'; end if;
  if not ((p_status = 'Approved' and po.status in ('Draft','Pending Approval'))
       or (p_status = 'Ordered' and po.status = 'Approved')
       or (p_status = 'Cancelled' and po.status in ('Draft','Pending Approval','Approved','Ordered'))) then
    raise exception 'A % purchase order cannot be set to %.', po.status, p_status using errcode = 'SM409';
  end if;
  update public.purchase_orders set status = p_status, approved_by = case when p_status = 'Approved' then _mid else approved_by end where id = p_id;
  perform public.sm_audit(_mid, 'UPDATE_PO_STATUS', 'purchase_order', po.po_number, 'Set PO status to ' || p_status);
  return jsonb_build_object('success', true, 'status', p_status);
end $$;

create or replace function public.sm_receive_po(p_id int, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _mid int := public.sm_require_roles('{Warehouse Manager,Inventory Manager}');
  po record; it record; _date text := coalesce((p->>'referenceDate')::date, current_date)::text;
  _qty double precision; _total double precision := 0; _open int; _status text;
begin
  select * into po from public.purchase_orders where id = p_id for update;
  if po.id is null then raise exception 'Purchase order not found.' using errcode = 'SM404'; end if;
  if po.status not in ('Approved','Ordered','Partially Received') then
    raise exception 'Only an approved purchase order can be received (current status: %).', po.status using errcode = 'SM409';
  end if;
  for it in select i.*, m.batch_number, m.warehouse_id as mat_wh from public.purchase_order_items i
            join public.materials m on m.id = i.material_id where i.purchase_order_id = p_id order by i.id for update of i, m loop
    _qty := coalesce((select (x->>'quantity')::double precision from jsonb_array_elements(coalesce(p->'items', '[]'::jsonb)) x
                      where (x->>'itemId')::int = it.id limit 1),
                     case when jsonb_typeof(p->'items') = 'array' then 0 else it.ordered_qty - it.received_qty end);
    if _qty is null or _qty < 0 then raise exception 'Received quantity must be zero or more.' using errcode = 'SM400'; end if;
    if _qty > it.ordered_qty - it.received_qty then
      raise exception 'Cannot receive % on a line with only % still open.', _qty, it.ordered_qty - it.received_qty using errcode = 'SM400';
    end if;
    if _qty > 0 then
      update public.purchase_order_items set received_qty = received_qty + _qty where id = it.id;
      update public.materials set available_qty = available_qty + _qty, last_movement_date = _date, updated_at = now() where id = it.material_id;
      insert into public.stock_movements (material_id, warehouse_id, movement_type, quantity, reference_code, batch_number, notes, performed_by, movement_date, is_synthetic)
      values (it.material_id, it.mat_wh, 'IN', _qty, po.po_number, it.batch_number, 'Goods received against ' || po.po_number, _mid, _date, false);
      _total := _total + _qty;
    end if;
  end loop;
  if _total <= 0 then raise exception 'Nothing to receive on this purchase order.' using errcode = 'SM400'; end if;
  select count(*) into _open from public.purchase_order_items where purchase_order_id = p_id and received_qty < ordered_qty;
  _status := case when _open = 0 then 'Received' else 'Partially Received' end;
  update public.purchase_orders set status = _status where id = p_id;
  perform public.sm_audit(_mid, 'RECEIVE_PO', 'purchase_order', po.po_number, format('Received %s units; status %s', _total, _status));
  return jsonb_build_object('success', true, 'status', _status, 'receivedQty', _total);
end $$;

-- Alerts kept in step with live results
create or replace function public.sm_sync_alerts(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.sm_require_roles('{}');
  if jsonb_typeof(p) <> 'array' then raise exception 'Alerts must be a list.' using errcode = 'SM400'; end if;
  delete from public.notifications n where n.alert_key is not null
    and not exists (select 1 from jsonb_array_elements(p) a where a->>'key' = n.alert_key);
  insert into public.notifications (alert_key, severity, title, message, material_id)
  select a->>'key', a->>'severity', a->>'title', a->>'message', nullif(a->>'materialId', '')::int
  from jsonb_array_elements(p) a
  where a->>'severity' in ('critical','warning','info') and coalesce(a->>'key', '') <> ''
    and (a->>'materialId' is null or exists (select 1 from public.materials m where m.id = (a->>'materialId')::int))
  on conflict (alert_key) do update set severity = excluded.severity, title = excluded.title, message = excluded.message
    where public.notifications.severity is distinct from excluded.severity
       or public.notifications.title is distinct from excluded.title
       or public.notifications.message is distinct from excluded.message;
  return jsonb_build_object('success', true);
end $$;

revoke execute on function public.sm_add_buyer_restriction(jsonb), public.sm_delete_buyer_restriction(int), public.sm_save_risk_run(jsonb),
  public.sm_save_forecast_run(jsonb), public.sm_update_recovery_assumptions(jsonb), public.sm_qc_decision(int, jsonb),
  public.sm_receive_po(int, jsonb), public.sm_sync_alerts(jsonb) from public, anon;
grant execute on function public.sm_add_buyer_restriction(jsonb), public.sm_delete_buyer_restriction(int), public.sm_save_risk_run(jsonb),
  public.sm_save_forecast_run(jsonb), public.sm_update_recovery_assumptions(jsonb), public.sm_qc_decision(int, jsonb),
  public.sm_receive_po(int, jsonb), public.sm_sync_alerts(jsonb) to authenticated;