-- StockMind data foundation: batch-level stock balances, paired transfers, richer movements,
-- per-warehouse monthly history and source flags on every domain table.

-- ===== Source flags on tables that had none =====
alter table public.warehouses add column is_synthetic boolean not null default false;
alter table public.suppliers add column is_synthetic boolean not null default false;
alter table public.production_orders add column is_synthetic boolean not null default false;
alter table public.bom_items add column is_synthetic boolean not null default false;
alter table public.purchase_orders add column is_synthetic boolean not null default false;
alter table public.purchase_order_items add column is_synthetic boolean not null default false;
alter table public.material_compatibility add column is_synthetic boolean not null default false;
alter table public.recovery_recommendations add column is_synthetic boolean not null default false;
alter table public.recovery_actions add column is_synthetic boolean not null default false;

update public.warehouses set is_synthetic = true where id is not null;
update public.suppliers set is_synthetic = true where id is not null;
update public.production_orders t set is_synthetic = true where t.id in
  (select (r->>'id')::int from public.dataset_baselines b, jsonb_array_elements(b.rows) r where b.table_name = 'production_orders');
update public.bom_items t set is_synthetic = true where t.id in
  (select (r->>'id')::int from public.dataset_baselines b, jsonb_array_elements(b.rows) r where b.table_name = 'bom_items');
update public.purchase_orders t set is_synthetic = true where t.id in
  (select (r->>'id')::int from public.dataset_baselines b, jsonb_array_elements(b.rows) r where b.table_name = 'purchase_orders');
update public.purchase_order_items t set is_synthetic = true where t.id in
  (select (r->>'id')::int from public.dataset_baselines b, jsonb_array_elements(b.rows) r where b.table_name = 'purchase_order_items');
update public.material_compatibility t set is_synthetic = true where t.id in
  (select (r->>'id')::int from public.dataset_baselines b, jsonb_array_elements(b.rows) r where b.table_name = 'material_compatibility');
update public.recovery_recommendations t set is_synthetic = true where t.id in
  (select (r->>'id')::int from public.dataset_baselines b, jsonb_array_elements(b.rows) r where b.table_name = 'recovery_recommendations');
update public.recovery_actions t set is_synthetic = true where t.id in
  (select (r->>'id')::int from public.dataset_baselines b, jsonb_array_elements(b.rows) r where b.table_name = 'recovery_actions');

-- ===== New columns on existing tables =====
alter table public.materials add column composition_json jsonb;
alter table public.bom_items add column issued_qty double precision not null default 0;
alter table public.purchase_orders add column order_date text;
alter table public.purchase_orders add column received_date text;

alter table public.stock_movements add column before_qty double precision;
alter table public.stock_movements add column after_qty double precision;
alter table public.stock_movements add column purchase_order_id integer references public.purchase_orders(id) on delete set null;
alter table public.stock_movements add column production_order_id integer references public.production_orders(id) on delete set null;
create index idx_movements_po on public.stock_movements(purchase_order_id);
create index idx_movements_prod on public.stock_movements(production_order_id);
alter table public.stock_movements drop constraint stock_movements_movement_type_check;
alter table public.stock_movements add constraint stock_movements_movement_type_check
  check (movement_type in ('IN','OUT','ADJUST','TRANSFER_IN','TRANSFER_OUT','RETURN','SCRAP'));

alter table public.buyer_restrictions add column material_id integer references public.materials(id) on delete cascade;
create index idx_buyer_restrictions_material on public.buyer_restrictions(material_id);
alter table public.buyer_restrictions drop constraint buyer_restrictions_rule_type_check;
alter table public.buyer_restrictions add constraint buyer_restrictions_rule_type_check
  check (rule_type in ('min_quality_grade','max_gsm_tolerance_pct','excluded_fiber','exact_colour_required',
                       'excluded_material','approved_buyers_only','shade_approval_required'));

-- Monthly history is now per material, warehouse and month.
alter table public.inventory_snapshots drop constraint inventory_snapshots_material_id_period_ym_key;
alter table public.inventory_snapshots add constraint inventory_snapshots_material_warehouse_period_key
  unique (material_id, warehouse_id, period_ym);

-- ===== Batch-level stock balances =====
create table public.inventory_balances (
  id serial primary key,
  material_id integer not null references public.materials(id) on delete cascade,
  warehouse_id integer not null references public.warehouses(id),
  batch_number text not null,
  available_qty double precision not null default 0,
  reserved_qty double precision not null default 0,
  unit_cost double precision not null default 0,
  uom varchar(10) not null,
  source text not null default 'factory' check (source in ('synthetic','factory')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint inventory_balances_key unique (material_id, warehouse_id, batch_number),
  constraint inventory_balances_available_nonneg check (available_qty >= 0),
  constraint inventory_balances_reserved_nonneg check (reserved_qty >= 0),
  constraint inventory_balances_reserved_within_available check (reserved_qty <= available_qty)
);
create index idx_inventory_balances_warehouse on public.inventory_balances(warehouse_id);
grant select on public.inventory_balances to authenticated;
grant all on public.inventory_balances to service_role;
alter table public.inventory_balances enable row level security;
create policy "Members read inventory balances" on public.inventory_balances for select to authenticated using ((select public.is_member()));

-- Opening balances are kept for reconciliation only; they are never added to current stock.
create table public.opening_balances (
  id serial primary key,
  material_id integer not null references public.materials(id) on delete cascade,
  warehouse_id integer not null references public.warehouses(id),
  batch_number text not null,
  balance_date text not null,
  opening_qty double precision not null,
  unit_cost double precision not null default 0,
  source text not null default 'factory' check (source in ('synthetic','factory')),
  created_at timestamptz not null default now(),
  constraint opening_balances_key unique (material_id, warehouse_id, batch_number)
);
create index idx_opening_balances_warehouse on public.opening_balances(warehouse_id);
grant select on public.opening_balances to authenticated;
grant all on public.opening_balances to service_role;
alter table public.opening_balances enable row level security;
create policy "Members read opening balances" on public.opening_balances for select to authenticated using ((select public.is_member()));

-- Keeps the ids used in imported files connected to the rows they became.
create table public.import_id_map (
  entity text not null,
  external_id text not null,
  internal_id integer not null,
  primary key (entity, external_id)
);
alter table public.import_id_map enable row level security;
revoke all on public.import_id_map from public, anon, authenticated;
grant all on public.import_id_map to service_role;

-- ===== Material totals are always the sum of the batch balances =====
create or replace function public.sm_sync_material_totals()
returns trigger language plpgsql security definer set search_path = public as $$
declare _ids int[];
begin
  if tg_op = 'DELETE' then _ids := array[old.material_id];
  elsif tg_op = 'UPDATE' and old.material_id <> new.material_id then _ids := array[old.material_id, new.material_id];
  else _ids := array[new.material_id];
  end if;
  update public.materials m set
    available_qty = coalesce((select round(sum(b.available_qty)::numeric, 6) from public.inventory_balances b where b.material_id = m.id), 0),
    reserved_qty = coalesce((select round(sum(b.reserved_qty)::numeric, 6) from public.inventory_balances b where b.material_id = m.id), 0),
    updated_at = now()
  where m.id = any(_ids);
  return null;
end $$;
create trigger inventory_balances_sync_totals
  after insert or delete or update of available_qty, reserved_qty, material_id on public.inventory_balances
  for each row execute function public.sm_sync_material_totals();

-- Existing stock becomes one balance row per material.
insert into public.inventory_balances (material_id, warehouse_id, batch_number, available_qty, reserved_qty, unit_cost, uom, source)
select m.id, m.warehouse_id, m.batch_number, m.available_qty, least(m.reserved_qty, m.available_qty), m.purchase_price, m.uom,
       case when m.is_synthetic then 'synthetic' else 'factory' end
from public.materials m;

-- ===== Movements keep the month's history and the last-movement date current =====
create or replace function public.sm_after_stock_movement()
returns trigger language plpgsql security definer set search_path = public as $$
declare _closing double precision; _value double precision; _consumed double precision := 0; _received double precision := 0;
begin
  if new.is_synthetic then return null; end if;
  update public.materials set last_movement_date = greatest(last_movement_date, new.movement_date), updated_at = now()
    where id = new.material_id;
  select coalesce(sum(available_qty), 0), coalesce(sum(available_qty * unit_cost), 0) into _closing, _value
    from public.inventory_balances where material_id = new.material_id and warehouse_id = new.warehouse_id;
  if new.movement_type in ('IN','RETURN') then _received := new.quantity;
  elsif new.movement_type = 'OUT' and new.reference_code not like 'REC-DISP-%' and new.reference_code not like 'REC-TRF-%' then _consumed := new.quantity;
  end if;
  insert into public.inventory_snapshots (material_id, warehouse_id, period_ym, closing_qty, consumed_qty, received_qty, snapshot_value, is_synthetic)
  values (new.material_id, new.warehouse_id, left(new.movement_date, 7), _closing, _consumed, _received, round(_value::numeric, 2), false)
  on conflict on constraint inventory_snapshots_material_warehouse_period_key do update set
    closing_qty = excluded.closing_qty,
    snapshot_value = excluded.snapshot_value,
    consumed_qty = public.inventory_snapshots.consumed_qty + excluded.consumed_qty,
    received_qty = public.inventory_snapshots.received_qty + excluded.received_qty;
  return null;
end $$;
create trigger stock_movements_after_insert
  after insert on public.stock_movements
  for each row execute function public.sm_after_stock_movement();

-- ===== Balance helpers (internal) =====
create or replace function public.sm_balance_add(
  _material int, _wh int, _batch text, _qty double precision, _unit_cost double precision, _source text,
  out before_qty double precision, out after_qty double precision)
language plpgsql security definer set search_path = public as $$
declare b record; m record;
begin
  select * into b from public.inventory_balances
    where material_id = _material and warehouse_id = _wh and batch_number = _batch for update;
  if b.id is null then
    select purchase_price, uom into m from public.materials where id = _material;
    before_qty := 0;
    after_qty := round(_qty::numeric, 6);
    insert into public.inventory_balances (material_id, warehouse_id, batch_number, available_qty, reserved_qty, unit_cost, uom, source)
    values (_material, _wh, _batch, after_qty, 0, coalesce(_unit_cost, m.purchase_price), m.uom, coalesce(_source, 'factory'));
  else
    before_qty := b.available_qty;
    after_qty := round((b.available_qty + _qty)::numeric, 6);
    update public.inventory_balances set available_qty = after_qty, updated_at = now() where id = b.id;
  end if;
end $$;

-- Takes free (unreserved) stock batch by batch, oldest batch first, and writes one movement per batch.
-- With a destination it also books the same quantity in, so the total does not change.
create or replace function public.sm_consume_stock(
  _material int, _wh int, _batch text, _qty double precision, _type text, _ref text, _notes text, _mid int, _date text,
  _po int, _prod int, _dest_wh int, _dest_material int)
returns int language plpgsql security definer set search_path = public as $$
declare b record; m record; d record; _left double precision := _qty; _take double precision; _after double precision;
  _free double precision; _avail double precision; _first int; _mov int; _same boolean := _dest_material is null or _dest_material = _material;
begin
  select sku, uom into m from public.materials where id = _material;
  select coalesce(sum(available_qty - reserved_qty), 0), coalesce(sum(available_qty), 0) into _free, _avail
    from public.inventory_balances
    where material_id = _material and (_wh is null or warehouse_id = _wh) and (_batch is null or batch_number = _batch);
  if _qty > _free + 1e-9 then
    raise exception 'Insufficient free stock for %. Free: % % (available % less reserved %), requested: % %. Negative stock is blocked and reserved stock cannot be issued.',
      m.sku, round(_free::numeric, 3), m.uom, round(_avail::numeric, 3), round((_avail - _free)::numeric, 3), _qty, m.uom using errcode = 'SM400';
  end if;
  for b in select * from public.inventory_balances
           where material_id = _material and (_wh is null or warehouse_id = _wh) and (_batch is null or batch_number = _batch)
             and available_qty - reserved_qty > 0
           order by batch_number, id for update loop
    exit when _left <= 1e-9;
    _take := least(b.available_qty - b.reserved_qty, _left);
    _after := round((b.available_qty - _take)::numeric, 6);
    update public.inventory_balances set available_qty = _after, updated_at = now() where id = b.id;
    insert into public.stock_movements (material_id, warehouse_id, movement_type, quantity, reference_code, batch_number, notes,
      performed_by, movement_date, is_synthetic, before_qty, after_qty, purchase_order_id, production_order_id)
    values (_material, b.warehouse_id, _type, _take, _ref, b.batch_number, coalesce(_notes, ''), _mid, _date, false, b.available_qty, _after, _po, _prod)
    returning id into _mov;
    _first := coalesce(_first, _mov);
    if _dest_wh is not null then
      select * into d from public.sm_balance_add(coalesce(_dest_material, _material), _dest_wh, b.batch_number, _take,
        case when _same then b.unit_cost end, case when _same then b.source end);
      insert into public.stock_movements (material_id, warehouse_id, movement_type, quantity, reference_code, batch_number, notes,
        performed_by, movement_date, is_synthetic, before_qty, after_qty)
      values (coalesce(_dest_material, _material), _dest_wh, 'TRANSFER_IN', _take, _ref, b.batch_number,
        'Received transfer from ' || (select code from public.warehouses where id = b.warehouse_id), _mid, _date, false, d.before_qty, d.after_qty);
    end if;
    _left := _left - _take;
  end loop;
  if _left > 1e-6 then
    raise exception 'Insufficient free stock for %. Negative stock is blocked and reserved stock cannot be issued.', m.sku using errcode = 'SM400';
  end if;
  return _first;
end $$;

revoke execute on function public.sm_sync_material_totals() from public, anon, authenticated;
revoke execute on function public.sm_after_stock_movement() from public, anon, authenticated;
revoke execute on function public.sm_balance_add(int, int, text, double precision, double precision, text) from public, anon, authenticated;
revoke execute on function public.sm_consume_stock(int, int, text, double precision, text, text, text, int, text, int, int, int, int) from public, anon, authenticated;

-- ===== Stock movements: IN, OUT, ADJUST, TRANSFER, RETURN, SCRAP =====
create or replace function public.sm_record_stock_movement(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _mid int := public.sm_require_roles('{Inventory Manager,Warehouse Manager}');
  _type text := upper(coalesce(p->>'movementType', ''));
  _qty double precision := (p->>'quantity')::double precision;
  _target int := nullif(p->>'targetWarehouseId', '')::int;
  _ref_date text := coalesce((p->>'referenceDate')::date, current_date)::text;
  _batch text := nullif(trim(coalesce(p->>'batchNumber', '')), '');
  _po int := nullif(p->>'purchaseOrderId', '')::int;
  _prod int := nullif(p->>'productionOrderId', '')::int;
  _notes text := trim(coalesce(p->>'notes', ''));
  m record; b record; r record; _wh int; _ref text; _mov int; _n int; _total double precision;
begin
  if _type = 'TRANSFER' then _type := 'TRANSFER_OUT'; end if;
  if p->>'materialId' is null or _type = '' or _qty is null or _qty < 0 or (_qty = 0 and _type <> 'ADJUST') then
    raise exception 'Valid materialId, movementType, and positive quantity are required.' using errcode = 'SM400';
  end if;
  if _type not in ('IN','OUT','ADJUST','TRANSFER_OUT','RETURN','SCRAP') then
    raise exception 'Invalid movement type.' using errcode = 'SM400';
  end if;
  select * into m from public.materials where id = (p->>'materialId')::int for update;
  if m.id is null then raise exception 'Material not found.' using errcode = 'SM404'; end if;
  _wh := coalesce(nullif(p->>'warehouseId', '')::int, m.warehouse_id);
  if not exists (select 1 from public.warehouses where id = _wh) then
    raise exception 'Warehouse not found.' using errcode = 'SM404';
  end if;
  _ref := coalesce(nullif(trim(p->>'referenceCode'), ''), 'MOV-' || right((extract(epoch from clock_timestamp()) * 1000)::bigint::text, 6));

  if _type in ('IN','RETURN') then
    _batch := coalesce(_batch, m.batch_number);
    select * into r from public.sm_balance_add(m.id, _wh, _batch, _qty, null, null);
    insert into public.stock_movements (material_id, warehouse_id, movement_type, quantity, reference_code, batch_number, notes,
      performed_by, movement_date, is_synthetic, before_qty, after_qty, purchase_order_id, production_order_id)
    values (m.id, _wh, _type, _qty, _ref, _batch, _notes, _mid, _ref_date, false, r.before_qty, r.after_qty, _po, _prod)
    returning id into _mov;
  elsif _type = 'ADJUST' then
    if _batch is null then
      select count(*) into _n from public.inventory_balances where material_id = m.id and warehouse_id = _wh;
      if _n > 1 then
        raise exception 'Choose the batch to adjust: % has % batches in this warehouse.', m.sku, _n using errcode = 'SM400';
      end if;
      select batch_number into _batch from public.inventory_balances where material_id = m.id and warehouse_id = _wh;
      _batch := coalesce(_batch, m.batch_number);
    end if;
    select * into b from public.inventory_balances
      where material_id = m.id and warehouse_id = _wh and batch_number = _batch for update;
    if b.id is null then
      if _qty = 0 then raise exception 'There is no stock of this batch to adjust.' using errcode = 'SM400'; end if;
      select * into r from public.sm_balance_add(m.id, _wh, _batch, _qty, null, null);
    else
      if _qty = b.available_qty then
        raise exception 'The counted quantity matches the recorded balance, so there is nothing to adjust.' using errcode = 'SM400';
      end if;
      if _qty < b.reserved_qty then
        raise exception 'A count of % is below the % % reserved on this batch. Release the reservation first.', _qty, b.reserved_qty, m.uom using errcode = 'SM400';
      end if;
      update public.inventory_balances set available_qty = _qty, updated_at = now() where id = b.id;
      select b.available_qty as before_qty, _qty as after_qty into r;
    end if;
    insert into public.stock_movements (material_id, warehouse_id, movement_type, quantity, reference_code, batch_number, notes,
      performed_by, movement_date, is_synthetic, before_qty, after_qty)
    values (m.id, _wh, 'ADJUST', abs(r.after_qty - r.before_qty), _ref, _batch, _notes, _mid, _ref_date, false, r.before_qty, r.after_qty)
    returning id into _mov;
  elsif _type in ('OUT','SCRAP') then
    _mov := public.sm_consume_stock(m.id, _wh, _batch, _qty, _type, _ref, _notes, _mid, _ref_date, _po, _prod, null, null);
  else
    if _target is null or not exists (select 1 from public.warehouses where id = _target) then
      raise exception 'Choose the destination warehouse for the transfer.' using errcode = 'SM400';
    end if;
    if _target = _wh then
      raise exception 'The destination warehouse must be different from the source.' using errcode = 'SM400';
    end if;
    _mov := public.sm_consume_stock(m.id, _wh, _batch, _qty, 'TRANSFER_OUT', _ref, _notes, _mid, _ref_date, null, null, _target, null);
  end if;

  select available_qty into _total from public.materials where id = m.id;
  perform public.sm_audit(_mid, 'STOCK_' || _type, 'material', m.id::text,
    format('%s %s %s for %s (Ref: %s). New total: %s %s.', _type, _qty, m.uom, m.sku, _ref, _total, m.uom));
  return jsonb_build_object('movementId', _mov, 'materialId', m.id);
end $$;

-- ===== Materials =====
create or replace function public.sm_create_material(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _mid int := public.sm_require_roles('{Inventory Manager,Warehouse Manager}');
  _avail double precision := greatest(0, coalesce((p->>'availableQty')::double precision, 0));
  _res double precision := greatest(0, coalesce((p->>'reservedQty')::double precision, 0));
  _ref date := coalesce((p->>'referenceDate')::date, current_date);
  _lot text := coalesce(nullif(trim(p->>'batchNumber'), ''), 'LOT-' || right((extract(epoch from clock_timestamp()) * 1000)::bigint::text, 6));
  _price double precision := greatest(0, coalesce((p->>'purchasePrice')::double precision, 0));
  _uom text := coalesce(nullif(p->>'uom', ''), 'kg');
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
    coalesce(nullif(p->>'qualityGrade', ''), 'A'), _uom,
    0, 0, (p->>'warehouseId')::int, (p->>'supplierId')::int, _price,
    coalesce(nullif(p->>'purchaseDate', ''), _ref::text), coalesce(nullif(p->>'lastMovementDate', ''), _ref::text),
    _lot, greatest(0, coalesce((p->>'minStockLevel')::double precision, 100)),
    greatest(1, coalesce((p->>'leadTimeDays')::int, 14)),
    nullif(p->>'shelfLifeDays', '')::int,
    case when jsonb_typeof(p->'seasonalPeakMonths') = 'array' then (p->'seasonalPeakMonths')::text else '[]' end,
    false)
  returning id into _id;
  if _avail > 0 then
    insert into public.inventory_balances (material_id, warehouse_id, batch_number, available_qty, reserved_qty, unit_cost, uom, source)
    values (_id, (p->>'warehouseId')::int, _lot, _avail, _res, _price, _uom, 'factory');
    insert into public.stock_movements (material_id, warehouse_id, movement_type, quantity, reference_code, batch_number, notes,
      performed_by, movement_date, is_synthetic, before_qty, after_qty)
    values (_id, (p->>'warehouseId')::int, 'IN', _avail, 'OPEN-' || _id, _lot, 'Opening stock on material creation', _mid, _ref::text, false, 0, _avail);
  end if;
  perform public.sm_audit(_mid, 'CREATE_MATERIAL', 'material', _id::text, 'Created SKU ' || trim(p->>'sku'));
  return jsonb_build_object('id', _id);
end $$;

create or replace function public.sm_update_material(p_id int, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare _mid int := public.sm_require_roles('{Inventory Manager,Warehouse Manager}'); m record; b record;
  _price double precision; _target double precision; _take double precision;
begin
  select * into m from public.materials where id = p_id for update;
  if m.id is null then raise exception 'Material not found.' using errcode = 'SM404'; end if;
  _price := coalesce((p->>'purchasePrice')::double precision, m.purchase_price);
  update public.materials set
    name = coalesce(p->>'name', m.name),
    composition = coalesce(p->>'composition', m.composition),
    color = coalesce(p->>'color', m.color),
    color_family = coalesce(p->>'colorFamily', m.color_family),
    gsm = coalesce((p->>'gsm')::double precision, m.gsm),
    width_inches = coalesce((p->>'widthInches')::double precision, m.width_inches),
    construction = coalesce(p->>'construction', m.construction),
    quality_grade = coalesce(p->>'qualityGrade', m.quality_grade),
    purchase_price = _price,
    min_stock_level = coalesce((p->>'minStockLevel')::double precision, m.min_stock_level),
    lead_time_days = coalesce((p->>'leadTimeDays')::int, m.lead_time_days),
    shrinkage_pct = coalesce(nullif(p->>'shrinkagePct', '')::double precision, m.shrinkage_pct),
    color_fastness_rating = coalesce(nullif(p->>'colorFastnessRating', '')::double precision, m.color_fastness_rating),
    updated_at = now()
  where id = p_id;
  -- A corrected price follows the batches that were valued at the old price.
  if _price <> m.purchase_price then
    update public.inventory_balances set unit_cost = _price, updated_at = now() where material_id = p_id and unit_cost = m.purchase_price;
  end if;
  -- A material-level reservation is held on the oldest batches first.
  if nullif(p->>'reservedQty', '') is not null then
    _target := least(m.available_qty, greatest(0, (p->>'reservedQty')::double precision));
    for b in select * from public.inventory_balances where material_id = p_id order by batch_number, id for update loop
      _take := least(b.available_qty, _target);
      if _take <> b.reserved_qty then
        update public.inventory_balances set reserved_qty = _take, updated_at = now() where id = b.id;
      end if;
      _target := _target - _take;
    end loop;
  end if;
  perform public.sm_audit(_mid, 'UPDATE_MATERIAL', 'material', p_id::text, 'Updated SKU ' || m.sku);
  return jsonb_build_object('id', p_id);
end $$;

create or replace function public.sm_import_materials(p_rows jsonb, p_reference_date date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _mid int := public.sm_require_roles('{Inventory Manager,Warehouse Manager}');
  r jsonb; _sku text; _name text; _cat int; _wh int; _sup int;
  _def_cat int; _def_wh int; _def_sup int; _inserted int := 0; _skipped text[] := '{}';
  _grade text; _uom text; _ref text := coalesce(p_reference_date, current_date)::text;
  _qty double precision; _price double precision; _lot text; _id int;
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
    _qty := greatest(0, coalesce(nullif(r->>'availableQty', '')::double precision, nullif(r->>'Available Qty', '')::double precision, nullif(r->>'quantity', '')::double precision, 0));
    _price := greatest(0, coalesce(nullif(r->>'purchasePrice', '')::double precision, nullif(r->>'Purchase Price', '')::double precision, 5));
    _lot := coalesce(nullif(r->>'batchNumber', ''), 'IMP-' || right((extract(epoch from clock_timestamp()) * 1000)::bigint::text, 5));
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
      _grade, _uom, 0, 0, coalesce(_wh, _def_wh), _def_sup, _price, _ref, _ref, _lot,
      greatest(0, coalesce(nullif(r->>'minStockLevel', '')::double precision, 100)),
      greatest(1, coalesce(nullif(r->>'leadTimeDays', '')::int, 14)),
      false)
    returning id into _id;
    if _qty > 0 then
      insert into public.inventory_balances (material_id, warehouse_id, batch_number, available_qty, reserved_qty, unit_cost, uom, source)
      values (_id, coalesce(_wh, _def_wh), _lot, _qty, 0, _price, _uom, 'factory');
    end if;
    _inserted := _inserted + 1;
  end loop;
  perform public.sm_audit(_mid, 'IMPORT_MATERIALS', 'material', 'bulk',
    format('Imported %s materials (%s skipped)', _inserted, coalesce(array_length(_skipped, 1), 0)));
  return jsonb_build_object('inserted', _inserted, 'skipped', to_jsonb(_skipped));
end $$;

-- ===== Purchase order receipt: stock goes into the PO's warehouse as its own batch =====
create or replace function public.sm_receive_po(p_id int, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _mid int := public.sm_require_roles('{Warehouse Manager,Inventory Manager}');
  po record; it record; r record; _date text := coalesce((p->>'referenceDate')::date, current_date)::text;
  _qty double precision; _total double precision := 0; _open int; _status text;
begin
  select * into po from public.purchase_orders where id = p_id for update;
  if po.id is null then raise exception 'Purchase order not found.' using errcode = 'SM404'; end if;
  if po.status not in ('Approved','Ordered','Partially Received') then
    raise exception 'Only an approved purchase order can be received (current status: %).', po.status using errcode = 'SM409';
  end if;
  for it in select i.* from public.purchase_order_items i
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
      select * into r from public.sm_balance_add(it.material_id, po.warehouse_id, po.po_number, _qty, it.unit_price, 'factory');
      insert into public.stock_movements (material_id, warehouse_id, movement_type, quantity, reference_code, batch_number, notes,
        performed_by, movement_date, is_synthetic, before_qty, after_qty, purchase_order_id)
      values (it.material_id, po.warehouse_id, 'IN', _qty, po.po_number, po.po_number, 'Goods received against ' || po.po_number,
        _mid, _date, false, r.before_qty, r.after_qty, po.id);
      _total := _total + _qty;
    end if;
  end loop;
  if _total <= 0 then raise exception 'Nothing to receive on this purchase order.' using errcode = 'SM400'; end if;
  select count(*) into _open from public.purchase_order_items where purchase_order_id = p_id and received_qty < ordered_qty;
  _status := case when _open = 0 then 'Received' else 'Partially Received' end;
  update public.purchase_orders set status = _status, received_date = case when _open = 0 then _date else received_date end where id = p_id;
  perform public.sm_audit(_mid, 'RECEIVE_PO', 'purchase_order', po.po_number, format('Received %s units; status %s', _total, _status));
  return jsonb_build_object('success', true, 'status', _status, 'receivedQty', _total);
end $$;

-- ===== Recovery execution: only free stock leaves, batch by batch =====
create or replace function public.sm_execute_recovery(p_id int, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _mid int := public.sm_require_roles('{Inventory Manager,Warehouse Manager}');
  rec record; m record; _qty double precision; _val double precision; _act int; _ref text;
  _date text := coalesce((p->>'referenceDate')::date, current_date)::text; _note text;
  _t_id int; _t_wh int; _new double precision;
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
  if _qty > m.available_qty - m.reserved_qty + 1e-9 then
    raise exception 'Only % % of % is free. Reserved stock cannot be recovered and negative stock is blocked.',
      greatest(0, m.available_qty - m.reserved_qty), m.uom, m.sku using errcode = 'SM400';
  end if;
  _ref := case when rec.strategy = 'Reuse in Production' then 'REC-REUSE-' when rec.strategy = 'Inter-Warehouse Transfer' then 'REC-TRF-' else 'REC-DISP-' end || p_id;
  _note := rec.strategy || coalesce(' -> ' || rec.target_reference, '');
  if rec.strategy = 'Inter-Warehouse Transfer' and rec.target_material_id is not null and rec.target_material_id <> m.id then
    select id, warehouse_id into _t_id, _t_wh from public.materials where id = rec.target_material_id for update;
  end if;
  if _t_id is not null then
    perform public.sm_consume_stock(m.id, null, null, _qty, 'TRANSFER_OUT', _ref, _note, _mid, _date, null, null, _t_wh, _t_id);
  else
    perform public.sm_consume_stock(m.id, null, null, _qty, 'OUT', _ref, _note, _mid, _date, null, null, null, null);
  end if;
  update public.recovery_recommendations set approval_status = 'Executed', updated_at = now() where id = p_id;
  insert into public.recovery_actions (recommendation_id, action_type, actual_recovered_qty, realized_net_value, executed_by, outcome_notes)
  values (p_id, rec.strategy || ' Executed', _qty, _val, _mid, coalesce(nullif(p->>'outcomeNotes', ''), 'Realized recovery recorded'))
  returning id into _act;
  insert into public.financial_records (record_type, reference_id, material_id, amount, is_realized, description)
  values (rec.strategy, _act, rec.material_id, _val, true, format('Realized recovery via %s (%s units)', rec.strategy, _qty));
  perform public.sm_audit(_mid, 'EXECUTE_RECOVERY', 'recovery_recommendation', p_id::text,
    format('Executed recovery #%s: %s units, realized net value $%s', p_id, _qty, to_char(_val, 'FM999999990.00')));
  select available_qty into _new from public.materials where id = m.id;
  return jsonb_build_object('success', true, 'actionId', _act, 'newAvailableQty', _new);
end $$;

-- ===== Views =====
drop view public.v_materials;
create view public.v_materials with (security_invoker = on) as
  select m.*, c.name as category_name, w.code as warehouse_code, w.name as warehouse_name, s.name as supplier_name,
         coalesce(b.stock_value, 0)::double precision as stock_value,
         coalesce(b.batch_count, 0)::int as batch_count,
         coalesce(b.warehouse_count, 0)::int as warehouse_count
  from public.materials m
  join public.material_categories c on c.id = m.category_id
  join public.warehouses w on w.id = m.warehouse_id
  join public.suppliers s on s.id = m.supplier_id
  left join (select material_id, sum(available_qty * unit_cost) as stock_value, count(*) as batch_count,
                    count(distinct warehouse_id) as warehouse_count
             from public.inventory_balances group by material_id) b on b.material_id = m.id;

drop view public.v_warehouses;
create view public.v_warehouses with (security_invoker = on) as
  select w.*, coalesce(b.sku_count, 0)::int as sku_count, coalesce(b.total_value, 0)::double precision as total_value
  from public.warehouses w
  left join (select warehouse_id, count(distinct material_id) as sku_count, sum(available_qty * unit_cost) as total_value
             from public.inventory_balances where available_qty > 0 group by warehouse_id) b on b.warehouse_id = w.id;

create view public.v_inventory_balances with (security_invoker = on) as
  select b.*, (b.available_qty - b.reserved_qty)::double precision as free_qty, m.sku, m.name as material_name,
         w.code as warehouse_code, w.name as warehouse_name
  from public.inventory_balances b
  join public.materials m on m.id = b.material_id
  join public.warehouses w on w.id = b.warehouse_id;

create view public.v_material_warehouse_stock with (security_invoker = on) as
  select b.material_id, b.warehouse_id, w.code as warehouse_code, w.name as warehouse_name,
         sum(b.available_qty)::double precision as available_qty, sum(b.reserved_qty)::double precision as reserved_qty,
         sum(b.available_qty * b.unit_cost)::double precision as stock_value, count(*)::int as batch_count
  from public.inventory_balances b join public.warehouses w on w.id = b.warehouse_id
  group by b.material_id, b.warehouse_id, w.code, w.name;

create view public.v_monthly_material_history with (security_invoker = on) as
  select material_id, period_ym, sum(consumed_qty)::double precision as consumed_qty, sum(received_qty)::double precision as received_qty,
         sum(closing_qty)::double precision as closing_qty, sum(snapshot_value)::double precision as snapshot_value
  from public.inventory_snapshots group by material_id, period_ym;

-- The date the synthetic sample runs to, used as the app's "today" while the sample is loaded.
create view public.v_dataset_dates with (security_invoker = on) as
  select (select max(movement_date) from public.stock_movements where is_synthetic) as synthetic_end_date,
         exists (select 1 from public.materials where is_synthetic) as has_synthetic_materials;

drop view public.v_stock_movements;
create view public.v_stock_movements with (security_invoker = on) as
  select sm.*, m.sku, m.name as material_name, m.uom, w.code as warehouse_code, w.name as warehouse_name,
         u.full_name as performed_by_name, po.po_number, pr.order_code as production_order_code
  from public.stock_movements sm
  join public.materials m on m.id = sm.material_id
  join public.warehouses w on w.id = sm.warehouse_id
  left join public.team_members u on u.id = sm.performed_by
  left join public.purchase_orders po on po.id = sm.purchase_order_id
  left join public.production_orders pr on pr.id = sm.production_order_id;

drop view public.v_bom_items;
create view public.v_bom_items with (security_invoker = on) as
  select b.*, m.sku, m.name as material_name, m.uom, m.composition, m.color, m.color_family,
         m.gsm, m.width_inches, m.construction, c.name as category_name,
         p.order_code, p.style_name, p.status as order_status, p.due_date, p.buyer_name
  from public.bom_items b
  join public.materials m on m.id = b.material_id
  join public.material_categories c on c.id = m.category_id
  join public.production_orders p on p.id = b.production_order_id;

drop view public.v_purchase_orders;
create view public.v_purchase_orders with (security_invoker = on) as
  select po.*, s.name as supplier_name, w.code as warehouse_code
  from public.purchase_orders po
  join public.suppliers s on s.id = po.supplier_id
  join public.warehouses w on w.id = po.warehouse_id;

grant select on public.v_materials, public.v_warehouses, public.v_inventory_balances, public.v_material_warehouse_stock,
  public.v_monthly_material_history, public.v_dataset_dates, public.v_stock_movements, public.v_bom_items, public.v_purchase_orders
  to authenticated, service_role;

comment on view public.v_real_monthly_consumption is 'DEPRECATED: monthly history is kept current in inventory_snapshots by the stock movement trigger';

-- ===== Sample-data baseline: recapture with the new columns and tables =====
delete from public.dataset_baselines where table_name is not null;
insert into public.dataset_baselines (table_name, load_order, rows) values
  ('materials', 1, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.materials t)),
  ('inventory_balances', 2, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.inventory_balances t)),
  ('opening_balances', 3, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.opening_balances t)),
  ('inventory_snapshots', 4, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.inventory_snapshots t)),
  ('production_orders', 5, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.production_orders t)),
  ('bom_items', 6, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.bom_items t)),
  ('purchase_orders', 7, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.purchase_orders t)),
  ('purchase_order_items', 8, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.purchase_order_items t)),
  ('stock_movements', 9, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.stock_movements t)),
  ('recovery_recommendations', 10, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.recovery_recommendations t)),
  ('recovery_actions', 11, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.recovery_actions t)),
  ('material_compatibility', 12, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.material_compatibility t)),
  ('financial_records', 13, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.financial_records t)),
  ('buyer_restrictions', 14, (select coalesce(jsonb_agg(to_jsonb(t) order by t.id), '[]'::jsonb) from public.buyer_restrictions t)),
  ('import_id_map', 15, (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from public.import_id_map t));

-- ===== Dataset reset: fixed statements only, now covering balances =====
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
  delete from public.stock_movements where id is not null;
  delete from public.purchase_order_items where id is not null;
  delete from public.purchase_orders where id is not null;
  delete from public.bom_items where id is not null;
  delete from public.production_orders where id is not null;
  delete from public.inventory_snapshots where id is not null;
  delete from public.inventory_balances where id is not null;
  delete from public.opening_balances where id is not null;
  delete from public.buyer_restrictions where id is not null;
  delete from public.materials where id is not null;
  delete from public.import_id_map where entity not in ('warehouse', 'supplier');

  if p_mode = 'restore_sample' then
    insert into public.materials select * from jsonb_populate_recordset(null::public.materials,
      (select b.rows from public.dataset_baselines b where b.table_name = 'materials'));
    insert into public.inventory_balances select * from jsonb_populate_recordset(null::public.inventory_balances,
      (select b.rows from public.dataset_baselines b where b.table_name = 'inventory_balances'));
    insert into public.opening_balances select * from jsonb_populate_recordset(null::public.opening_balances,
      (select b.rows from public.dataset_baselines b where b.table_name = 'opening_balances'));
    insert into public.inventory_snapshots select * from jsonb_populate_recordset(null::public.inventory_snapshots,
      (select b.rows from public.dataset_baselines b where b.table_name = 'inventory_snapshots'));
    insert into public.production_orders select * from jsonb_populate_recordset(null::public.production_orders,
      (select b.rows from public.dataset_baselines b where b.table_name = 'production_orders'));
    insert into public.bom_items select * from jsonb_populate_recordset(null::public.bom_items,
      (select b.rows from public.dataset_baselines b where b.table_name = 'bom_items'));
    insert into public.purchase_orders select * from jsonb_populate_recordset(null::public.purchase_orders,
      (select b.rows from public.dataset_baselines b where b.table_name = 'purchase_orders'));
    insert into public.purchase_order_items select * from jsonb_populate_recordset(null::public.purchase_order_items,
      (select b.rows from public.dataset_baselines b where b.table_name = 'purchase_order_items'));
    insert into public.stock_movements select * from jsonb_populate_recordset(null::public.stock_movements,
      (select b.rows from public.dataset_baselines b where b.table_name = 'stock_movements'));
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
    insert into public.import_id_map select * from jsonb_populate_recordset(null::public.import_id_map,
      (select b.rows from public.dataset_baselines b where b.table_name = 'import_id_map'))
      on conflict (entity, external_id) do nothing;
    select coalesce(sum(jsonb_array_length(b.rows)), 0)::int into _restored from public.dataset_baselines b where b.table_name <> 'import_id_map';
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
  perform setval(pg_get_serial_sequence('public.inventory_balances', 'id'), coalesce((select max(id) from public.inventory_balances), 1), exists (select 1 from public.inventory_balances));
  perform setval(pg_get_serial_sequence('public.opening_balances', 'id'), coalesce((select max(id) from public.opening_balances), 1), exists (select 1 from public.opening_balances));
  perform setval(pg_get_serial_sequence('public.buyer_restrictions', 'id'), coalesce((select max(id) from public.buyer_restrictions), 1), exists (select 1 from public.buyer_restrictions));
  perform setval(pg_get_serial_sequence('public.materials', 'id'), coalesce((select max(id) from public.materials), 1), exists (select 1 from public.materials));

  perform public.sm_audit(_mid, 'RESET_DATASET', 'dataset', p_mode,
    case when p_mode = 'restore_sample' then format('Restored the synthetic sample (%s rows); records entered since were removed.', _restored)
         else 'Cleared all materials, balances, movements, orders and recoveries for a factory import.' end);
  return jsonb_build_object('mode', p_mode, 'restoredRows', _restored);
end $$;
