-- StockMind AI write operations. Each checks the caller's role, then runs in one transaction.

create or replace function public.sm_require_roles(_roles public.app_role[])
returns integer language plpgsql stable security definer set search_path = public as $$
declare _mid int; _role public.app_role;
begin
  _mid := public.current_member_id();
  _role := public.current_app_role();
  if _mid is null or _role is null then
    raise exception 'Your account is not on the StockMind team list. Ask an Admin to add you.' using errcode = 'SM401';
  end if;
  if coalesce(array_length(_roles, 1), 0) > 0 and _role <> 'Admin' and not (_role = any(_roles)) then
    raise exception 'Role ''%'' is not authorized for this operation. Required: %.', _role, array_to_string(_roles, ', ') using errcode = 'SM403';
  end if;
  return _mid;
end $$;

create or replace function public.sm_member_email(_mid int)
returns text language sql stable security definer set search_path = public as $$
  select email from public.team_members where id = _mid
$$;

create or replace function public.sm_audit(_mid int, _action text, _entity_type text, _entity_id text, _details text)
returns void language sql security definer set search_path = public as $$
  insert into public.audit_logs (user_id, user_email, action, entity_type, entity_id, details)
  values (_mid, coalesce(public.sm_member_email(_mid), 'system'), _action, _entity_type, _entity_id, _details)
$$;

-- Who am I
create or replace function public.sm_me()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r record;
begin
  select tm.id, tm.email, tm.full_name, tm.department, public.current_app_role() as role into r
  from public.team_members tm where tm.auth_user_id = auth.uid() and tm.is_active;
  if r.id is null or r.role is null then return null; end if;
  return jsonb_build_object(
    'id', r.id, 'email', r.email, 'fullName', r.full_name, 'department', r.department, 'role', r.role,
    'permissions', coalesce((select permissions_json::jsonb from public.roles where name = r.role), '[]'::jsonb));
end $$;

create or replace function public.sm_log_login()
returns void language plpgsql security definer set search_path = public as $$
declare _mid int := public.sm_require_roles('{}');
begin
  perform public.sm_audit(_mid, 'USER_LOGIN', 'user', _mid::text, 'Signed in as ' || public.current_app_role());
end $$;

-- Materials
create or replace function public.sm_create_material(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _mid int := public.sm_require_roles('{Inventory Manager,Warehouse Manager}');
  _avail double precision := greatest(0, coalesce((p->>'availableQty')::double precision, 0));
  _res double precision := greatest(0, coalesce((p->>'reservedQty')::double precision, 0));
  _ref date := coalesce((p->>'referenceDate')::date, current_date);
  _lot text := coalesce(nullif(trim(p->>'batchNumber'), ''), 'LOT-' || right((extract(epoch from clock_timestamp()) * 1000)::bigint::text, 6));
  _id int;
begin
  if coalesce(trim(p->>'sku'), '') = '' or coalesce(trim(p->>'name'), '') = '' or p->>'categoryId' is null
     or p->>'warehouseId' is null or p->>'supplierId' is null then
    raise exception 'SKU, name, category, warehouse, and supplier are required.' using errcode = 'SM400';
  end if;
  if exists (select 1 from public.materials where sku = trim(p->>'sku')) then
    raise exception 'Material SKU ''%'' already exists.', p->>'sku' using errcode = 'SM409';
  end if;
  if _res > _avail then
    raise exception 'Reserved quantity cannot exceed available quantity.' using errcode = 'SM400';
  end if;
  insert into public.materials (
    sku, name, category_id, material_type, composition, color, color_family, gsm, width_inches, construction,
    quality_grade, uom, available_qty, reserved_qty, warehouse_id, supplier_id, purchase_price, purchase_date,
    last_movement_date, batch_number, min_stock_level, lead_time_days, shelf_life_days, seasonal_peak_months, is_synthetic)
  values (
    trim(p->>'sku'), trim(p->>'name'), (p->>'categoryId')::int,
    coalesce(nullif(trim(p->>'materialType'), ''), 'Fabric'), coalesce(nullif(trim(p->>'composition'), ''), '100% Cotton'),
    coalesce(nullif(trim(p->>'color'), ''), 'Unbleached'), coalesce(nullif(trim(p->>'colorFamily'), ''), 'White'),
    coalesce((p->>'gsm')::double precision, 0), coalesce((p->>'widthInches')::double precision, 0),
    coalesce(nullif(trim(p->>'construction'), ''), 'Standard'),
    coalesce(nullif(p->>'qualityGrade', ''), 'A'), coalesce(nullif(p->>'uom', ''), 'kg'),
    _avail, _res, (p->>'warehouseId')::int, (p->>'supplierId')::int,
    greatest(0, coalesce((p->>'purchasePrice')::double precision, 0)),
    coalesce(nullif(p->>'purchaseDate', ''), _ref::text), coalesce(nullif(p->>'lastMovementDate', ''), _ref::text),
    _lot, greatest(0, coalesce((p->>'minStockLevel')::double precision, 100)),
    greatest(1, coalesce((p->>'leadTimeDays')::int, 14)),
    nullif(p->>'shelfLifeDays', '')::int,
    case when jsonb_typeof(p->'seasonalPeakMonths') = 'array' then (p->'seasonalPeakMonths')::text else '[]' end,
    false)
  returning id into _id;
  if _avail > 0 then
    insert into public.stock_movements (material_id, warehouse_id, movement_type, quantity, reference_code, batch_number, notes, performed_by, movement_date, is_synthetic)
    values (_id, (p->>'warehouseId')::int, 'IN', _avail, 'OPEN-' || _id, _lot, 'Opening stock on material creation', _mid, _ref::text, false);
  end if;
  perform public.sm_audit(_mid, 'CREATE_MATERIAL', 'material', _id::text, 'Created SKU ' || trim(p->>'sku'));
  return jsonb_build_object('id', _id);
end $$;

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
    reserved_qty = least(m.available_qty, greatest(0, coalesce((p->>'reservedQty')::double precision, m.reserved_qty))),
    updated_at = now()
  where id = p_id;
  perform public.sm_audit(_mid, 'UPDATE_MATERIAL', 'material', p_id::text, 'Updated SKU ' || m.sku);
  return jsonb_build_object('id', p_id);
end $$;

create or replace function public.sm_delete_material(p_id int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _mid int := public.sm_require_roles('{Inventory Manager}'); _sku text;
begin
  select sku into _sku from public.materials where id = p_id;
  if _sku is null then raise exception 'Material not found.' using errcode = 'SM404'; end if;
  delete from public.materials where id = p_id;
  perform public.sm_audit(_mid, 'DELETE_MATERIAL', 'material', p_id::text, 'Deleted SKU ' || _sku);
  return jsonb_build_object('success', true);
end $$;

create or replace function public.sm_import_materials(p_rows jsonb, p_reference_date date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _mid int := public.sm_require_roles('{Inventory Manager,Warehouse Manager}');
  r jsonb; _sku text; _name text; _cat int; _wh int; _sup int;
  _def_cat int; _def_wh int; _def_sup int; _inserted int := 0; _skipped text[] := '{}';
  _grade text; _uom text; _ref text := coalesce(p_reference_date, current_date)::text;
begin
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'Import payload must include at least one row.' using errcode = 'SM400';
  end if;
  select id into _def_cat from public.material_categories order by id limit 1;
  select id into _def_wh from public.warehouses order by id limit 1;
  select id into _def_sup from public.suppliers order by id limit 1;
  for r in select * from jsonb_array_elements(p_rows) loop
    _sku := trim(coalesce(r->>'sku', r->>'SKU', ''));
    _name := trim(coalesce(r->>'name', r->>'Name', r->>'Material Name', ''));
    if _sku = '' or _name = '' then _skipped := _skipped || 'Missing SKU or Material Name'::text; continue; end if;
    if exists (select 1 from public.materials where sku = _sku) then _skipped := _skipped || (_sku || ' (duplicate SKU)'); continue; end if;
    select id into _cat from public.material_categories where lower(name) = lower(coalesce(r->>'category', r->>'Category', ''));
    select id into _wh from public.warehouses where lower(code) = lower(coalesce(r->>'warehouse', r->>'Warehouse', ''));
    _grade := coalesce(nullif(r->>'qualityGrade', ''), 'A'); if _grade not in ('A','B','C') then _grade := 'A'; end if;
    _uom := coalesce(nullif(r->>'uom', ''), 'kg'); if _uom not in ('kg','meters','cones','pcs') then _uom := 'kg'; end if;
    insert into public.materials (
      sku, name, category_id, material_type, composition, color, color_family, gsm, width_inches, construction,
      quality_grade, uom, available_qty, reserved_qty, warehouse_id, supplier_id, purchase_price, purchase_date,
      last_movement_date, batch_number, min_stock_level, lead_time_days, is_synthetic)
    values (
      _sku, _name, coalesce(_cat, _def_cat),
      coalesce(nullif(r->>'materialType', ''), 'Imported Fabric'),
      coalesce(nullif(r->>'composition', ''), nullif(r->>'Composition', ''), '100% Cotton'),
      coalesce(nullif(r->>'color', ''), nullif(r->>'Color', ''), 'Natural'),
      coalesce(nullif(r->>'colorFamily', ''), 'Neutral'),
      coalesce(nullif(r->>'gsm', '')::double precision, nullif(r->>'GSM', '')::double precision, 180),
      coalesce(nullif(r->>'widthInches', '')::double precision, nullif(r->>'Width', '')::double precision, 72),
      coalesce(nullif(r->>'construction', ''), nullif(r->>'Construction', ''), 'Single Jersey'),
      _grade, _uom,
      greatest(0, coalesce(nullif(r->>'availableQty', '')::double precision, nullif(r->>'Available Qty', '')::double precision, nullif(r->>'quantity', '')::double precision, 0)),
      0, coalesce(_wh, _def_wh), _def_sup,
      greatest(0, coalesce(nullif(r->>'purchasePrice', '')::double precision, nullif(r->>'Purchase Price', '')::double precision, 5)),
      _ref, _ref,
      coalesce(nullif(r->>'batchNumber', ''), 'IMP-' || right((extract(epoch from clock_timestamp()) * 1000)::bigint::text, 5)),
      greatest(0, coalesce(nullif(r->>'minStockLevel', '')::double precision, 100)),
      greatest(1, coalesce(nullif(r->>'leadTimeDays', '')::int, 14)),
      false);
    _inserted := _inserted + 1;
  end loop;
  perform public.sm_audit(_mid, 'IMPORT_MATERIALS', 'material', 'bulk',
    format('Imported %s materials (%s skipped)', _inserted, coalesce(array_length(_skipped, 1), 0)));
  return jsonb_build_object('inserted', _inserted, 'skipped', to_jsonb(_skipped));
end $$;

-- Stock movements
create or replace function public.sm_record_stock_movement(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _mid int := public.sm_require_roles('{Inventory Manager,Warehouse Manager}');
  _type text := p->>'movementType';
  _qty double precision := (p->>'quantity')::double precision;
  _target int := nullif(p->>'targetWarehouseId', '')::int;
  _ref_date text := coalesce((p->>'referenceDate')::date, current_date)::text;
  m record; w_code text; _ref text; _new double precision; _new_wh int; _mov int;
begin
  if p->>'materialId' is null or _type is null or _qty is null or _qty <= 0 then
    raise exception 'Valid materialId, movementType, and positive quantity are required.' using errcode = 'SM400';
  end if;
  if _type not in ('IN','OUT','ADJUST','TRANSFER_OUT') then
    raise exception 'Invalid movement type.' using errcode = 'SM400';
  end if;
  select * into m from public.materials where id = (p->>'materialId')::int for update;
  if m.id is null then raise exception 'Material not found.' using errcode = 'SM404'; end if;
  select code into w_code from public.warehouses where id = m.warehouse_id;
  if _type in ('OUT','TRANSFER_OUT') and _qty > m.available_qty then
    raise exception 'Insufficient stock for %. Available: % %, requested: % %. Negative stock is blocked.',
      m.sku, m.available_qty, m.uom, _qty, m.uom using errcode = 'SM400';
  end if;
  _ref := coalesce(nullif(trim(p->>'referenceCode'), ''), 'MOV-' || right((extract(epoch from clock_timestamp()) * 1000)::bigint::text, 6));
  _new := m.available_qty; _new_wh := m.warehouse_id;
  if _type = 'IN' then _new := m.available_qty + _qty;
  elsif _type = 'OUT' then _new := m.available_qty - _qty;
  elsif _type = 'ADJUST' then _new := _qty;
  elsif _type = 'TRANSFER_OUT' and _target is not null then _new := m.available_qty - _qty; _new_wh := _target;
  end if;
  update public.materials set available_qty = _new, last_movement_date = _ref_date, updated_at = now() where id = m.id;
  insert into public.stock_movements (material_id, warehouse_id, movement_type, quantity, reference_code, batch_number, notes, performed_by, movement_date, is_synthetic)
  values (m.id, m.warehouse_id, _type, _qty, _ref, m.batch_number, trim(coalesce(p->>'notes', '')), _mid, _ref_date, false)
  returning id into _mov;
  if _type = 'TRANSFER_OUT' and _target is not null and _new_wh <> m.warehouse_id then
    insert into public.stock_movements (material_id, warehouse_id, movement_type, quantity, reference_code, batch_number, notes, performed_by, movement_date, is_synthetic)
    values (m.id, _new_wh, 'TRANSFER_IN', _qty, _ref || '-RCV', m.batch_number, 'Received transfer from ' || w_code, _mid, _ref_date, false);
  end if;
  perform public.sm_audit(_mid, 'STOCK_' || _type, 'material', m.id::text,
    format('%s %s %s for %s (Ref: %s). New balance: %s %s.', _type, _qty, m.uom, m.sku, _ref, _new, m.uom));
  return jsonb_build_object('movementId', _mov, 'materialId', m.id);
end $$;

-- Purchase orders
create or replace function public.sm_create_purchase_order(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _mid int := public.sm_require_roles('{Procurement Officer,Inventory Manager}');
  _qty double precision := (p->>'quantity')::double precision;
  _ref date := coalesce((p->>'referenceDate')::date, current_date);
  m record; _po text; _total double precision; _id int;
begin
  if p->>'materialId' is null or _qty is null or _qty <= 0 then
    raise exception 'Valid materialId and positive quantity are required.' using errcode = 'SM400';
  end if;
  select * into m from public.materials where id = (p->>'materialId')::int for update;
  if m.id is null then raise exception 'Material not found.' using errcode = 'SM404'; end if;
  loop
    _po := 'PO-2026-' || (1000 + floor(random() * 9000))::int;
    exit when not exists (select 1 from public.purchase_orders where po_number = _po);
  end loop;
  _total := round((_qty * m.purchase_price)::numeric, 2)::double precision;
  insert into public.purchase_orders (po_number, supplier_id, warehouse_id, status, expected_delivery_date, total_amount, created_by, notes)
  values (_po, m.supplier_id, m.warehouse_id, 'Pending Approval', (_ref + m.lead_time_days)::text, _total, _mid,
          coalesce(nullif(p->>'notes', ''), 'Created from StockMind Reorder Recommendation for ' || m.sku))
  returning id into _id;
  insert into public.purchase_order_items (purchase_order_id, material_id, ordered_qty, received_qty, unit_price)
  values (_id, m.id, _qty, 0, m.purchase_price);
  perform public.sm_audit(_mid, 'CREATE_DRAFT_PO', 'purchase_order', _po,
    format('Created Pending Approval PO for %s %s of %s ($%s)', _qty, m.uom, m.sku, _total));
  return jsonb_build_object('id', _id, 'poNumber', _po, 'status', 'Pending Approval');
end $$;

create or replace function public.sm_update_po_status(p_id int, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _mid int := public.sm_require_roles('{Procurement Officer}');
begin
  if p_status not in ('Approved','Ordered','Cancelled') then
    raise exception 'Invalid status transition.' using errcode = 'SM400';
  end if;
  update public.purchase_orders set status = p_status, approved_by = _mid where id = p_id;
  perform public.sm_audit(_mid, 'UPDATE_PO_STATUS', 'purchase_order', p_id::text, 'Set PO status to ' || p_status);
  return jsonb_build_object('success', true);
end $$;

-- Material compatibility
create or replace function public.sm_log_compatibility(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _mid int := public.sm_require_roles('{Production Planner,Inventory Manager}');
  _status text := coalesce(p->>'qcStatus', 'Pending QC'); _id int;
begin
  if p->>'sourceMaterialId' is null or p->>'candidateMaterialId' is null then
    raise exception 'Source and candidate material IDs are required.' using errcode = 'SM400';
  end if;
  if _status not in ('Pending QC','Approved','Rejected') then _status := 'Pending QC'; end if;
  insert into public.material_compatibility (source_material_id, candidate_material_id, similarity_score, qc_status, reviewed_by, notes)
  values ((p->>'sourceMaterialId')::int, (p->>'candidateMaterialId')::int, coalesce((p->>'similarityScore')::double precision, 0),
          _status, _mid, coalesce(nullif(p->>'notes', ''), 'Submitted from Material Compatibility Engine'))
  returning id into _id;
  perform public.sm_audit(_mid, 'QC_COMPATIBILITY_LOG', 'material_compatibility', _id::text,
    format('Logged compatibility pair %s -> %s (%s)', p->>'sourceMaterialId', p->>'candidateMaterialId', _status));
  return jsonb_build_object('id', _id, 'qcStatus', _status);
end $$;

-- Recovery
create or replace function public.sm_create_recovery(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _mid int := public.sm_require_roles('{Inventory Manager,Production Planner}'); _id int;
begin
  if p->>'materialId' is null or coalesce(p->>'strategy', '') = '' then
    raise exception 'materialId and strategy are required.' using errcode = 'SM400';
  end if;
  insert into public.recovery_recommendations (material_id, strategy, recoverable_qty, gross_estimated_value, estimated_costs,
    net_estimated_value, value_type, assumptions_json, target_reference, approval_status, notes)
  values ((p->>'materialId')::int, p->>'strategy', coalesce((p->>'recoverableQty')::double precision, 0),
    coalesce((p->>'grossEstimatedValue')::double precision, 0), coalesce((p->>'estimatedCosts')::double precision, 0),
    coalesce((p->>'netEstimatedValue')::double precision, 0), coalesce(nullif(p->>'valueType', ''), 'Avoided Procurement Cost'),
    case when jsonb_typeof(p->'assumptions') = 'array' then (p->'assumptions')::text else '[]' end,
    nullif(p->>'targetReference', ''), 'Pending Review', coalesce(p->>'notes', ''))
  returning id into _id;
  perform public.sm_audit(_mid, 'CREATE_RECOVERY_PROPOSAL', 'recovery_recommendation', _id::text,
    format('Proposed %s for material #%s (Est. Net $%s)', p->>'strategy', p->>'materialId', p->>'netEstimatedValue'));
  return jsonb_build_object('id', _id);
end $$;

create or replace function public.sm_recovery_decision(p_id int, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _mid int := public.sm_require_roles('{Inventory Manager}'); _d text := p->>'decision';
begin
  if _d is null or _d not in ('Approved','Rejected','Modified') then
    raise exception 'Decision must be Approved, Rejected, or Modified.' using errcode = 'SM400';
  end if;
  if not exists (select 1 from public.recovery_recommendations where id = p_id) then
    raise exception 'Recommendation not found.' using errcode = 'SM404';
  end if;
  update public.recovery_recommendations set
    approval_status = _d,
    recoverable_qty = coalesce((p->>'modifiedQty')::double precision, recoverable_qty),
    net_estimated_value = coalesce((p->>'modifiedNetValue')::double precision, net_estimated_value),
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
  rec record; _qty double precision; _val double precision; _act int;
begin
  select id, material_id, strategy into rec from public.recovery_recommendations where id = p_id for update;
  if rec.id is null then raise exception 'Recommendation not found.' using errcode = 'SM404'; end if;
  begin
    _qty := (p->>'actualRecoveredQty')::double precision;
    _val := (p->>'realizedNetValue')::double precision;
  exception when others then _qty := null;
  end;
  if _qty is null or _qty <= 0 or _val is null or _val = 'NaN'::double precision then
    raise exception 'Valid actualRecoveredQty and realizedNetValue are required.' using errcode = 'SM400';
  end if;
  update public.recovery_recommendations set approval_status = 'Executed', updated_at = now() where id = p_id;
  insert into public.recovery_actions (recommendation_id, action_type, actual_recovered_qty, realized_net_value, executed_by, outcome_notes)
  values (p_id, rec.strategy || ' Executed', _qty, _val, _mid, coalesce(nullif(p->>'outcomeNotes', ''), 'Realized recovery recorded'))
  returning id into _act;
  insert into public.financial_records (record_type, reference_id, material_id, amount, is_realized, description)
  values (rec.strategy, _act, rec.material_id, _val, true, format('Realized recovery via %s (%s units)', rec.strategy, _qty));
  perform public.sm_audit(_mid, 'EXECUTE_RECOVERY', 'recovery_recommendation', p_id::text,
    format('Executed recovery #%s: %s units, realized net value $%s', p_id, _qty, to_char(_val, 'FM999999990.00')));
  return jsonb_build_object('success', true);
end $$;

-- Notifications
create or replace function public.sm_mark_notification_read(p_id int)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.sm_require_roles('{}');
  update public.notifications set is_read = true where id = p_id;
  return jsonb_build_object('success', true);
end $$;

create or replace function public.sm_mark_all_notifications_read()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.sm_require_roles('{}');
  update public.notifications set is_read = true where is_read = false;
  return jsonb_build_object('success', true);
end $$;

-- Copilot history
create or replace function public.sm_log_copilot(p_query text, p_response text, p_citations jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare _mid int := public.sm_require_roles('{}');
begin
  insert into public.ai_conversation_logs (user_id, user_role, query_text, response_text, citations_json)
  values (_mid, public.current_app_role()::text, p_query, p_response, coalesce(p_citations, '[]'::jsonb)::text);
end $$;

-- Team management (Admin only)
create or replace function public.sm_link_member(_member_id int)
returns void language plpgsql security definer set search_path = public as $$
declare tm record; _uid uuid;
begin
  select * into tm from public.team_members where id = _member_id;
  if tm.id is null then return; end if;
  if tm.auth_user_id is null then
    select id into _uid from auth.users where lower(email) = lower(tm.email) and email_confirmed_at is not null limit 1;
    if _uid is null then return; end if;
    update public.team_members set auth_user_id = _uid where id = tm.id;
  else
    _uid := tm.auth_user_id;
  end if;
  delete from public.user_roles where user_id = _uid;
  insert into public.user_roles (user_id, role) values (_uid, tm.invited_role) on conflict do nothing;
end $$;

create or replace function public.sm_update_member_role(p_member_id int, p_role text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _mid int := public.sm_require_roles('{Admin}'); _r public.app_role;
begin
  begin _r := p_role::public.app_role; exception when others then
    raise exception 'Invalid role name.' using errcode = 'SM400'; end;
  if not exists (select 1 from public.team_members where id = p_member_id) then
    raise exception 'Team member not found.' using errcode = 'SM404';
  end if;
  update public.team_members set invited_role = _r where id = p_member_id;
  perform public.sm_link_member(p_member_id);
  perform public.sm_audit(_mid, 'UPDATE_ROLE', 'user', p_member_id::text, 'Assigned role ' || _r);
  return jsonb_build_object('success', true);
end $$;

create or replace function public.sm_add_team_member(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _mid int := public.sm_require_roles('{Admin}');
  _email text := lower(trim(coalesce(p->>'email', '')));
  _name text := trim(coalesce(p->>'fullName', ''));
  _r public.app_role; _id int;
begin
  if _email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or _name = '' then
    raise exception 'A valid email and full name are required.' using errcode = 'SM400';
  end if;
  begin _r := coalesce(p->>'roleName', 'Inventory Manager')::public.app_role; exception when others then
    raise exception 'Invalid role name.' using errcode = 'SM400'; end;
  if exists (select 1 from public.team_members where lower(email) = _email) then
    raise exception 'A team member with this email already exists.' using errcode = 'SM409';
  end if;
  insert into public.team_members (full_name, email, department, invited_role)
  values (_name, _email, coalesce(nullif(trim(p->>'department'), ''), 'Operations'), _r)
  returning id into _id;
  perform public.sm_link_member(_id);
  perform public.sm_audit(_mid, 'ADD_TEAM_MEMBER', 'user', _id::text, format('Added %s as %s', _email, _r));
  return jsonb_build_object('id', _id);
end $$;

-- Link a confirmed sign-in to its team-list entry (team-list-only sign-up)
create or replace function public.sm_handle_auth_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare _member int;
begin
  if new.email_confirmed_at is null then return new; end if;
  select id into _member from public.team_members where lower(email) = lower(new.email) and (auth_user_id is null or auth_user_id = new.id) limit 1;
  if _member is not null then
    update public.team_members set auth_user_id = new.id where id = _member;
    perform public.sm_link_member(_member);
  end if;
  return new;
end $$;

create trigger on_auth_user_confirmed
  after insert or update of email_confirmed_at on auth.users
  for each row execute function public.sm_handle_auth_user();

-- Execute rights: only signed-in callers; helpers stay internal
revoke execute on function public.sm_require_roles(public.app_role[]) from public, anon, authenticated;
revoke execute on function public.sm_member_email(int) from public, anon, authenticated;
revoke execute on function public.sm_audit(int, text, text, text, text) from public, anon, authenticated;
revoke execute on function public.sm_link_member(int) from public, anon, authenticated;
revoke execute on function public.sm_handle_auth_user() from public, anon, authenticated;

revoke execute on function public.sm_me() from public, anon;
revoke execute on function public.sm_log_login() from public, anon;
revoke execute on function public.sm_create_material(jsonb) from public, anon;
revoke execute on function public.sm_update_material(int, jsonb) from public, anon;
revoke execute on function public.sm_delete_material(int) from public, anon;
revoke execute on function public.sm_import_materials(jsonb, date) from public, anon;
revoke execute on function public.sm_record_stock_movement(jsonb) from public, anon;
revoke execute on function public.sm_create_purchase_order(jsonb) from public, anon;
revoke execute on function public.sm_update_po_status(int, text) from public, anon;
revoke execute on function public.sm_log_compatibility(jsonb) from public, anon;
revoke execute on function public.sm_create_recovery(jsonb) from public, anon;
revoke execute on function public.sm_recovery_decision(int, jsonb) from public, anon;
revoke execute on function public.sm_execute_recovery(int, jsonb) from public, anon;
revoke execute on function public.sm_mark_notification_read(int) from public, anon;
revoke execute on function public.sm_mark_all_notifications_read() from public, anon;
revoke execute on function public.sm_log_copilot(text, text, jsonb) from public, anon;
revoke execute on function public.sm_update_member_role(int, text) from public, anon;
revoke execute on function public.sm_add_team_member(jsonb) from public, anon;

grant execute on function public.sm_me(), public.sm_log_login(), public.sm_create_material(jsonb),
  public.sm_update_material(int, jsonb), public.sm_delete_material(int), public.sm_import_materials(jsonb, date),
  public.sm_record_stock_movement(jsonb), public.sm_create_purchase_order(jsonb), public.sm_update_po_status(int, text),
  public.sm_log_compatibility(jsonb), public.sm_create_recovery(jsonb), public.sm_recovery_decision(int, jsonb),
  public.sm_execute_recovery(int, jsonb), public.sm_mark_notification_read(int), public.sm_mark_all_notifications_read(),
  public.sm_log_copilot(text, text, jsonb), public.sm_update_member_role(int, text), public.sm_add_team_member(jsonb)
  to authenticated;
