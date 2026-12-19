-- StockMind AI schema on Lovable Cloud (ported from 001_initial_schema.sql)

create type public.app_role as enum ('Admin','Inventory Manager','Procurement Officer','Warehouse Manager','Production Planner');

create table public.roles (
  id serial primary key,
  name public.app_role not null unique,
  permissions_json text not null,
  description text not null
);


create table public.team_members (
  id serial primary key,
  full_name text not null,
  email text not null,
  department text not null default 'Operations',
  is_active boolean not null default true,
  invited_role public.app_role not null default 'Inventory Manager',
  auth_user_id uuid unique,
  created_at timestamptz not null default now()
);
create unique index team_members_email_lower_idx on public.team_members (lower(email));

create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.app_role not null,
  unique (user_id, role)
);
create index user_roles_user_id_idx on public.user_roles(user_id);

create table public.warehouses (
  id serial primary key,
  code varchar(50) not null unique,
  name text not null,
  location text not null,
  capacity_units double precision not null default 50000,
  manager_name text not null
);

create table public.suppliers (
  id serial primary key,
  code varchar(50) not null unique,
  name text not null,
  country text not null,
  avg_lead_time_days integer not null,
  on_time_rate double precision not null,
  contact_email text not null
);

create table public.material_categories (
  id serial primary key,
  name text not null unique,
  description text not null
);

create table public.materials (
  id serial primary key,
  sku varchar(100) not null unique,
  name text not null,
  category_id integer not null references public.material_categories(id),
  material_type text not null,
  composition text not null,
  color text not null,
  color_family text not null,
  gsm double precision not null default 0,
  width_inches double precision not null default 0,
  construction text not null,
  quality_grade varchar(1) not null check (quality_grade in ('A','B','C')),
  uom varchar(10) not null check (uom in ('kg','meters','cones','pcs')),
  available_qty double precision not null default 0 check (available_qty >= 0),
  reserved_qty double precision not null default 0 check (reserved_qty >= 0),
  warehouse_id integer not null references public.warehouses(id),
  supplier_id integer not null references public.suppliers(id),
  purchase_price double precision not null check (purchase_price >= 0),
  purchase_date text not null,
  last_movement_date text not null,
  batch_number text not null,
  min_stock_level double precision not null default 0,
  lead_time_days integer not null default 14,
  shelf_life_days integer,
  seasonal_peak_months text not null default '[]',
  is_synthetic boolean not null default true,
  updated_at timestamptz not null default now()
);
create index idx_materials_category on public.materials(category_id);
create index idx_materials_warehouse on public.materials(warehouse_id);
create index idx_materials_supplier on public.materials(supplier_id);

create table public.inventory_snapshots (
  id serial primary key,
  material_id integer not null references public.materials(id) on delete cascade,
  warehouse_id integer not null references public.warehouses(id),
  period_ym varchar(7) not null,
  closing_qty double precision not null,
  consumed_qty double precision not null,
  received_qty double precision not null,
  snapshot_value double precision not null,
  is_synthetic boolean not null default true,
  unique (material_id, period_ym)
);
create index idx_snapshots_warehouse on public.inventory_snapshots(warehouse_id);

create table public.stock_movements (
  id serial primary key,
  material_id integer not null references public.materials(id) on delete cascade,
  warehouse_id integer not null references public.warehouses(id),
  movement_type text not null check (movement_type in ('IN','OUT','ADJUST','TRANSFER_IN','TRANSFER_OUT')),
  quantity double precision not null,
  reference_code text not null,
  batch_number text not null,
  notes text not null default '',
  performed_by integer references public.team_members(id) on delete set null,
  movement_date text not null,
  is_synthetic boolean not null default false,
  created_at timestamptz not null default now()
);
create index idx_movements_mat_date on public.stock_movements(material_id, movement_date);
create index idx_movements_date on public.stock_movements(movement_date desc, id desc);
create index idx_movements_warehouse on public.stock_movements(warehouse_id);
create index idx_movements_performed_by on public.stock_movements(performed_by);

create table public.purchase_orders (
  id serial primary key,
  po_number text not null unique,
  supplier_id integer not null references public.suppliers(id),
  warehouse_id integer not null references public.warehouses(id),
  status text not null check (status in ('Draft','Pending Approval','Approved','Ordered','Received','Cancelled')),
  expected_delivery_date text not null,
  total_amount double precision not null default 0,
  created_by integer references public.team_members(id) on delete set null,
  approved_by integer references public.team_members(id) on delete set null,
  notes text not null default '',
  created_at timestamptz not null default now()
);
create index idx_po_supplier on public.purchase_orders(supplier_id);
create index idx_po_warehouse on public.purchase_orders(warehouse_id);
create index idx_po_created_by on public.purchase_orders(created_by);
create index idx_po_approved_by on public.purchase_orders(approved_by);

create table public.purchase_order_items (
  id serial primary key,
  purchase_order_id integer not null references public.purchase_orders(id) on delete cascade,
  material_id integer not null references public.materials(id),
  ordered_qty double precision not null,
  received_qty double precision not null default 0,
  unit_price double precision not null
);
create index idx_poi_po on public.purchase_order_items(purchase_order_id);
create index idx_poi_material on public.purchase_order_items(material_id);

create table public.production_orders (
  id serial primary key,
  order_code text not null unique,
  style_name text not null,
  buyer_name text not null,
  warehouse_id integer not null references public.warehouses(id),
  status text not null check (status in ('Planned','In Progress','Completed','Cancelled')),
  target_qty integer not null,
  due_date text not null,
  created_at timestamptz not null default now()
);
create index idx_prod_warehouse on public.production_orders(warehouse_id);

create table public.bom_items (
  id serial primary key,
  production_order_id integer not null references public.production_orders(id) on delete cascade,
  material_id integer not null references public.materials(id),
  required_qty double precision not null,
  allocated_qty double precision not null default 0
);
create index idx_bom_prod on public.bom_items(production_order_id);
create index idx_bom_material on public.bom_items(material_id);

create table public.material_compatibility (
  id serial primary key,
  source_material_id integer not null references public.materials(id),
  candidate_material_id integer not null references public.materials(id),
  similarity_score double precision not null,
  qc_status text not null check (qc_status in ('Pending QC','Approved','Rejected')),
  reviewed_by integer references public.team_members(id) on delete set null,
  notes text not null default '',
  created_at timestamptz not null default now()
);
create index idx_mc_source on public.material_compatibility(source_material_id);
create index idx_mc_candidate on public.material_compatibility(candidate_material_id);
create index idx_mc_reviewed_by on public.material_compatibility(reviewed_by);

create table public.demand_forecasts (
  id serial primary key,
  material_id integer not null references public.materials(id) on delete cascade,
  model_name text not null,
  model_version text not null,
  period_ym varchar(7) not null,
  forecast_qty double precision not null,
  lower_bound double precision not null,
  upper_bound double precision not null,
  wape_score double precision not null,
  generated_at timestamptz not null default now()
);
create index idx_df_material on public.demand_forecasts(material_id);

create table public.inventory_risk_assessments (
  id serial primary key,
  material_id integer not null references public.materials(id) on delete cascade,
  risk_category text not null,
  risk_score double precision not null,
  model_version text not null,
  explanation text not null,
  assessed_at timestamptz not null default now()
);
create index idx_ira_material on public.inventory_risk_assessments(material_id);

create table public.recovery_recommendations (
  id serial primary key,
  material_id integer not null references public.materials(id) on delete cascade,
  strategy text not null,
  recoverable_qty double precision not null,
  gross_estimated_value double precision not null,
  estimated_costs double precision not null,
  net_estimated_value double precision not null,
  value_type text not null,
  assumptions_json text not null,
  target_reference text,
  approval_status text not null default 'Pending Review' check (approval_status in ('Pending Review','Approved','Rejected','Modified','Executed')),
  approved_by integer references public.team_members(id) on delete set null,
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index idx_rr_material on public.recovery_recommendations(material_id);
create index idx_rr_approved_by on public.recovery_recommendations(approved_by);

create table public.recovery_actions (
  id serial primary key,
  recommendation_id integer not null references public.recovery_recommendations(id) on delete cascade,
  action_type text not null,
  actual_recovered_qty double precision not null,
  realized_net_value double precision not null,
  executed_by integer references public.team_members(id) on delete set null,
  outcome_notes text not null default '',
  executed_at timestamptz not null default now()
);
create index idx_ra_rec on public.recovery_actions(recommendation_id);
create index idx_ra_executed_by on public.recovery_actions(executed_by);

create table public.financial_records (
  id serial primary key,
  record_type text not null,
  reference_id integer,
  material_id integer references public.materials(id),
  amount double precision not null,
  is_realized boolean not null default false,
  description text not null,
  recorded_at timestamptz not null default now()
);
create index idx_fr_material on public.financial_records(material_id);

create table public.notifications (
  id serial primary key,
  severity text not null check (severity in ('critical','warning','info')),
  title text not null,
  message text not null,
  material_id integer references public.materials(id),
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);
create index idx_notif_material on public.notifications(material_id);

create table public.audit_logs (
  id serial primary key,
  user_id integer references public.team_members(id) on delete set null,
  user_email text not null,
  action text not null,
  entity_type text not null,
  entity_id text not null,
  details text not null,
  created_at timestamptz not null default now()
);
create index idx_audit_user on public.audit_logs(user_id);

create table public.ai_conversation_logs (
  id serial primary key,
  user_id integer references public.team_members(id) on delete set null,
  user_role text not null,
  query_text text not null,
  response_text text not null,
  citations_json text not null default '[]',
  created_at timestamptz not null default now()
);
create index idx_ai_user on public.ai_conversation_logs(user_id, id desc);

-- ===== Grants =====
grant select on public.roles, public.team_members, public.user_roles, public.warehouses, public.suppliers,
  public.material_categories, public.materials, public.inventory_snapshots, public.stock_movements,
  public.purchase_orders, public.purchase_order_items, public.production_orders, public.bom_items,
  public.material_compatibility, public.demand_forecasts, public.inventory_risk_assessments,
  public.recovery_recommendations, public.recovery_actions, public.financial_records, public.notifications,
  public.audit_logs, public.ai_conversation_logs to authenticated;
grant all on public.roles, public.team_members, public.user_roles, public.warehouses, public.suppliers,
  public.material_categories, public.materials, public.inventory_snapshots, public.stock_movements,
  public.purchase_orders, public.purchase_order_items, public.production_orders, public.bom_items,
  public.material_compatibility, public.demand_forecasts, public.inventory_risk_assessments,
  public.recovery_recommendations, public.recovery_actions, public.financial_records, public.notifications,
  public.audit_logs, public.ai_conversation_logs to service_role;

-- ===== Helper functions =====
create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = _user_id and role = _role)
$$;

create or replace function public.current_member_id()
returns integer language sql stable security definer set search_path = public as $$
  select id from public.team_members where auth_user_id = auth.uid() and is_active limit 1
$$;

create or replace function public.is_member()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.team_members tm join public.user_roles ur on ur.user_id = tm.auth_user_id
                 where tm.auth_user_id = auth.uid() and tm.is_active)
$$;

create or replace function public.current_app_role()
returns public.app_role language sql stable security definer set search_path = public as $$
  select ur.role from public.user_roles ur
  join public.team_members tm on tm.auth_user_id = ur.user_id and tm.is_active
  where ur.user_id = auth.uid()
  order by (ur.role = 'Admin') desc limit 1
$$;

revoke execute on function public.has_role(uuid, public.app_role) from public, anon;
revoke execute on function public.current_member_id() from public, anon;
revoke execute on function public.is_member() from public, anon;
revoke execute on function public.current_app_role() from public, anon;
grant execute on function public.has_role(uuid, public.app_role) to authenticated, service_role;
grant execute on function public.current_member_id() to authenticated, service_role;
grant execute on function public.is_member() to authenticated, service_role;
grant execute on function public.current_app_role() to authenticated, service_role;

-- ===== RLS =====
alter table public.roles enable row level security;
alter table public.team_members enable row level security;
alter table public.user_roles enable row level security;
alter table public.warehouses enable row level security;
alter table public.suppliers enable row level security;
alter table public.material_categories enable row level security;
alter table public.materials enable row level security;
alter table public.inventory_snapshots enable row level security;
alter table public.stock_movements enable row level security;
alter table public.purchase_orders enable row level security;
alter table public.purchase_order_items enable row level security;
alter table public.production_orders enable row level security;
alter table public.bom_items enable row level security;
alter table public.material_compatibility enable row level security;
alter table public.demand_forecasts enable row level security;
alter table public.inventory_risk_assessments enable row level security;
alter table public.recovery_recommendations enable row level security;
alter table public.recovery_actions enable row level security;
alter table public.financial_records enable row level security;
alter table public.notifications enable row level security;
alter table public.audit_logs enable row level security;
alter table public.ai_conversation_logs enable row level security;

create policy "Members read roles" on public.roles for select to authenticated using ((select public.is_member()));
create policy "Members read team" on public.team_members for select to authenticated using ((select public.is_member()) or auth_user_id = (select auth.uid()));
create policy "Users read own roles" on public.user_roles for select to authenticated using (user_id = (select auth.uid()) or (select public.has_role((select auth.uid()), 'Admin')));
create policy "Members read warehouses" on public.warehouses for select to authenticated using ((select public.is_member()));
create policy "Members read suppliers" on public.suppliers for select to authenticated using ((select public.is_member()));
create policy "Members read categories" on public.material_categories for select to authenticated using ((select public.is_member()));
create policy "Members read materials" on public.materials for select to authenticated using ((select public.is_member()));
create policy "Members read snapshots" on public.inventory_snapshots for select to authenticated using ((select public.is_member()));
create policy "Members read movements" on public.stock_movements for select to authenticated using ((select public.is_member()));
create policy "Members read purchase orders" on public.purchase_orders for select to authenticated using ((select public.is_member()));
create policy "Members read PO items" on public.purchase_order_items for select to authenticated using ((select public.is_member()));
create policy "Members read production orders" on public.production_orders for select to authenticated using ((select public.is_member()));
create policy "Members read BOM items" on public.bom_items for select to authenticated using ((select public.is_member()));
create policy "Members read compatibility" on public.material_compatibility for select to authenticated using ((select public.is_member()));
create policy "Members read forecasts" on public.demand_forecasts for select to authenticated using ((select public.is_member()));
create policy "Members read risk assessments" on public.inventory_risk_assessments for select to authenticated using ((select public.is_member()));
create policy "Members read recovery recs" on public.recovery_recommendations for select to authenticated using ((select public.is_member()));
create policy "Members read recovery actions" on public.recovery_actions for select to authenticated using ((select public.is_member()));
create policy "Members read financial records" on public.financial_records for select to authenticated using ((select public.is_member()));
create policy "Members read notifications" on public.notifications for select to authenticated using ((select public.is_member()));
create policy "Admins read audit logs" on public.audit_logs for select to authenticated using ((select public.is_member()) and (select public.has_role((select auth.uid()), 'Admin')));
create policy "Members read own copilot history" on public.ai_conversation_logs for select to authenticated using (user_id = (select public.current_member_id()));

-- ===== Read views (run as the caller, so RLS applies) =====
create view public.v_materials with (security_invoker = on) as
  select m.*, c.name as category_name, w.code as warehouse_code, w.name as warehouse_name, s.name as supplier_name
  from public.materials m
  join public.material_categories c on c.id = m.category_id
  join public.warehouses w on w.id = m.warehouse_id
  join public.suppliers s on s.id = m.supplier_id;

create view public.v_warehouses with (security_invoker = on) as
  select w.*, count(m.id)::int as sku_count, coalesce(sum(m.available_qty * m.purchase_price), 0)::double precision as total_value
  from public.warehouses w left join public.materials m on m.warehouse_id = w.id
  group by w.id;

create view public.v_stock_movements with (security_invoker = on) as
  select sm.*, m.sku, m.name as material_name, m.uom, w.code as warehouse_code, w.name as warehouse_name,
         u.full_name as performed_by_name
  from public.stock_movements sm
  join public.materials m on m.id = sm.material_id
  join public.warehouses w on w.id = sm.warehouse_id
  left join public.team_members u on u.id = sm.performed_by;

create view public.v_production_orders with (security_invoker = on) as
  select p.*, w.code as warehouse_code, w.name as warehouse_name
  from public.production_orders p join public.warehouses w on w.id = p.warehouse_id;

create view public.v_bom_items with (security_invoker = on) as
  select b.*, m.sku, m.name as material_name, m.uom, m.composition, m.color, m.color_family,
         m.gsm, m.width_inches, m.construction, c.name as category_name,
         p.order_code, p.style_name, p.status as order_status
  from public.bom_items b
  join public.materials m on m.id = b.material_id
  join public.material_categories c on c.id = m.category_id
  join public.production_orders p on p.id = b.production_order_id;

create view public.v_purchase_orders with (security_invoker = on) as
  select po.*, s.name as supplier_name, w.code as warehouse_code
  from public.purchase_orders po
  join public.suppliers s on s.id = po.supplier_id
  join public.warehouses w on w.id = po.warehouse_id;

create view public.v_purchase_order_items with (security_invoker = on) as
  select poi.*, m.sku, m.name as material_name, m.uom, po.status as po_status
  from public.purchase_order_items poi
  join public.materials m on m.id = poi.material_id
  join public.purchase_orders po on po.id = poi.purchase_order_id;

create view public.v_compatibility_approvals with (security_invoker = on) as
  select mc.*, s.sku as source_sku, s.name as source_name, c.sku as candidate_sku, c.name as candidate_name,
         u.full_name as reviewer_name
  from public.material_compatibility mc
  join public.materials s on s.id = mc.source_material_id
  join public.materials c on c.id = mc.candidate_material_id
  left join public.team_members u on u.id = mc.reviewed_by;

create view public.v_recovery_recommendations with (security_invoker = on) as
  select rr.*, m.sku, m.name as material_name, m.uom, m.quality_grade, m.warehouse_id, m.category_id,
         w.code as warehouse_code, w.name as warehouse_name, u.full_name as approved_by_name
  from public.recovery_recommendations rr
  join public.materials m on m.id = rr.material_id
  join public.warehouses w on w.id = m.warehouse_id
  left join public.team_members u on u.id = rr.approved_by;

create view public.v_recovery_actions with (security_invoker = on) as
  select ra.*, rr.material_id, m.sku, m.name as material_name, rr.strategy, m.warehouse_id, m.category_id,
         u.full_name as executed_by_name
  from public.recovery_actions ra
  join public.recovery_recommendations rr on rr.id = ra.recommendation_id
  join public.materials m on m.id = rr.material_id
  left join public.team_members u on u.id = ra.executed_by;

create view public.v_notifications with (security_invoker = on) as
  select n.*, m.sku from public.notifications n left join public.materials m on m.id = n.material_id;

create view public.v_team_members with (security_invoker = on) as
  select tm.id, tm.full_name, tm.email, tm.department, tm.is_active, tm.created_at,
         coalesce((select ur.role from public.user_roles ur where ur.user_id = tm.auth_user_id order by (ur.role = 'Admin') desc limit 1), tm.invited_role) as role,
         (tm.auth_user_id is not null) as has_account
  from public.team_members tm;

grant select on public.v_materials, public.v_warehouses, public.v_stock_movements, public.v_production_orders,
  public.v_bom_items, public.v_purchase_orders, public.v_purchase_order_items, public.v_compatibility_approvals,
  public.v_recovery_recommendations, public.v_recovery_actions, public.v_notifications, public.v_team_members
  to authenticated, service_role;
-- StockMind AI synthetic seed (generated from server/seed.ts)
insert into public.roles (id, name, permissions_json, description) values
(1, 'Admin', '["*"]', 'Full platform governance, user management, and financial approvals'),
(2, 'Inventory Manager', '["inventory:write","risk:read","recovery:approve","forecast:read","reports:export"]', 'Oversees stock health, dead-stock risk, and recovery approvals'),
(3, 'Procurement Officer', '["po:write","suppliers:write","forecast:read","inventory:read"]', 'Manages supplier lead times, reorder approvals, and purchase orders'),
(4, 'Warehouse Manager', '["movements:write","inventory:write","transfer:execute"]', 'Executes stock-in, stock-out, lot tracking, and warehouse transfers'),
(5, 'Production Planner', '["bom:read","matching:write","forecast:read","recovery:propose"]', 'Plans production BOMs and reviews compatible substitute fabrics');
select setval(pg_get_serial_sequence('public.roles', 'id'), (select max(id) from public.roles));
insert into public.team_members (id, full_name, email, department, is_active, invited_role, created_at) values
(1, 'Tariq Hasan', 'admin@stockmind.ai', 'Executive Operations', true, 'Admin', '2026-12-16T12:36:46.447Z'),
(2, 'Nadia Rahman', 'inventory@stockmind.ai', 'Inventory Intelligence', true, 'Inventory Manager', '2026-12-16T12:36:46.447Z'),
(3, 'Kamrul Islam', 'procurement@stockmind.ai', 'Global Sourcing', true, 'Procurement Officer', '2026-12-16T12:36:46.447Z'),
(4, 'Farhana Akter', 'warehouse@stockmind.ai', 'Dhaka Hub Logistics', true, 'Warehouse Manager', '2026-12-16T12:36:46.447Z'),
(5, 'Sajjad Mahmud', 'planner@stockmind.ai', 'Knitwear Planning', true, 'Production Planner', '2026-12-16T12:36:46.447Z');
select setval(pg_get_serial_sequence('public.team_members', 'id'), (select max(id) from public.team_members));
insert into public.warehouses (id, code, name, location, capacity_units, manager_name) values
(1, 'WH-DHK-01', 'Dhaka Knit Main Hub', 'Tejgaon Industrial Area, Dhaka', 120000, 'Farhana Akter'),
(2, 'WH-GAZ-02', 'Gazipur Dyeing & Finishing Store', 'Konabari, Gazipur', 95000, 'Rafiq Chowdhury'),
(3, 'WH-NAR-03', 'Narayanganj Sewing Unit Store', 'Fatullah, Narayanganj', 75000, 'Mizanur Rahman'),
(4, 'WH-CTG-04', 'Chattogram Export Buffer', 'CEPZ Zone, Chattogram', 60000, 'Shafiqul Alam');
select setval(pg_get_serial_sequence('public.warehouses', 'id'), (select max(id) from public.warehouses));
insert into public.suppliers (id, code, name, country, avg_lead_time_days, on_time_rate, contact_email) values
(1, 'SUP-APX', 'Apex Textile Mills Ltd.', 'Bangladesh', 14, 0.94, 'sourcing@apextextiles.example'),
(2, 'SUP-SQC', 'Square Knit Composite', 'Bangladesh', 18, 0.91, 'orders@squareknit.example'),
(3, 'SUP-SHN', 'Shanghai Specialty Fibers', 'China', 32, 0.84, 'export@shanghaifibers.example'),
(4, 'SUP-YKK', 'Pacific Trim & Fasteners', 'Vietnam', 21, 0.89, 'sales@pacifictrim.example'),
(5, 'SUP-IND', 'Surat Dyed Yarns Co.', 'India', 26, 0.87, 'dispatch@suratdyed.example');
select setval(pg_get_serial_sequence('public.suppliers', 'id'), (select max(id) from public.suppliers));
insert into public.material_categories (id, name, description) values
(1, 'Knitted Fabrics', 'Single jersey, pique, rib, interlock, and French terry knit rolls'),
(2, 'Woven Fabrics', 'Twill, poplin, denim, and canvas woven textiles'),
(3, 'Spinning Yarns', 'Combed cotton, CVC, melange, and elastane yarn cones'),
(4, 'Trims & Accessories', 'Zippers, buttons, woven labels, drawcords, and elastic bands'),
(5, 'Dyeing Auxiliaries', 'Reactive dyes, softeners, and enzyme finishing chemicals');
select setval(pg_get_serial_sequence('public.material_categories', 'id'), (select max(id) from public.material_categories));
insert into public.materials (id, sku, name, category_id, material_type, composition, color, color_family, gsm, width_inches, construction, quality_grade, uom, available_qty, reserved_qty, warehouse_id, supplier_id, purchase_price, purchase_date, last_movement_date, batch_number, min_stock_level, lead_time_days, shelf_life_days, seasonal_peak_months, is_synthetic, updated_at) values
(1, 'FAB-SJ-180-NVY', '100% Cotton Single Jersey 180 GSM Navy', 1, 'Single Jersey', '100% Combed Cotton', 'Navy Blue', 'Blue', 180, 72, 'Single Jersey', 'A', 'kg', 2450, 850, 1, 1, 5.9, '2026-09-12', '2026-11-15', 'LOT-2609-SJ1', 800, 14, null, '[10,11,12]', true, '2026-12-16T12:36:46.447Z'),
(2, 'FAB-SJ-160-WHT', 'Combed Cotton Single Jersey 160 GSM Optic White', 1, 'Single Jersey', '100% Combed Cotton', 'Optic White', 'White', 160, 72, 'Single Jersey', 'A', 'kg', 1920, 600, 1, 1, 5.4, '2026-09-28', '2026-11-14', 'LOT-2609-W04', 700, 14, null, '[3,4,5]', true, '2026-12-16T12:36:46.447Z'),
(3, 'FAB-FT-280-HGR', 'CVC French Terry 280 GSM Heather Grey', 1, 'French Terry', '80% Cotton 20% Polyester', 'Heather Grey', 'Grey', 280, 70, 'French Terry', 'A', 'kg', 1650, 700, 3, 2, 6.4, '2026-10-04', '2026-11-16', 'LOT-2610-FT2', 650, 18, null, '[9,10,11,12]', true, '2026-12-16T12:36:46.447Z'),
(4, 'FAB-PQ-220-BLK', 'Lacoste Pique 220 GSM Jet Black', 1, 'Pique', '100% Combed Cotton', 'Jet Black', 'Black', 220, 72, 'Pique Knit', 'A', 'kg', 1480, 400, 1, 2, 6.1, '2026-10-01', '2026-11-12', 'LOT-2610-PQ8', 500, 18, null, '[4,5,6]', true, '2026-12-16T12:36:46.447Z'),
(5, 'FAB-RB-240-NVY', '1x1 Elastane Rib 240 GSM Navy Blue', 1, 'Rib 1x1', '95% Cotton 5% Elastane', 'Navy Blue', 'Blue', 240, 58, 'Rib 1x1', 'A', 'kg', 620, 210, 3, 1, 6.8, '2026-10-10', '2026-11-15', 'LOT-2610-RB1', 240, 14, null, '[10,11]', true, '2026-12-16T12:36:46.447Z'),
(6, 'FAB-FL-320-BLK', 'Brushed 3-End Fleece 320 GSM Jet Black', 1, 'Fleece', '80% Cotton 20% Polyester', 'Jet Black', 'Black', 320, 72, '3-End Fleece', 'A', 'kg', 290, 180, 3, 2, 7.25, '2026-10-18', '2026-11-16', 'LOT-2610-FL9', 550, 21, null, '[10,11,12]', true, '2026-12-16T12:36:46.447Z'),
(7, 'YRN-CC-30S-RAW', 'Combed Ring-Spun Cotton Yarn 30/1 Ne Raw', 3, 'Combed Yarn', '100% Combed Cotton', 'Raw Ecru', 'White', 0, 0, 'Ring Spun 30/1', 'A', 'cones', 410, 250, 1, 5, 4.3, '2026-10-20', '2026-11-16', 'LOT-2610-YR3', 900, 26, null, '[1,2,11,12]', true, '2026-12-16T12:36:46.447Z'),
(8, 'TRM-ZIP-NYL-BLK', 'YKK #5 Nylon Coil Zipper 22in Black', 4, 'Zipper', '100% Polyester Coil', 'Jet Black', 'Black', 0, 0, 'Coil #5', 'A', 'pcs', 1250, 900, 3, 4, 0.48, '2026-10-15', '2026-11-15', 'LOT-2610-ZP5', 2500, 21, null, '[10,11,12]', true, '2026-12-16T12:36:46.447Z'),
(9, 'FAB-IN-210-CHR', 'Double Knit Interlock 210 GSM Charcoal', 1, 'Interlock', '100% Combed Cotton', 'Charcoal', 'Grey', 210, 68, 'Interlock', 'A', 'kg', 340, 120, 1, 3, 6.6, '2026-09-29', '2026-11-14', 'LOT-2609-IN2', 500, 32, null, '[11,12]', true, '2026-12-16T12:36:46.447Z'),
(10, 'FAB-SJ-185-SLT', '100% Cotton Single Jersey 185 GSM Slate Blue', 1, 'Single Jersey', '100% Combed Cotton', 'Slate Blue', 'Blue', 185, 72, 'Single Jersey', 'A', 'kg', 1850, 0, 2, 1, 5.75, '2025-11-12', '2026-02-18', 'LOT-2511-SL8', 150, 14, null, '[5,6]', true, '2026-12-16T12:36:46.447Z'),
(11, 'FAB-SJ-175-MDN', 'Combed Cotton Single Jersey 175 GSM Midnight Blue', 1, 'Single Jersey', '100% Combed Cotton', 'Midnight Blue', 'Blue', 175, 70, 'Single Jersey', 'A', 'kg', 1420, 0, 4, 2, 5.65, '2025-12-03', '2026-03-04', 'LOT-2512-MD2', 150, 18, null, '[4,5]', true, '2026-12-16T12:36:46.447Z'),
(12, 'FAB-FT-275-ASH', 'CVC French Terry 275 GSM Ash Melange', 1, 'French Terry', '80% Cotton 20% Polyester', 'Ash Melange', 'Grey', 275, 68, 'French Terry', 'A', 'kg', 2100, 0, 2, 2, 6.2, '2025-10-20', '2026-02-09', 'LOT-2510-AS4', 200, 18, null, '[2,3]', true, '2026-12-16T12:36:46.447Z'),
(13, 'FAB-PQ-230-OLI', 'Honeycomb Pique 230 GSM Olive Drab', 1, 'Pique', '100% Combed Cotton', 'Olive Drab', 'Green', 230, 70, 'Pique Knit', 'B', 'kg', 1290, 0, 4, 1, 5.5, '2025-09-15', '2026-01-22', 'LOT-2509-OL7', 120, 14, null, '[4,5]', true, '2026-12-16T12:36:46.447Z'),
(14, 'FAB-WV-260-KHK', 'Cotton Twill Chino 260 GSM Khaki Sand', 2, 'Twill', '98% Cotton 2% Elastane', 'Khaki Sand', 'Beige', 260, 58, '3/1 Twill', 'A', 'meters', 4600, 0, 2, 3, 4.15, '2025-11-28', '2026-03-11', 'LOT-2511-KH9', 400, 32, null, '[3,4]', true, '2026-12-16T12:36:46.447Z'),
(15, 'FAB-FL-310-BRG', 'Brushed Fleece 310 GSM Deep Burgundy', 1, 'Fleece', '80% Cotton 20% Polyester', 'Deep Burgundy', 'Red', 310, 70, '3-End Fleece', 'B', 'kg', 1680, 0, 4, 2, 6.9, '2025-08-19', '2026-01-12', 'LOT-2508-BG3', 150, 21, null, '[1,2]', true, '2026-12-16T12:36:46.447Z'),
(16, 'DYE-RX-TURQ-01', 'Reactive Turquoise G-133 Dye Powder', 5, 'Reactive Dye', 'Reactive Phthalocyanine Dye', 'Turquoise', 'Blue', 0, 0, 'Granular Dye', 'A', 'kg', 420, 0, 2, 3, 14.5, '2025-07-10', '2026-02-25', 'LOT-2507-DY1', 40, 30, 540, '[4,5]', true, '2026-12-16T12:36:46.447Z'),
(17, 'YRN-ML-24S-GRY', 'Viscose Cotton Melange Yarn 24/1 Ne Grey', 3, 'Melange Yarn', '85% Cotton 15% Viscose', 'Grey Melange', 'Grey', 0, 0, 'Ring Spun 24/1', 'B', 'cones', 2200, 0, 1, 5, 4.6, '2025-10-05', '2026-03-19', 'LOT-2510-YM6', 200, 26, null, '[5,6]', true, '2026-12-16T12:36:46.447Z'),
(18, 'TRM-EL-38MM-WHT', 'Jacquard Waistband Elastic 38mm Off-White', 4, 'Elastic', '70% Polyester 30% Spandex', 'Off-White', 'White', 0, 0, 'Woven Elastic', 'C', 'meters', 8400, 0, 3, 4, 0.24, '2025-06-15', '2026-01-05', 'LOT-2506-EL2', 500, 21, 720, '[3,4]', true, '2026-12-16T12:36:46.447Z'),
(19, 'FAB-SJ-190-FST', '100% Cotton Single Jersey 190 GSM Forest Green', 1, 'Single Jersey', '100% Combed Cotton', 'Forest Green', 'Green', 190, 72, 'Single Jersey', 'A', 'kg', 1340, 480, 1, 1, 5.85, '2026-05-12', '2026-08-05', 'LOT-2605-FG1', 250, 14, null, '[11,12]', true, '2026-12-16T12:36:46.447Z'),
(20, 'FAB-WV-140-LBL', '100% Cotton Poplin Shirting 140 GSM Sky Blue', 2, 'Poplin', '100% Combed Cotton', 'Sky Blue', 'Blue', 140, 58, 'Plain Weave', 'A', 'meters', 3100, 200, 1, 3, 3.4, '2026-04-20', '2026-07-18', 'LOT-2604-PP5', 450, 32, null, '[2,3,4]', true, '2026-12-16T12:36:46.447Z'),
(21, 'FAB-RB-250-BLK', '2x2 Heavy Rib Cuff 250 GSM Jet Black', 1, 'Rib 2x2', '95% Cotton 5% Elastane', 'Jet Black', 'Black', 250, 56, 'Rib 2x2', 'A', 'kg', 980, 150, 2, 2, 6.75, '2026-06-11', '2026-09-02', 'LOT-2606-RB4', 180, 18, null, '[10,11,12]', true, '2026-12-16T12:36:46.447Z'),
(22, 'YRN-PLY-40S-WHT', 'Core-Spun Polyester Sewing Thread 40/2 White', 3, 'Sewing Thread', '100% Polyester', 'Optic White', 'White', 0, 0, '40/2 Spun', 'A', 'cones', 3400, 600, 3, 4, 1.85, '2026-08-14', '2026-11-11', 'LOT-2608-TH1', 800, 14, null, '[1,6,11]', true, '2026-12-16T12:36:46.447Z'),
(23, 'FAB-PQ-215-NVY', 'Micro Pique 215 GSM Navy Blue', 1, 'Pique', '100% Combed Cotton', 'Navy Blue', 'Blue', 215, 72, 'Pique Knit', 'A', 'kg', 1120, 100, 2, 1, 6.05, '2026-07-08', '2026-09-14', 'LOT-2607-PQ3', 220, 14, null, '[4,5,6]', true, '2026-12-16T12:36:46.447Z'),
(24, 'FAB-SJ-180-CHR', 'Organic Cotton Single Jersey 180 GSM Charcoal', 1, 'Single Jersey', '100% Organic Cotton', 'Charcoal', 'Grey', 180, 72, 'Single Jersey', 'A', 'kg', 1560, 300, 1, 1, 6.45, '2026-08-22', '2026-11-08', 'LOT-2608-OC7', 400, 14, null, '[9,10,11]', true, '2026-12-16T12:36:46.447Z'),
(25, 'TRM-LBL-SAT-BLK', 'Woven Satin Care Label Roll Black/Silver', 4, 'Label', '100% Recycled Polyester', 'Black', 'Black', 0, 0, 'Satin Woven', 'A', 'pcs', 42000, 12000, 3, 4, 0.04, '2026-07-20', '2026-11-01', 'LOT-2607-LB9', 10000, 21, null, '[10,11,12]', true, '2026-12-16T12:36:46.447Z'),
(26, 'DYE-SFT-SIL-02', 'Hydrophilic Silicone Softener Drum 120kg', 5, 'Finishing Softener', 'Amino Silicone Emulsion', 'Milky White', 'White', 0, 0, 'Liquid Emulsion', 'A', 'kg', 1440, 240, 2, 3, 3.95, '2026-08-05', '2026-11-10', 'LOT-2608-SF2', 360, 28, 365, '[10,11,12]', true, '2026-12-16T12:36:46.447Z');
select setval(pg_get_serial_sequence('public.materials', 'id'), (select max(id) from public.materials));
insert into public.inventory_snapshots (id, material_id, warehouse_id, period_ym, closing_qty, consumed_qty, received_qty, snapshot_value, is_synthetic) values
(1, 1, 1, '2026-11', 2450, 2216, 1884, 14455, true),
(2, 1, 1, '2026-10', 2782, 1789, 2057, 16413.8, true),
(3, 1, 1, '2026-09', 2514, 1634, 1389, 14832.6, true),
(4, 1, 1, '2026-08', 2759, 1267, 1457, 16278.1, true),
(5, 1, 1, '2026-07', 2569, 1342, 1141, 15157.1, true),
(6, 1, 1, '2026-06', 2770, 1206, 1387, 16343, true),
(7, 1, 1, '2026-05', 2589, 1431, 1216, 15275.1, true),
(8, 1, 1, '2026-04', 2804, 1123, 1291, 16543.6, true),
(9, 1, 1, '2026-03', 2636, 1337, 1136, 15552.4, true),
(10, 1, 1, '2026-02', 2837, 1038, 1194, 16738.3, true),
(11, 1, 1, '2026-01', 2681, 1040, 884, 15817.9, true),
(12, 1, 1, '2025-12', 2837, 1244, 1431, 16738.3, true),
(13, 1, 1, '2025-11', 2650, 1173, 997, 15635, true),
(14, 1, 1, '2025-10', 2826, 1221, 1404, 16673.4, true),
(15, 2, 1, '2026-11', 1920, 1135, 965, 10368, true),
(16, 2, 1, '2026-10', 2090, 1220, 1403, 11286, true),
(17, 2, 1, '2026-09', 1907, 1165, 990, 10297.8, true),
(18, 2, 1, '2026-08', 2082, 979, 1126, 11242.8, true),
(19, 2, 1, '2026-07', 1935, 1116, 949, 10449, true),
(20, 2, 1, '2026-06', 2102, 1065, 1225, 11350.8, true),
(21, 2, 1, '2026-05', 1942, 1374, 1168, 10486.8, true),
(22, 2, 1, '2026-04', 2148, 1359, 1563, 11599.2, true),
(23, 2, 1, '2026-03', 1944, 1306, 1110, 10497.6, true),
(24, 2, 1, '2026-02', 2140, 1090, 1254, 11556, true),
(25, 2, 1, '2026-01', 1976, 1116, 949, 10670.4, true),
(26, 2, 1, '2025-12', 2143, 1169, 1344, 11572.2, true),
(27, 2, 1, '2025-11', 1968, 1024, 870, 10627.2, true),
(28, 2, 1, '2025-10', 2122, 1183, 1360, 11458.8, true),
(29, 3, 3, '2026-11', 1650, 1582, 1345, 10560, true),
(30, 3, 3, '2026-10', 1887, 1324, 1523, 12076.8, true),
(31, 3, 3, '2026-09', 1688, 1516, 1289, 10803.2, true),
(32, 3, 3, '2026-08', 1915, 1033, 1188, 12256, true),
(33, 3, 3, '2026-07', 1760, 1144, 972, 11264, true),
(34, 3, 3, '2026-06', 1932, 953, 1096, 12364.8, true),
(35, 3, 3, '2026-05', 1789, 946, 804, 11449.6, true),
(36, 3, 3, '2026-04', 1931, 960, 1104, 12358.4, true),
(37, 3, 3, '2026-03', 1787, 963, 819, 11436.8, true),
(38, 3, 3, '2026-02', 1931, 950, 1093, 12358.4, true),
(39, 3, 3, '2026-01', 1788, 770, 655, 11443.2, true),
(40, 3, 3, '2025-12', 1903, 962, 1106, 12179.2, true),
(41, 3, 3, '2025-11', 1759, 945, 803, 11257.6, true),
(42, 3, 3, '2025-10', 1901, 1033, 1188, 12166.4, true),
(43, 4, 1, '2026-11', 1480, 873, 742, 9028, true),
(44, 4, 1, '2026-10', 1611, 840, 966, 9827.1, true),
(45, 4, 1, '2026-09', 1485, 792, 673, 9058.5, true),
(46, 4, 1, '2026-08', 1604, 888, 1021, 9784.4, true),
(47, 4, 1, '2026-07', 1471, 776, 660, 8973.1, true),
(48, 4, 1, '2026-06', 1587, 1153, 1326, 9680.7, true),
(49, 4, 1, '2026-05', 1414, 1131, 961, 8625.4, true),
(50, 4, 1, '2026-04', 1584, 1206, 1387, 9662.4, true),
(51, 4, 1, '2026-03', 1403, 887, 754, 8558.3, true),
(52, 4, 1, '2026-02', 1536, 761, 875, 9369.6, true),
(53, 4, 1, '2026-01', 1422, 886, 753, 8674.2, true),
(54, 4, 1, '2025-12', 1555, 891, 1025, 9485.5, true),
(55, 4, 1, '2025-11', 1421, 853, 725, 8668.1, true),
(56, 4, 1, '2025-10', 1549, 851, 979, 9448.9, true),
(57, 5, 3, '2026-11', 620, 450, 383, 4216, true),
(58, 5, 3, '2026-10', 687, 490, 564, 4671.6, true),
(59, 5, 3, '2026-09', 613, 326, 277, 4168.4, true),
(60, 5, 3, '2026-08', 662, 399, 459, 4501.6, true),
(61, 5, 3, '2026-07', 602, 388, 330, 4093.6, true),
(62, 5, 3, '2026-06', 660, 368, 423, 4488, true),
(63, 5, 3, '2026-05', 605, 372, 316, 4114, true),
(64, 5, 3, '2026-04', 661, 373, 429, 4494.8, true),
(65, 5, 3, '2026-03', 605, 321, 273, 4114, true),
(66, 5, 3, '2026-02', 653, 396, 455, 4440.4, true),
(67, 5, 3, '2026-01', 594, 338, 287, 4039.2, true),
(68, 5, 3, '2025-12', 645, 347, 399, 4386, true),
(69, 5, 3, '2025-11', 593, 508, 432, 4032.4, true),
(70, 5, 3, '2025-10', 669, 450, 518, 4549.2, true),
(71, 6, 3, '2026-11', 290, 994, 845, 2102.5, true),
(72, 6, 3, '2026-10', 439, 1218, 1401, 3182.75, true),
(73, 6, 3, '2026-09', 256, 887, 754, 1856, true),
(74, 6, 3, '2026-08', 389, 937, 1078, 2820.25, true),
(75, 6, 3, '2026-07', 248, 889, 756, 1798, true),
(76, 6, 3, '2026-06', 381, 844, 971, 2762.25, true),
(77, 6, 3, '2026-05', 254, 933, 793, 1841.5, true),
(78, 6, 3, '2026-04', 394, 890, 1023, 2856.5, true),
(79, 6, 3, '2026-03', 261, 927, 788, 1892.25, true),
(80, 6, 3, '2026-02', 400, 795, 914, 2900, true),
(81, 6, 3, '2026-01', 281, 780, 663, 2037.25, true),
(82, 6, 3, '2025-12', 398, 1160, 1334, 2885.5, true),
(83, 6, 3, '2025-11', 224, 1246, 1059, 1624, true),
(84, 6, 3, '2025-10', 411, 1181, 1358, 2979.75, true),
(85, 7, 1, '2026-11', 410, 1344, 1142, 1763, true),
(86, 7, 1, '2026-10', 612, 979, 1126, 2631.6, true),
(87, 7, 1, '2026-09', 465, 1009, 858, 1999.5, true),
(88, 7, 1, '2026-08', 616, 987, 1135, 2648.8, true),
(89, 7, 1, '2026-07', 468, 1169, 994, 2012.4, true),
(90, 7, 1, '2026-06', 643, 1150, 1323, 2764.9, true),
(91, 7, 1, '2026-05', 470, 1076, 915, 2021, true),
(92, 7, 1, '2026-04', 631, 1016, 1168, 2713.3, true),
(93, 7, 1, '2026-03', 479, 987, 839, 2059.7, true),
(94, 7, 1, '2026-02', 627, 1308, 1504, 2696.1, true),
(95, 7, 1, '2026-01', 431, 1290, 1097, 1853.3, true),
(96, 7, 1, '2025-12', 624, 1427, 1641, 2683.2, true),
(97, 7, 1, '2025-11', 410, 1299, 1104, 1763, true),
(98, 7, 1, '2025-10', 605, 1199, 1379, 2601.5, true),
(99, 8, 3, '2026-11', 1250, 4135, 3515, 600, true),
(100, 8, 3, '2026-10', 1870, 4364, 5019, 897.6, true),
(101, 8, 3, '2026-09', 1215, 2738, 2327, 583.2, true),
(102, 8, 3, '2026-08', 1626, 3217, 3700, 780.48, true),
(103, 8, 3, '2026-07', 1143, 2732, 2322, 548.64, true),
(104, 8, 3, '2026-06', 1553, 3299, 3794, 745.44, true),
(105, 8, 3, '2026-05', 1058, 2911, 2474, 507.84, true),
(106, 8, 3, '2026-04', 1495, 2817, 3240, 717.6, true),
(107, 8, 3, '2026-03', 1072, 2936, 2496, 514.56, true),
(108, 8, 3, '2026-02', 1512, 2927, 3366, 725.76, true),
(109, 8, 3, '2026-01', 1073, 3149, 2677, 515.04, true),
(110, 8, 3, '2025-12', 1545, 4126, 4745, 741.6, true),
(111, 8, 3, '2025-11', 926, 3786, 3218, 444.48, true),
(112, 8, 3, '2025-10', 1494, 3743, 4304, 717.12, true),
(113, 9, 1, '2026-11', 340, 905, 769, 2244, true),
(114, 9, 1, '2026-10', 476, 640, 736, 3141.6, true),
(115, 9, 1, '2026-09', 380, 576, 490, 2508, true),
(116, 9, 1, '2026-08', 466, 572, 658, 3075.6, true),
(117, 9, 1, '2026-07', 380, 692, 588, 2508, true),
(118, 9, 1, '2026-06', 484, 710, 816, 3194.4, true),
(119, 9, 1, '2026-05', 378, 614, 522, 2494.8, true),
(120, 9, 1, '2026-04', 470, 624, 718, 3102, true),
(121, 9, 1, '2026-03', 376, 577, 490, 2481.6, true),
(122, 9, 1, '2026-02', 463, 622, 715, 3055.8, true),
(123, 9, 1, '2026-01', 370, 648, 551, 2442, true),
(124, 9, 1, '2025-12', 467, 912, 1049, 3082.2, true),
(125, 9, 1, '2025-11', 330, 757, 643, 2178, true),
(126, 9, 1, '2025-10', 444, 707, 813, 2930.4, true),
(127, 10, 2, '2026-11', 1850, 0, 0, 10637.5, true),
(128, 10, 2, '2026-10', 1850, 0, 0, 10637.5, true),
(129, 10, 2, '2026-09', 1850, 0, 0, 10637.5, true),
(130, 10, 2, '2026-08', 1850, 0, 0, 10637.5, true),
(131, 10, 2, '2026-07', 1850, 0, 0, 10637.5, true),
(132, 10, 2, '2026-06', 1850, 0, 0, 10637.5, true),
(133, 10, 2, '2026-05', 1850, 0, 0, 10637.5, true),
(134, 10, 2, '2026-04', 1850, 0, 0, 10637.5, true),
(135, 10, 2, '2026-03', 1850, 25, 0, 10637.5, true),
(136, 10, 2, '2026-02', 1875, 25, 0, 10781.25, true),
(137, 10, 2, '2026-01', 1900, 135, 0, 10925, true),
(138, 10, 2, '2025-12', 2035, 145, 0, 11701.25, true),
(139, 10, 2, '2025-11', 2180, 175, 1665, 12535, true),
(140, 10, 2, '2025-10', 690, 149, 0, 3967.5, true),
(141, 11, 4, '2026-11', 1420, 0, 0, 8023, true),
(142, 11, 4, '2026-10', 1420, 0, 0, 8023, true),
(143, 11, 4, '2026-09', 1420, 0, 0, 8023, true),
(144, 11, 4, '2026-08', 1420, 0, 0, 8023, true),
(145, 11, 4, '2026-07', 1420, 0, 0, 8023, true),
(146, 11, 4, '2026-06', 1420, 0, 0, 8023, true),
(147, 11, 4, '2026-05', 1420, 0, 0, 8023, true),
(148, 11, 4, '2026-04', 1420, 0, 0, 8023, true),
(149, 11, 4, '2026-03', 1420, 18, 0, 8023, true),
(150, 11, 4, '2026-02', 1438, 18, 0, 8124.7, true),
(151, 11, 4, '2026-01', 1456, 129, 0, 8226.4, true),
(152, 11, 4, '2025-12', 1585, 100, 0, 8955.25, true),
(153, 11, 4, '2025-11', 1685, 105, 1278, 9520.25, true),
(154, 11, 4, '2025-10', 512, 122, 0, 2892.8, true),
(155, 12, 2, '2026-11', 2100, 0, 0, 13020, true),
(156, 12, 2, '2026-10', 2100, 0, 0, 13020, true),
(157, 12, 2, '2026-09', 2100, 0, 0, 13020, true),
(158, 12, 2, '2026-08', 2100, 0, 0, 13020, true),
(159, 12, 2, '2026-07', 2100, 0, 0, 13020, true),
(160, 12, 2, '2026-06', 2100, 0, 0, 13020, true),
(161, 12, 2, '2026-05', 2100, 0, 0, 13020, true),
(162, 12, 2, '2026-04', 2100, 0, 0, 13020, true),
(163, 12, 2, '2026-03', 2100, 30, 0, 13020, true),
(164, 12, 2, '2026-02', 2130, 30, 0, 13206, true),
(165, 12, 2, '2026-01', 2160, 203, 0, 13392, true),
(166, 12, 2, '2025-12', 2363, 185, 0, 14650.6, true),
(167, 12, 2, '2025-11', 2548, 197, 1890, 15797.6, true),
(168, 12, 2, '2025-10', 855, 201, 0, 5301, true),
(169, 13, 4, '2026-11', 1290, 0, 0, 7095, true),
(170, 13, 4, '2026-10', 1290, 0, 0, 7095, true),
(171, 13, 4, '2026-09', 1290, 0, 0, 7095, true),
(172, 13, 4, '2026-08', 1290, 0, 0, 7095, true),
(173, 13, 4, '2026-07', 1290, 0, 0, 7095, true),
(174, 13, 4, '2026-06', 1290, 0, 0, 7095, true),
(175, 13, 4, '2026-05', 1290, 0, 0, 7095, true),
(176, 13, 4, '2026-04', 1290, 0, 0, 7095, true),
(177, 13, 4, '2026-03', 1290, 15, 0, 7095, true),
(178, 13, 4, '2026-02', 1305, 15, 0, 7177.5, true),
(179, 13, 4, '2026-01', 1320, 85, 0, 7260, true),
(180, 13, 4, '2025-12', 1405, 73, 0, 7727.5, true),
(181, 13, 4, '2025-11', 1478, 92, 1161, 8129, true),
(182, 13, 4, '2025-10', 409, 85, 0, 2249.5, true),
(183, 14, 2, '2026-11', 4600, 20, 17, 19090, true),
(184, 14, 2, '2026-10', 4603, 23, 26, 19102.45, true),
(185, 14, 2, '2026-09', 4600, 42, 36, 19090, true),
(186, 14, 2, '2026-08', 4606, 54, 62, 19114.9, true),
(187, 14, 2, '2026-07', 4598, 64, 54, 19081.7, true),
(188, 14, 2, '2026-06', 4608, 80, 92, 19123.2, true),
(189, 14, 2, '2026-05', 4596, 92, 78, 19073.4, true),
(190, 14, 2, '2026-04', 4610, 97, 112, 19131.5, true),
(191, 14, 2, '2026-03', 4595, 103, 88, 19069.25, true),
(192, 14, 2, '2026-02', 4610, 117, 135, 19131.5, true),
(193, 14, 2, '2026-01', 4592, 122, 104, 19056.8, true),
(194, 14, 2, '2025-12', 4610, 100, 115, 19131.5, true),
(195, 14, 2, '2025-11', 4595, 116, 99, 19069.25, true),
(196, 14, 2, '2025-10', 4612, 105, 121, 19139.8, true),
(197, 15, 4, '2026-11', 1680, 0, 0, 11592, true),
(198, 15, 4, '2026-10', 1680, 0, 0, 11592, true),
(199, 15, 4, '2026-09', 1680, 0, 0, 11592, true),
(200, 15, 4, '2026-08', 1680, 0, 0, 11592, true);
insert into public.inventory_snapshots (id, material_id, warehouse_id, period_ym, closing_qty, consumed_qty, received_qty, snapshot_value, is_synthetic) values
(201, 15, 4, '2026-07', 1680, 0, 0, 11592, true),
(202, 15, 4, '2026-06', 1680, 0, 0, 11592, true),
(203, 15, 4, '2026-05', 1680, 0, 0, 11592, true),
(204, 15, 4, '2026-04', 1680, 0, 0, 11592, true),
(205, 15, 4, '2026-03', 1680, 12, 0, 11592, true),
(206, 15, 4, '2026-02', 1692, 12, 0, 11674.8, true),
(207, 15, 4, '2026-01', 1704, 68, 0, 11757.6, true),
(208, 15, 4, '2025-12', 1772, 82, 0, 12226.8, true),
(209, 15, 4, '2025-11', 1854, 74, 1512, 12792.6, true),
(210, 15, 4, '2025-10', 416, 68, 0, 2870.4, true),
(211, 16, 2, '2026-11', 420, 0, 0, 6090, true),
(212, 16, 2, '2026-10', 420, 0, 0, 6090, true),
(213, 16, 2, '2026-09', 420, 0, 0, 6090, true),
(214, 16, 2, '2026-08', 420, 0, 0, 6090, true),
(215, 16, 2, '2026-07', 420, 0, 0, 6090, true),
(216, 16, 2, '2026-06', 420, 0, 0, 6090, true),
(217, 16, 2, '2026-05', 420, 0, 0, 6090, true),
(218, 16, 2, '2026-04', 420, 0, 0, 6090, true),
(219, 16, 2, '2026-03', 420, 8, 0, 6090, true),
(220, 16, 2, '2026-02', 428, 8, 0, 6206, true),
(221, 16, 2, '2026-01', 436, 50, 0, 6322, true),
(222, 16, 2, '2025-12', 486, 57, 0, 7047, true),
(223, 16, 2, '2025-11', 543, 54, 378, 7873.5, true),
(224, 16, 2, '2025-10', 219, 56, 0, 3175.5, true),
(225, 17, 1, '2026-11', 2200, 11, 9, 10120, true),
(226, 17, 1, '2026-10', 2202, 14, 16, 10129.2, true),
(227, 17, 1, '2026-09', 2200, 21, 18, 10120, true),
(228, 17, 1, '2026-08', 2203, 28, 32, 10133.8, true),
(229, 17, 1, '2026-07', 2199, 35, 30, 10115.4, true),
(230, 17, 1, '2026-06', 2204, 44, 51, 10138.4, true),
(231, 17, 1, '2026-05', 2197, 48, 41, 10106.2, true),
(232, 17, 1, '2026-04', 2204, 61, 70, 10138.4, true),
(233, 17, 1, '2026-03', 2195, 72, 61, 10097, true),
(234, 17, 1, '2026-02', 2206, 71, 82, 10147.6, true),
(235, 17, 1, '2026-01', 2195, 72, 61, 10097, true),
(236, 17, 1, '2025-12', 2206, 57, 66, 10147.6, true),
(237, 17, 1, '2025-11', 2197, 69, 59, 10106.2, true),
(238, 17, 1, '2025-10', 2207, 71, 82, 10152.2, true),
(239, 18, 3, '2026-11', 8400, 0, 0, 2016, true),
(240, 18, 3, '2026-10', 8400, 0, 0, 2016, true),
(241, 18, 3, '2026-09', 8400, 0, 0, 2016, true),
(242, 18, 3, '2026-08', 8400, 0, 0, 2016, true),
(243, 18, 3, '2026-07', 8400, 0, 0, 2016, true),
(244, 18, 3, '2026-06', 8400, 0, 0, 2016, true),
(245, 18, 3, '2026-05', 8400, 0, 0, 2016, true),
(246, 18, 3, '2026-04', 8400, 0, 0, 2016, true),
(247, 18, 3, '2026-03', 8400, 90, 0, 2016, true),
(248, 18, 3, '2026-02', 8490, 90, 0, 2037.6, true),
(249, 18, 3, '2026-01', 8580, 580, 0, 2059.2, true),
(250, 18, 3, '2025-12', 9160, 544, 0, 2198.4, true),
(251, 18, 3, '2025-11', 9704, 515, 7560, 2328.96, true),
(252, 18, 3, '2025-10', 2659, 455, 0, 638.16, true),
(253, 19, 1, '2026-11', 1340, 78, 66, 7839, true),
(254, 19, 1, '2026-10', 1352, 60, 69, 7909.2, true),
(255, 19, 1, '2026-09', 1343, 84, 71, 7856.55, true),
(256, 19, 1, '2026-08', 1356, 87, 100, 7932.6, true),
(257, 19, 1, '2026-07', 1343, 101, 86, 7856.55, true),
(258, 19, 1, '2026-06', 1358, 99, 114, 7944.3, true),
(259, 19, 1, '2026-05', 1343, 118, 100, 7856.55, true),
(260, 19, 1, '2026-04', 1361, 137, 158, 7961.85, true),
(261, 19, 1, '2026-03', 1340, 154, 131, 7839, true),
(262, 19, 1, '2026-02', 1363, 159, 183, 7973.55, true),
(263, 19, 1, '2026-01', 1339, 164, 139, 7833.15, true),
(264, 19, 1, '2025-12', 1364, 233, 268, 7979.4, true),
(265, 19, 1, '2025-11', 1329, 247, 210, 7774.65, true),
(266, 19, 1, '2025-10', 1366, 206, 237, 7991.1, true),
(267, 20, 1, '2026-11', 3100, 62, 53, 10540, true),
(268, 20, 1, '2026-10', 3109, 67, 77, 10570.6, true),
(269, 20, 1, '2026-09', 3099, 109, 93, 10536.6, true),
(270, 20, 1, '2026-08', 3115, 155, 178, 10591, true),
(271, 20, 1, '2026-07', 3092, 175, 149, 10512.8, true),
(272, 20, 1, '2026-06', 3118, 196, 225, 10601.2, true),
(273, 20, 1, '2026-05', 3089, 217, 184, 10502.6, true),
(274, 20, 1, '2026-04', 3122, 263, 302, 10614.8, true),
(275, 20, 1, '2026-03', 3083, 347, 295, 10482.2, true),
(276, 20, 1, '2026-02', 3135, 303, 348, 10659, true),
(277, 20, 1, '2026-01', 3090, 320, 272, 10506, true),
(278, 20, 1, '2025-12', 3138, 344, 396, 10669.2, true),
(279, 20, 1, '2025-11', 3086, 303, 258, 10492.4, true),
(280, 20, 1, '2025-10', 3131, 291, 335, 10645.4, true),
(281, 21, 2, '2026-11', 980, 67, 57, 6615, true),
(282, 21, 2, '2026-10', 990, 75, 86, 6682.5, true),
(283, 21, 2, '2026-09', 979, 76, 65, 6608.25, true),
(284, 21, 2, '2026-08', 990, 76, 87, 6682.5, true),
(285, 21, 2, '2026-07', 979, 81, 69, 6608.25, true),
(286, 21, 2, '2026-06', 991, 103, 118, 6689.25, true),
(287, 21, 2, '2026-05', 976, 119, 101, 6588, true),
(288, 21, 2, '2026-04', 994, 121, 139, 6709.5, true),
(289, 21, 2, '2026-03', 976, 139, 118, 6588, true),
(290, 21, 2, '2026-02', 997, 145, 167, 6729.75, true),
(291, 21, 2, '2026-01', 975, 162, 138, 6581.25, true),
(292, 21, 2, '2025-12', 999, 221, 254, 6743.25, true),
(293, 21, 2, '2025-11', 966, 214, 182, 6520.5, true),
(294, 21, 2, '2025-10', 998, 217, 250, 6736.5, true),
(295, 22, 3, '2026-11', 3400, 1297, 1102, 6290, true),
(296, 22, 3, '2026-10', 3595, 789, 907, 6650.75, true),
(297, 22, 3, '2026-09', 3477, 998, 848, 6432.45, true),
(298, 22, 3, '2026-08', 3627, 991, 1140, 6709.95, true),
(299, 22, 3, '2026-07', 3478, 814, 692, 6434.3, true),
(300, 22, 3, '2026-06', 3600, 1055, 1213, 6660, true),
(301, 22, 3, '2026-05', 3442, 959, 815, 6367.7, true),
(302, 22, 3, '2026-04', 3586, 996, 1145, 6634.1, true),
(303, 22, 3, '2026-03', 3437, 849, 722, 6358.45, true),
(304, 22, 3, '2026-02', 3564, 810, 931, 6593.4, true),
(305, 22, 3, '2026-01', 3443, 1234, 1049, 6369.55, true),
(306, 22, 3, '2025-12', 3628, 887, 1020, 6711.8, true),
(307, 22, 3, '2025-11', 3495, 1166, 991, 6465.75, true),
(308, 22, 3, '2025-10', 3670, 801, 921, 6789.5, true),
(309, 23, 2, '2026-11', 1120, 46, 39, 6776, true),
(310, 23, 2, '2026-10', 1127, 65, 75, 6818.35, true),
(311, 23, 2, '2026-09', 1117, 65, 55, 6757.85, true),
(312, 23, 2, '2026-08', 1127, 74, 85, 6818.35, true),
(313, 23, 2, '2026-07', 1116, 81, 69, 6751.8, true),
(314, 23, 2, '2026-06', 1128, 141, 162, 6824.4, true),
(315, 23, 2, '2026-05', 1107, 139, 118, 6697.35, true),
(316, 23, 2, '2026-04', 1128, 158, 182, 6824.4, true),
(317, 23, 2, '2026-03', 1104, 127, 108, 6679.2, true),
(318, 23, 2, '2026-02', 1123, 132, 152, 6794.15, true),
(319, 23, 2, '2026-01', 1103, 140, 119, 6673.15, true),
(320, 23, 2, '2025-12', 1124, 165, 190, 6800.2, true),
(321, 23, 2, '2025-11', 1099, 148, 126, 6648.95, true),
(322, 23, 2, '2025-10', 1121, 177, 204, 6782.05, true),
(323, 24, 1, '2026-11', 1560, 803, 683, 10062, true),
(324, 24, 1, '2026-10', 1680, 822, 945, 10836, true),
(325, 24, 1, '2026-09', 1557, 711, 604, 10042.65, true),
(326, 24, 1, '2026-08', 1664, 585, 673, 10732.8, true),
(327, 24, 1, '2026-07', 1576, 576, 490, 10165.2, true),
(328, 24, 1, '2026-06', 1662, 630, 725, 10719.9, true),
(329, 24, 1, '2026-05', 1567, 543, 462, 10107.15, true),
(330, 24, 1, '2026-04', 1648, 581, 668, 10629.6, true),
(331, 24, 1, '2026-03', 1561, 567, 482, 10068.45, true),
(332, 24, 1, '2026-02', 1646, 609, 700, 10616.7, true),
(333, 24, 1, '2026-01', 1555, 589, 501, 10029.75, true),
(334, 24, 1, '2025-12', 1643, 564, 649, 10597.35, true),
(335, 24, 1, '2025-11', 1558, 677, 575, 10049.1, true),
(336, 24, 1, '2025-10', 1660, 753, 866, 10707, true),
(337, 25, 3, '2026-11', 42000, 15717, 13359, 1680, true),
(338, 25, 3, '2026-10', 44358, 15474, 17795, 1774.32, true),
(339, 25, 3, '2026-09', 42037, 12461, 10592, 1681.48, true),
(340, 25, 3, '2026-08', 43906, 13582, 15619, 1756.24, true),
(341, 25, 3, '2026-07', 41869, 11864, 10084, 1674.76, true),
(342, 25, 3, '2026-06', 43649, 13162, 15136, 1745.96, true),
(343, 25, 3, '2026-05', 41675, 12897, 10962, 1667, true),
(344, 25, 3, '2026-04', 43610, 11703, 13458, 1744.4, true),
(345, 25, 3, '2026-03', 41855, 14451, 12283, 1674.2, true),
(346, 25, 3, '2026-02', 44023, 12235, 14070, 1760.92, true),
(347, 25, 3, '2026-01', 42188, 14305, 12159, 1687.52, true),
(348, 25, 3, '2025-12', 44334, 17865, 20545, 1773.36, true),
(349, 25, 3, '2025-11', 41654, 16950, 14408, 1666.16, true),
(350, 25, 3, '2025-10', 44196, 18870, 21701, 1767.84, true),
(351, 26, 2, '2026-11', 1440, 647, 550, 5688, true),
(352, 26, 2, '2026-10', 1537, 518, 596, 6071.15, true),
(353, 26, 2, '2026-09', 1459, 412, 350, 5763.05, true),
(354, 26, 2, '2026-08', 1521, 467, 537, 6007.95, true),
(355, 26, 2, '2026-07', 1451, 461, 392, 5731.45, true),
(356, 26, 2, '2026-06', 1520, 496, 570, 6004, true),
(357, 26, 2, '2026-05', 1446, 481, 409, 5711.7, true),
(358, 26, 2, '2026-04', 1518, 502, 577, 5996.1, true),
(359, 26, 2, '2026-03', 1443, 488, 415, 5699.85, true),
(360, 26, 2, '2026-02', 1516, 479, 551, 5988.2, true),
(361, 26, 2, '2026-01', 1444, 463, 394, 5703.8, true),
(362, 26, 2, '2025-12', 1513, 539, 620, 5976.35, true),
(363, 26, 2, '2025-11', 1432, 567, 482, 5656.4, true),
(364, 26, 2, '2025-10', 1517, 632, 727, 5992.15, true);
select setval(pg_get_serial_sequence('public.inventory_snapshots', 'id'), (select max(id) from public.inventory_snapshots));
insert into public.stock_movements (id, material_id, warehouse_id, movement_type, quantity, reference_code, batch_number, notes, performed_by, movement_date, is_synthetic, created_at) values
(1, 1, 1, 'OUT', 2216, 'ISS-2026-11-1', 'LOT-2609-SJ1', 'Synthetic monthly floor consumption (2026-11)', 1, '2026-11-15', true, '2026-12-16T12:36:46.447Z'),
(2, 1, 1, 'IN', 1884, 'GRN-2026-11-1', 'LOT-2609-SJ1', 'Synthetic supplier receipt', 1, '2026-11-04', true, '2026-12-16T12:36:46.447Z'),
(3, 1, 1, 'OUT', 1789, 'ISS-2026-10-1', 'LOT-2609-SJ1', 'Synthetic monthly floor consumption (2026-10)', 1, '2026-10-15', true, '2026-12-16T12:36:46.447Z'),
(4, 1, 1, 'IN', 2057, 'GRN-2026-10-1', 'LOT-2609-SJ1', 'Synthetic supplier receipt', 1, '2026-10-04', true, '2026-12-16T12:36:46.447Z'),
(5, 1, 1, 'OUT', 1634, 'ISS-2026-09-1', 'LOT-2609-SJ1', 'Synthetic monthly floor consumption (2026-09)', 1, '2026-09-15', true, '2026-12-16T12:36:46.447Z'),
(6, 1, 1, 'IN', 1389, 'GRN-2026-09-1', 'LOT-2609-SJ1', 'Synthetic supplier receipt', 1, '2026-09-04', true, '2026-12-16T12:36:46.447Z'),
(7, 1, 1, 'OUT', 1267, 'ISS-2026-08-1', 'LOT-2609-SJ1', 'Synthetic monthly floor consumption (2026-08)', 1, '2026-08-15', true, '2026-12-16T12:36:46.447Z'),
(8, 1, 1, 'IN', 1457, 'GRN-2026-08-1', 'LOT-2609-SJ1', 'Synthetic supplier receipt', 1, '2026-08-04', true, '2026-12-16T12:36:46.447Z'),
(9, 1, 1, 'OUT', 1342, 'ISS-2026-07-1', 'LOT-2609-SJ1', 'Synthetic monthly floor consumption (2026-07)', 1, '2026-07-15', true, '2026-12-16T12:36:46.447Z'),
(10, 1, 1, 'OUT', 1206, 'ISS-2026-06-1', 'LOT-2609-SJ1', 'Synthetic monthly floor consumption (2026-06)', 1, '2026-06-15', true, '2026-12-16T12:36:46.447Z'),
(11, 2, 1, 'OUT', 1135, 'ISS-2026-11-2', 'LOT-2609-W04', 'Synthetic monthly floor consumption (2026-11)', 1, '2026-11-15', true, '2026-12-16T12:36:46.447Z'),
(12, 2, 1, 'IN', 965, 'GRN-2026-11-2', 'LOT-2609-W04', 'Synthetic supplier receipt', 1, '2026-11-04', true, '2026-12-16T12:36:46.447Z'),
(13, 2, 1, 'OUT', 1220, 'ISS-2026-10-2', 'LOT-2609-W04', 'Synthetic monthly floor consumption (2026-10)', 1, '2026-10-15', true, '2026-12-16T12:36:46.447Z'),
(14, 2, 1, 'IN', 1403, 'GRN-2026-10-2', 'LOT-2609-W04', 'Synthetic supplier receipt', 1, '2026-10-04', true, '2026-12-16T12:36:46.447Z'),
(15, 2, 1, 'OUT', 1165, 'ISS-2026-09-2', 'LOT-2609-W04', 'Synthetic monthly floor consumption (2026-09)', 1, '2026-09-15', true, '2026-12-16T12:36:46.447Z'),
(16, 2, 1, 'IN', 990, 'GRN-2026-09-2', 'LOT-2609-W04', 'Synthetic supplier receipt', 1, '2026-09-04', true, '2026-12-16T12:36:46.447Z'),
(17, 2, 1, 'OUT', 979, 'ISS-2026-08-2', 'LOT-2609-W04', 'Synthetic monthly floor consumption (2026-08)', 1, '2026-08-15', true, '2026-12-16T12:36:46.447Z'),
(18, 2, 1, 'IN', 1126, 'GRN-2026-08-2', 'LOT-2609-W04', 'Synthetic supplier receipt', 1, '2026-08-04', true, '2026-12-16T12:36:46.447Z'),
(19, 2, 1, 'OUT', 1116, 'ISS-2026-07-2', 'LOT-2609-W04', 'Synthetic monthly floor consumption (2026-07)', 1, '2026-07-15', true, '2026-12-16T12:36:46.447Z'),
(20, 2, 1, 'OUT', 1065, 'ISS-2026-06-2', 'LOT-2609-W04', 'Synthetic monthly floor consumption (2026-06)', 1, '2026-06-15', true, '2026-12-16T12:36:46.447Z'),
(21, 3, 3, 'OUT', 1582, 'ISS-2026-11-3', 'LOT-2610-FT2', 'Synthetic monthly floor consumption (2026-11)', 1, '2026-11-15', true, '2026-12-16T12:36:46.447Z'),
(22, 3, 3, 'IN', 1345, 'GRN-2026-11-3', 'LOT-2610-FT2', 'Synthetic supplier receipt', 1, '2026-11-04', true, '2026-12-16T12:36:46.447Z'),
(23, 3, 3, 'OUT', 1324, 'ISS-2026-10-3', 'LOT-2610-FT2', 'Synthetic monthly floor consumption (2026-10)', 1, '2026-10-15', true, '2026-12-16T12:36:46.447Z'),
(24, 3, 3, 'IN', 1523, 'GRN-2026-10-3', 'LOT-2610-FT2', 'Synthetic supplier receipt', 1, '2026-10-04', true, '2026-12-16T12:36:46.447Z'),
(25, 3, 3, 'OUT', 1516, 'ISS-2026-09-3', 'LOT-2610-FT2', 'Synthetic monthly floor consumption (2026-09)', 1, '2026-09-15', true, '2026-12-16T12:36:46.447Z'),
(26, 3, 3, 'IN', 1289, 'GRN-2026-09-3', 'LOT-2610-FT2', 'Synthetic supplier receipt', 1, '2026-09-04', true, '2026-12-16T12:36:46.447Z'),
(27, 3, 3, 'OUT', 1033, 'ISS-2026-08-3', 'LOT-2610-FT2', 'Synthetic monthly floor consumption (2026-08)', 1, '2026-08-15', true, '2026-12-16T12:36:46.447Z'),
(28, 3, 3, 'IN', 1188, 'GRN-2026-08-3', 'LOT-2610-FT2', 'Synthetic supplier receipt', 1, '2026-08-04', true, '2026-12-16T12:36:46.447Z'),
(29, 3, 3, 'OUT', 1144, 'ISS-2026-07-3', 'LOT-2610-FT2', 'Synthetic monthly floor consumption (2026-07)', 1, '2026-07-15', true, '2026-12-16T12:36:46.447Z'),
(30, 3, 3, 'OUT', 953, 'ISS-2026-06-3', 'LOT-2610-FT2', 'Synthetic monthly floor consumption (2026-06)', 1, '2026-06-15', true, '2026-12-16T12:36:46.447Z'),
(31, 4, 1, 'OUT', 873, 'ISS-2026-11-4', 'LOT-2610-PQ8', 'Synthetic monthly floor consumption (2026-11)', 1, '2026-11-15', true, '2026-12-16T12:36:46.447Z'),
(32, 4, 1, 'IN', 742, 'GRN-2026-11-4', 'LOT-2610-PQ8', 'Synthetic supplier receipt', 1, '2026-11-04', true, '2026-12-16T12:36:46.447Z'),
(33, 4, 1, 'OUT', 840, 'ISS-2026-10-4', 'LOT-2610-PQ8', 'Synthetic monthly floor consumption (2026-10)', 1, '2026-10-15', true, '2026-12-16T12:36:46.447Z'),
(34, 4, 1, 'IN', 966, 'GRN-2026-10-4', 'LOT-2610-PQ8', 'Synthetic supplier receipt', 1, '2026-10-04', true, '2026-12-16T12:36:46.447Z'),
(35, 4, 1, 'OUT', 792, 'ISS-2026-09-4', 'LOT-2610-PQ8', 'Synthetic monthly floor consumption (2026-09)', 1, '2026-09-15', true, '2026-12-16T12:36:46.447Z'),
(36, 4, 1, 'IN', 673, 'GRN-2026-09-4', 'LOT-2610-PQ8', 'Synthetic supplier receipt', 1, '2026-09-04', true, '2026-12-16T12:36:46.447Z'),
(37, 4, 1, 'OUT', 888, 'ISS-2026-08-4', 'LOT-2610-PQ8', 'Synthetic monthly floor consumption (2026-08)', 1, '2026-08-15', true, '2026-12-16T12:36:46.447Z'),
(38, 4, 1, 'IN', 1021, 'GRN-2026-08-4', 'LOT-2610-PQ8', 'Synthetic supplier receipt', 1, '2026-08-04', true, '2026-12-16T12:36:46.447Z'),
(39, 4, 1, 'OUT', 776, 'ISS-2026-07-4', 'LOT-2610-PQ8', 'Synthetic monthly floor consumption (2026-07)', 1, '2026-07-15', true, '2026-12-16T12:36:46.447Z'),
(40, 4, 1, 'OUT', 1153, 'ISS-2026-06-4', 'LOT-2610-PQ8', 'Synthetic monthly floor consumption (2026-06)', 1, '2026-06-15', true, '2026-12-16T12:36:46.447Z'),
(41, 5, 3, 'OUT', 450, 'ISS-2026-11-5', 'LOT-2610-RB1', 'Synthetic monthly floor consumption (2026-11)', 1, '2026-11-15', true, '2026-12-16T12:36:46.447Z'),
(42, 5, 3, 'IN', 383, 'GRN-2026-11-5', 'LOT-2610-RB1', 'Synthetic supplier receipt', 1, '2026-11-04', true, '2026-12-16T12:36:46.447Z'),
(43, 5, 3, 'OUT', 490, 'ISS-2026-10-5', 'LOT-2610-RB1', 'Synthetic monthly floor consumption (2026-10)', 1, '2026-10-15', true, '2026-12-16T12:36:46.447Z'),
(44, 5, 3, 'IN', 564, 'GRN-2026-10-5', 'LOT-2610-RB1', 'Synthetic supplier receipt', 1, '2026-10-04', true, '2026-12-16T12:36:46.447Z'),
(45, 5, 3, 'OUT', 326, 'ISS-2026-09-5', 'LOT-2610-RB1', 'Synthetic monthly floor consumption (2026-09)', 1, '2026-09-15', true, '2026-12-16T12:36:46.447Z'),
(46, 5, 3, 'IN', 277, 'GRN-2026-09-5', 'LOT-2610-RB1', 'Synthetic supplier receipt', 1, '2026-09-04', true, '2026-12-16T12:36:46.447Z'),
(47, 5, 3, 'OUT', 399, 'ISS-2026-08-5', 'LOT-2610-RB1', 'Synthetic monthly floor consumption (2026-08)', 1, '2026-08-15', true, '2026-12-16T12:36:46.447Z'),
(48, 5, 3, 'IN', 459, 'GRN-2026-08-5', 'LOT-2610-RB1', 'Synthetic supplier receipt', 1, '2026-08-04', true, '2026-12-16T12:36:46.447Z'),
(49, 5, 3, 'OUT', 388, 'ISS-2026-07-5', 'LOT-2610-RB1', 'Synthetic monthly floor consumption (2026-07)', 1, '2026-07-15', true, '2026-12-16T12:36:46.447Z'),
(50, 5, 3, 'OUT', 368, 'ISS-2026-06-5', 'LOT-2610-RB1', 'Synthetic monthly floor consumption (2026-06)', 1, '2026-06-15', true, '2026-12-16T12:36:46.447Z'),
(51, 6, 3, 'OUT', 994, 'ISS-2026-11-6', 'LOT-2610-FL9', 'Synthetic monthly floor consumption (2026-11)', 1, '2026-11-15', true, '2026-12-16T12:36:46.447Z'),
(52, 6, 3, 'IN', 845, 'GRN-2026-11-6', 'LOT-2610-FL9', 'Synthetic supplier receipt', 1, '2026-11-04', true, '2026-12-16T12:36:46.447Z'),
(53, 6, 3, 'OUT', 1218, 'ISS-2026-10-6', 'LOT-2610-FL9', 'Synthetic monthly floor consumption (2026-10)', 1, '2026-10-15', true, '2026-12-16T12:36:46.447Z'),
(54, 6, 3, 'IN', 1401, 'GRN-2026-10-6', 'LOT-2610-FL9', 'Synthetic supplier receipt', 1, '2026-10-04', true, '2026-12-16T12:36:46.447Z'),
(55, 6, 3, 'OUT', 887, 'ISS-2026-09-6', 'LOT-2610-FL9', 'Synthetic monthly floor consumption (2026-09)', 1, '2026-09-15', true, '2026-12-16T12:36:46.447Z'),
(56, 6, 3, 'IN', 754, 'GRN-2026-09-6', 'LOT-2610-FL9', 'Synthetic supplier receipt', 1, '2026-09-04', true, '2026-12-16T12:36:46.447Z'),
(57, 6, 3, 'OUT', 937, 'ISS-2026-08-6', 'LOT-2610-FL9', 'Synthetic monthly floor consumption (2026-08)', 1, '2026-08-15', true, '2026-12-16T12:36:46.447Z'),
(58, 6, 3, 'IN', 1078, 'GRN-2026-08-6', 'LOT-2610-FL9', 'Synthetic supplier receipt', 1, '2026-08-04', true, '2026-12-16T12:36:46.447Z'),
(59, 6, 3, 'OUT', 889, 'ISS-2026-07-6', 'LOT-2610-FL9', 'Synthetic monthly floor consumption (2026-07)', 1, '2026-07-15', true, '2026-12-16T12:36:46.447Z'),
(60, 6, 3, 'OUT', 844, 'ISS-2026-06-6', 'LOT-2610-FL9', 'Synthetic monthly floor consumption (2026-06)', 1, '2026-06-15', true, '2026-12-16T12:36:46.447Z'),
(61, 7, 1, 'OUT', 1344, 'ISS-2026-11-7', 'LOT-2610-YR3', 'Synthetic monthly floor consumption (2026-11)', 1, '2026-11-15', true, '2026-12-16T12:36:46.447Z'),
(62, 7, 1, 'IN', 1142, 'GRN-2026-11-7', 'LOT-2610-YR3', 'Synthetic supplier receipt', 1, '2026-11-04', true, '2026-12-16T12:36:46.447Z'),
(63, 7, 1, 'OUT', 979, 'ISS-2026-10-7', 'LOT-2610-YR3', 'Synthetic monthly floor consumption (2026-10)', 1, '2026-10-15', true, '2026-12-16T12:36:46.447Z'),
(64, 7, 1, 'IN', 1126, 'GRN-2026-10-7', 'LOT-2610-YR3', 'Synthetic supplier receipt', 1, '2026-10-04', true, '2026-12-16T12:36:46.447Z'),
(65, 7, 1, 'OUT', 1009, 'ISS-2026-09-7', 'LOT-2610-YR3', 'Synthetic monthly floor consumption (2026-09)', 1, '2026-09-15', true, '2026-12-16T12:36:46.447Z'),
(66, 7, 1, 'IN', 858, 'GRN-2026-09-7', 'LOT-2610-YR3', 'Synthetic supplier receipt', 1, '2026-09-04', true, '2026-12-16T12:36:46.447Z'),
(67, 7, 1, 'OUT', 987, 'ISS-2026-08-7', 'LOT-2610-YR3', 'Synthetic monthly floor consumption (2026-08)', 1, '2026-08-15', true, '2026-12-16T12:36:46.447Z'),
(68, 7, 1, 'IN', 1135, 'GRN-2026-08-7', 'LOT-2610-YR3', 'Synthetic supplier receipt', 1, '2026-08-04', true, '2026-12-16T12:36:46.447Z'),
(69, 7, 1, 'OUT', 1169, 'ISS-2026-07-7', 'LOT-2610-YR3', 'Synthetic monthly floor consumption (2026-07)', 1, '2026-07-15', true, '2026-12-16T12:36:46.447Z'),
(70, 7, 1, 'OUT', 1150, 'ISS-2026-06-7', 'LOT-2610-YR3', 'Synthetic monthly floor consumption (2026-06)', 1, '2026-06-15', true, '2026-12-16T12:36:46.447Z'),
(71, 8, 3, 'OUT', 4135, 'ISS-2026-11-8', 'LOT-2610-ZP5', 'Synthetic monthly floor consumption (2026-11)', 1, '2026-11-15', true, '2026-12-16T12:36:46.447Z'),
(72, 8, 3, 'IN', 3515, 'GRN-2026-11-8', 'LOT-2610-ZP5', 'Synthetic supplier receipt', 1, '2026-11-04', true, '2026-12-16T12:36:46.447Z'),
(73, 8, 3, 'OUT', 4364, 'ISS-2026-10-8', 'LOT-2610-ZP5', 'Synthetic monthly floor consumption (2026-10)', 1, '2026-10-15', true, '2026-12-16T12:36:46.447Z'),
(74, 8, 3, 'IN', 5019, 'GRN-2026-10-8', 'LOT-2610-ZP5', 'Synthetic supplier receipt', 1, '2026-10-04', true, '2026-12-16T12:36:46.447Z'),
(75, 8, 3, 'OUT', 2738, 'ISS-2026-09-8', 'LOT-2610-ZP5', 'Synthetic monthly floor consumption (2026-09)', 1, '2026-09-15', true, '2026-12-16T12:36:46.447Z'),
(76, 8, 3, 'IN', 2327, 'GRN-2026-09-8', 'LOT-2610-ZP5', 'Synthetic supplier receipt', 1, '2026-09-04', true, '2026-12-16T12:36:46.447Z'),
(77, 8, 3, 'OUT', 3217, 'ISS-2026-08-8', 'LOT-2610-ZP5', 'Synthetic monthly floor consumption (2026-08)', 1, '2026-08-15', true, '2026-12-16T12:36:46.447Z'),
(78, 8, 3, 'IN', 3700, 'GRN-2026-08-8', 'LOT-2610-ZP5', 'Synthetic supplier receipt', 1, '2026-08-04', true, '2026-12-16T12:36:46.447Z'),
(79, 8, 3, 'OUT', 2732, 'ISS-2026-07-8', 'LOT-2610-ZP5', 'Synthetic monthly floor consumption (2026-07)', 1, '2026-07-15', true, '2026-12-16T12:36:46.447Z'),
(80, 8, 3, 'OUT', 3299, 'ISS-2026-06-8', 'LOT-2610-ZP5', 'Synthetic monthly floor consumption (2026-06)', 1, '2026-06-15', true, '2026-12-16T12:36:46.447Z'),
(81, 9, 1, 'OUT', 905, 'ISS-2026-11-9', 'LOT-2609-IN2', 'Synthetic monthly floor consumption (2026-11)', 1, '2026-11-15', true, '2026-12-16T12:36:46.447Z'),
(82, 9, 1, 'IN', 769, 'GRN-2026-11-9', 'LOT-2609-IN2', 'Synthetic supplier receipt', 1, '2026-11-04', true, '2026-12-16T12:36:46.447Z'),
(83, 9, 1, 'OUT', 640, 'ISS-2026-10-9', 'LOT-2609-IN2', 'Synthetic monthly floor consumption (2026-10)', 1, '2026-10-15', true, '2026-12-16T12:36:46.447Z'),
(84, 9, 1, 'IN', 736, 'GRN-2026-10-9', 'LOT-2609-IN2', 'Synthetic supplier receipt', 1, '2026-10-04', true, '2026-12-16T12:36:46.447Z'),
(85, 9, 1, 'OUT', 576, 'ISS-2026-09-9', 'LOT-2609-IN2', 'Synthetic monthly floor consumption (2026-09)', 1, '2026-09-15', true, '2026-12-16T12:36:46.447Z'),
(86, 9, 1, 'IN', 490, 'GRN-2026-09-9', 'LOT-2609-IN2', 'Synthetic supplier receipt', 1, '2026-09-04', true, '2026-12-16T12:36:46.447Z'),
(87, 9, 1, 'OUT', 572, 'ISS-2026-08-9', 'LOT-2609-IN2', 'Synthetic monthly floor consumption (2026-08)', 1, '2026-08-15', true, '2026-12-16T12:36:46.447Z'),
(88, 9, 1, 'IN', 658, 'GRN-2026-08-9', 'LOT-2609-IN2', 'Synthetic supplier receipt', 1, '2026-08-04', true, '2026-12-16T12:36:46.447Z'),
(89, 9, 1, 'OUT', 692, 'ISS-2026-07-9', 'LOT-2609-IN2', 'Synthetic monthly floor consumption (2026-07)', 1, '2026-07-15', true, '2026-12-16T12:36:46.447Z'),
(90, 9, 1, 'OUT', 710, 'ISS-2026-06-9', 'LOT-2609-IN2', 'Synthetic monthly floor consumption (2026-06)', 1, '2026-06-15', true, '2026-12-16T12:36:46.447Z'),
(91, 14, 2, 'OUT', 20, 'ISS-2026-11-14', 'LOT-2511-KH9', 'Synthetic monthly floor consumption (2026-11)', 1, '2026-11-15', true, '2026-12-16T12:36:46.447Z'),
(92, 14, 2, 'IN', 17, 'GRN-2026-11-14', 'LOT-2511-KH9', 'Synthetic supplier receipt', 1, '2026-11-04', true, '2026-12-16T12:36:46.447Z'),
(93, 14, 2, 'OUT', 23, 'ISS-2026-10-14', 'LOT-2511-KH9', 'Synthetic monthly floor consumption (2026-10)', 1, '2026-10-15', true, '2026-12-16T12:36:46.447Z'),
(94, 14, 2, 'IN', 26, 'GRN-2026-10-14', 'LOT-2511-KH9', 'Synthetic supplier receipt', 1, '2026-10-04', true, '2026-12-16T12:36:46.447Z'),
(95, 14, 2, 'OUT', 42, 'ISS-2026-09-14', 'LOT-2511-KH9', 'Synthetic monthly floor consumption (2026-09)', 1, '2026-09-15', true, '2026-12-16T12:36:46.447Z'),
(96, 14, 2, 'IN', 36, 'GRN-2026-09-14', 'LOT-2511-KH9', 'Synthetic supplier receipt', 1, '2026-09-04', true, '2026-12-16T12:36:46.447Z'),
(97, 14, 2, 'OUT', 54, 'ISS-2026-08-14', 'LOT-2511-KH9', 'Synthetic monthly floor consumption (2026-08)', 1, '2026-08-15', true, '2026-12-16T12:36:46.447Z'),
(98, 14, 2, 'IN', 62, 'GRN-2026-08-14', 'LOT-2511-KH9', 'Synthetic supplier receipt', 1, '2026-08-04', true, '2026-12-16T12:36:46.447Z'),
(99, 14, 2, 'OUT', 64, 'ISS-2026-07-14', 'LOT-2511-KH9', 'Synthetic monthly floor consumption (2026-07)', 1, '2026-07-15', true, '2026-12-16T12:36:46.447Z'),
(100, 14, 2, 'OUT', 80, 'ISS-2026-06-14', 'LOT-2511-KH9', 'Synthetic monthly floor consumption (2026-06)', 1, '2026-06-15', true, '2026-12-16T12:36:46.447Z'),
(101, 17, 1, 'OUT', 11, 'ISS-2026-11-17', 'LOT-2510-YM6', 'Synthetic monthly floor consumption (2026-11)', 1, '2026-11-15', true, '2026-12-16T12:36:46.447Z'),
(102, 17, 1, 'IN', 9, 'GRN-2026-11-17', 'LOT-2510-YM6', 'Synthetic supplier receipt', 1, '2026-11-04', true, '2026-12-16T12:36:46.447Z'),
(103, 17, 1, 'OUT', 14, 'ISS-2026-10-17', 'LOT-2510-YM6', 'Synthetic monthly floor consumption (2026-10)', 1, '2026-10-15', true, '2026-12-16T12:36:46.447Z'),
(104, 17, 1, 'IN', 16, 'GRN-2026-10-17', 'LOT-2510-YM6', 'Synthetic supplier receipt', 1, '2026-10-04', true, '2026-12-16T12:36:46.447Z'),
(105, 17, 1, 'OUT', 21, 'ISS-2026-09-17', 'LOT-2510-YM6', 'Synthetic monthly floor consumption (2026-09)', 1, '2026-09-15', true, '2026-12-16T12:36:46.447Z'),
(106, 17, 1, 'IN', 18, 'GRN-2026-09-17', 'LOT-2510-YM6', 'Synthetic supplier receipt', 1, '2026-09-04', true, '2026-12-16T12:36:46.447Z'),
(107, 17, 1, 'OUT', 28, 'ISS-2026-08-17', 'LOT-2510-YM6', 'Synthetic monthly floor consumption (2026-08)', 1, '2026-08-15', true, '2026-12-16T12:36:46.447Z'),
(108, 17, 1, 'IN', 32, 'GRN-2026-08-17', 'LOT-2510-YM6', 'Synthetic supplier receipt', 1, '2026-08-04', true, '2026-12-16T12:36:46.447Z'),
(109, 17, 1, 'OUT', 35, 'ISS-2026-07-17', 'LOT-2510-YM6', 'Synthetic monthly floor consumption (2026-07)', 1, '2026-07-15', true, '2026-12-16T12:36:46.447Z'),
(110, 17, 1, 'OUT', 44, 'ISS-2026-06-17', 'LOT-2510-YM6', 'Synthetic monthly floor consumption (2026-06)', 1, '2026-06-15', true, '2026-12-16T12:36:46.447Z'),
(111, 19, 1, 'OUT', 78, 'ISS-2026-11-19', 'LOT-2605-FG1', 'Synthetic monthly floor consumption (2026-11)', 1, '2026-11-15', true, '2026-12-16T12:36:46.447Z'),
(112, 19, 1, 'IN', 66, 'GRN-2026-11-19', 'LOT-2605-FG1', 'Synthetic supplier receipt', 1, '2026-11-04', true, '2026-12-16T12:36:46.447Z'),
(113, 19, 1, 'OUT', 60, 'ISS-2026-10-19', 'LOT-2605-FG1', 'Synthetic monthly floor consumption (2026-10)', 1, '2026-10-15', true, '2026-12-16T12:36:46.447Z'),
(114, 19, 1, 'IN', 69, 'GRN-2026-10-19', 'LOT-2605-FG1', 'Synthetic supplier receipt', 1, '2026-10-04', true, '2026-12-16T12:36:46.447Z'),
(115, 19, 1, 'OUT', 84, 'ISS-2026-09-19', 'LOT-2605-FG1', 'Synthetic monthly floor consumption (2026-09)', 1, '2026-09-15', true, '2026-12-16T12:36:46.447Z'),
(116, 19, 1, 'IN', 71, 'GRN-2026-09-19', 'LOT-2605-FG1', 'Synthetic supplier receipt', 1, '2026-09-04', true, '2026-12-16T12:36:46.447Z'),
(117, 19, 1, 'OUT', 87, 'ISS-2026-08-19', 'LOT-2605-FG1', 'Synthetic monthly floor consumption (2026-08)', 1, '2026-08-15', true, '2026-12-16T12:36:46.447Z'),
(118, 19, 1, 'IN', 100, 'GRN-2026-08-19', 'LOT-2605-FG1', 'Synthetic supplier receipt', 1, '2026-08-04', true, '2026-12-16T12:36:46.447Z'),
(119, 19, 1, 'OUT', 101, 'ISS-2026-07-19', 'LOT-2605-FG1', 'Synthetic monthly floor consumption (2026-07)', 1, '2026-07-15', true, '2026-12-16T12:36:46.447Z'),
(120, 19, 1, 'OUT', 99, 'ISS-2026-06-19', 'LOT-2605-FG1', 'Synthetic monthly floor consumption (2026-06)', 1, '2026-06-15', true, '2026-12-16T12:36:46.447Z'),
(121, 20, 1, 'OUT', 62, 'ISS-2026-11-20', 'LOT-2604-PP5', 'Synthetic monthly floor consumption (2026-11)', 1, '2026-11-15', true, '2026-12-16T12:36:46.447Z'),
(122, 20, 1, 'IN', 53, 'GRN-2026-11-20', 'LOT-2604-PP5', 'Synthetic supplier receipt', 1, '2026-11-04', true, '2026-12-16T12:36:46.447Z'),
(123, 20, 1, 'OUT', 67, 'ISS-2026-10-20', 'LOT-2604-PP5', 'Synthetic monthly floor consumption (2026-10)', 1, '2026-10-15', true, '2026-12-16T12:36:46.447Z'),
(124, 20, 1, 'IN', 77, 'GRN-2026-10-20', 'LOT-2604-PP5', 'Synthetic supplier receipt', 1, '2026-10-04', true, '2026-12-16T12:36:46.447Z'),
(125, 20, 1, 'OUT', 109, 'ISS-2026-09-20', 'LOT-2604-PP5', 'Synthetic monthly floor consumption (2026-09)', 1, '2026-09-15', true, '2026-12-16T12:36:46.447Z'),
(126, 20, 1, 'IN', 93, 'GRN-2026-09-20', 'LOT-2604-PP5', 'Synthetic supplier receipt', 1, '2026-09-04', true, '2026-12-16T12:36:46.447Z'),
(127, 20, 1, 'OUT', 155, 'ISS-2026-08-20', 'LOT-2604-PP5', 'Synthetic monthly floor consumption (2026-08)', 1, '2026-08-15', true, '2026-12-16T12:36:46.447Z'),
(128, 20, 1, 'IN', 178, 'GRN-2026-08-20', 'LOT-2604-PP5', 'Synthetic supplier receipt', 1, '2026-08-04', true, '2026-12-16T12:36:46.447Z'),
(129, 20, 1, 'OUT', 175, 'ISS-2026-07-20', 'LOT-2604-PP5', 'Synthetic monthly floor consumption (2026-07)', 1, '2026-07-15', true, '2026-12-16T12:36:46.447Z'),
(130, 20, 1, 'OUT', 196, 'ISS-2026-06-20', 'LOT-2604-PP5', 'Synthetic monthly floor consumption (2026-06)', 1, '2026-06-15', true, '2026-12-16T12:36:46.447Z'),
(131, 21, 2, 'OUT', 67, 'ISS-2026-11-21', 'LOT-2606-RB4', 'Synthetic monthly floor consumption (2026-11)', 1, '2026-11-15', true, '2026-12-16T12:36:46.447Z'),
(132, 21, 2, 'IN', 57, 'GRN-2026-11-21', 'LOT-2606-RB4', 'Synthetic supplier receipt', 1, '2026-11-04', true, '2026-12-16T12:36:46.447Z'),
(133, 21, 2, 'OUT', 75, 'ISS-2026-10-21', 'LOT-2606-RB4', 'Synthetic monthly floor consumption (2026-10)', 1, '2026-10-15', true, '2026-12-16T12:36:46.447Z'),
(134, 21, 2, 'IN', 86, 'GRN-2026-10-21', 'LOT-2606-RB4', 'Synthetic supplier receipt', 1, '2026-10-04', true, '2026-12-16T12:36:46.447Z'),
(135, 21, 2, 'OUT', 76, 'ISS-2026-09-21', 'LOT-2606-RB4', 'Synthetic monthly floor consumption (2026-09)', 1, '2026-09-15', true, '2026-12-16T12:36:46.447Z'),
(136, 21, 2, 'IN', 65, 'GRN-2026-09-21', 'LOT-2606-RB4', 'Synthetic supplier receipt', 1, '2026-09-04', true, '2026-12-16T12:36:46.447Z'),
(137, 21, 2, 'OUT', 76, 'ISS-2026-08-21', 'LOT-2606-RB4', 'Synthetic monthly floor consumption (2026-08)', 1, '2026-08-15', true, '2026-12-16T12:36:46.447Z'),
(138, 21, 2, 'IN', 87, 'GRN-2026-08-21', 'LOT-2606-RB4', 'Synthetic supplier receipt', 1, '2026-08-04', true, '2026-12-16T12:36:46.447Z'),
(139, 21, 2, 'OUT', 81, 'ISS-2026-07-21', 'LOT-2606-RB4', 'Synthetic monthly floor consumption (2026-07)', 1, '2026-07-15', true, '2026-12-16T12:36:46.447Z'),
(140, 21, 2, 'OUT', 103, 'ISS-2026-06-21', 'LOT-2606-RB4', 'Synthetic monthly floor consumption (2026-06)', 1, '2026-06-15', true, '2026-12-16T12:36:46.447Z'),
(141, 22, 3, 'OUT', 1297, 'ISS-2026-11-22', 'LOT-2608-TH1', 'Synthetic monthly floor consumption (2026-11)', 1, '2026-11-15', true, '2026-12-16T12:36:46.447Z'),
(142, 22, 3, 'IN', 1102, 'GRN-2026-11-22', 'LOT-2608-TH1', 'Synthetic supplier receipt', 1, '2026-11-04', true, '2026-12-16T12:36:46.447Z'),
(143, 22, 3, 'OUT', 789, 'ISS-2026-10-22', 'LOT-2608-TH1', 'Synthetic monthly floor consumption (2026-10)', 1, '2026-10-15', true, '2026-12-16T12:36:46.447Z'),
(144, 22, 3, 'IN', 907, 'GRN-2026-10-22', 'LOT-2608-TH1', 'Synthetic supplier receipt', 1, '2026-10-04', true, '2026-12-16T12:36:46.447Z'),
(145, 22, 3, 'OUT', 998, 'ISS-2026-09-22', 'LOT-2608-TH1', 'Synthetic monthly floor consumption (2026-09)', 1, '2026-09-15', true, '2026-12-16T12:36:46.447Z'),
(146, 22, 3, 'IN', 848, 'GRN-2026-09-22', 'LOT-2608-TH1', 'Synthetic supplier receipt', 1, '2026-09-04', true, '2026-12-16T12:36:46.447Z'),
(147, 22, 3, 'OUT', 991, 'ISS-2026-08-22', 'LOT-2608-TH1', 'Synthetic monthly floor consumption (2026-08)', 1, '2026-08-15', true, '2026-12-16T12:36:46.447Z'),
(148, 22, 3, 'IN', 1140, 'GRN-2026-08-22', 'LOT-2608-TH1', 'Synthetic supplier receipt', 1, '2026-08-04', true, '2026-12-16T12:36:46.447Z'),
(149, 22, 3, 'OUT', 814, 'ISS-2026-07-22', 'LOT-2608-TH1', 'Synthetic monthly floor consumption (2026-07)', 1, '2026-07-15', true, '2026-12-16T12:36:46.447Z'),
(150, 22, 3, 'OUT', 1055, 'ISS-2026-06-22', 'LOT-2608-TH1', 'Synthetic monthly floor consumption (2026-06)', 1, '2026-06-15', true, '2026-12-16T12:36:46.447Z'),
(151, 23, 2, 'OUT', 46, 'ISS-2026-11-23', 'LOT-2607-PQ3', 'Synthetic monthly floor consumption (2026-11)', 1, '2026-11-15', true, '2026-12-16T12:36:46.447Z'),
(152, 23, 2, 'IN', 39, 'GRN-2026-11-23', 'LOT-2607-PQ3', 'Synthetic supplier receipt', 1, '2026-11-04', true, '2026-12-16T12:36:46.447Z'),
(153, 23, 2, 'OUT', 65, 'ISS-2026-10-23', 'LOT-2607-PQ3', 'Synthetic monthly floor consumption (2026-10)', 1, '2026-10-15', true, '2026-12-16T12:36:46.447Z'),
(154, 23, 2, 'IN', 75, 'GRN-2026-10-23', 'LOT-2607-PQ3', 'Synthetic supplier receipt', 1, '2026-10-04', true, '2026-12-16T12:36:46.447Z'),
(155, 23, 2, 'OUT', 65, 'ISS-2026-09-23', 'LOT-2607-PQ3', 'Synthetic monthly floor consumption (2026-09)', 1, '2026-09-15', true, '2026-12-16T12:36:46.447Z'),
(156, 23, 2, 'IN', 55, 'GRN-2026-09-23', 'LOT-2607-PQ3', 'Synthetic supplier receipt', 1, '2026-09-04', true, '2026-12-16T12:36:46.447Z'),
(157, 23, 2, 'OUT', 74, 'ISS-2026-08-23', 'LOT-2607-PQ3', 'Synthetic monthly floor consumption (2026-08)', 1, '2026-08-15', true, '2026-12-16T12:36:46.447Z'),
(158, 23, 2, 'IN', 85, 'GRN-2026-08-23', 'LOT-2607-PQ3', 'Synthetic supplier receipt', 1, '2026-08-04', true, '2026-12-16T12:36:46.447Z'),
(159, 23, 2, 'OUT', 81, 'ISS-2026-07-23', 'LOT-2607-PQ3', 'Synthetic monthly floor consumption (2026-07)', 1, '2026-07-15', true, '2026-12-16T12:36:46.447Z'),
(160, 23, 2, 'OUT', 141, 'ISS-2026-06-23', 'LOT-2607-PQ3', 'Synthetic monthly floor consumption (2026-06)', 1, '2026-06-15', true, '2026-12-16T12:36:46.447Z'),
(161, 24, 1, 'OUT', 803, 'ISS-2026-11-24', 'LOT-2608-OC7', 'Synthetic monthly floor consumption (2026-11)', 1, '2026-11-15', true, '2026-12-16T12:36:46.447Z'),
(162, 24, 1, 'IN', 683, 'GRN-2026-11-24', 'LOT-2608-OC7', 'Synthetic supplier receipt', 1, '2026-11-04', true, '2026-12-16T12:36:46.447Z'),
(163, 24, 1, 'OUT', 822, 'ISS-2026-10-24', 'LOT-2608-OC7', 'Synthetic monthly floor consumption (2026-10)', 1, '2026-10-15', true, '2026-12-16T12:36:46.447Z'),
(164, 24, 1, 'IN', 945, 'GRN-2026-10-24', 'LOT-2608-OC7', 'Synthetic supplier receipt', 1, '2026-10-04', true, '2026-12-16T12:36:46.447Z'),
(165, 24, 1, 'OUT', 711, 'ISS-2026-09-24', 'LOT-2608-OC7', 'Synthetic monthly floor consumption (2026-09)', 1, '2026-09-15', true, '2026-12-16T12:36:46.447Z'),
(166, 24, 1, 'IN', 604, 'GRN-2026-09-24', 'LOT-2608-OC7', 'Synthetic supplier receipt', 1, '2026-09-04', true, '2026-12-16T12:36:46.447Z'),
(167, 24, 1, 'OUT', 585, 'ISS-2026-08-24', 'LOT-2608-OC7', 'Synthetic monthly floor consumption (2026-08)', 1, '2026-08-15', true, '2026-12-16T12:36:46.447Z'),
(168, 24, 1, 'IN', 673, 'GRN-2026-08-24', 'LOT-2608-OC7', 'Synthetic supplier receipt', 1, '2026-08-04', true, '2026-12-16T12:36:46.447Z'),
(169, 24, 1, 'OUT', 576, 'ISS-2026-07-24', 'LOT-2608-OC7', 'Synthetic monthly floor consumption (2026-07)', 1, '2026-07-15', true, '2026-12-16T12:36:46.447Z'),
(170, 24, 1, 'OUT', 630, 'ISS-2026-06-24', 'LOT-2608-OC7', 'Synthetic monthly floor consumption (2026-06)', 1, '2026-06-15', true, '2026-12-16T12:36:46.447Z'),
(171, 25, 3, 'OUT', 15717, 'ISS-2026-11-25', 'LOT-2607-LB9', 'Synthetic monthly floor consumption (2026-11)', 1, '2026-11-15', true, '2026-12-16T12:36:46.447Z'),
(172, 25, 3, 'IN', 13359, 'GRN-2026-11-25', 'LOT-2607-LB9', 'Synthetic supplier receipt', 1, '2026-11-04', true, '2026-12-16T12:36:46.447Z'),
(173, 25, 3, 'OUT', 15474, 'ISS-2026-10-25', 'LOT-2607-LB9', 'Synthetic monthly floor consumption (2026-10)', 1, '2026-10-15', true, '2026-12-16T12:36:46.447Z'),
(174, 25, 3, 'IN', 17795, 'GRN-2026-10-25', 'LOT-2607-LB9', 'Synthetic supplier receipt', 1, '2026-10-04', true, '2026-12-16T12:36:46.447Z'),
(175, 25, 3, 'OUT', 12461, 'ISS-2026-09-25', 'LOT-2607-LB9', 'Synthetic monthly floor consumption (2026-09)', 1, '2026-09-15', true, '2026-12-16T12:36:46.447Z'),
(176, 25, 3, 'IN', 10592, 'GRN-2026-09-25', 'LOT-2607-LB9', 'Synthetic supplier receipt', 1, '2026-09-04', true, '2026-12-16T12:36:46.447Z'),
(177, 25, 3, 'OUT', 13582, 'ISS-2026-08-25', 'LOT-2607-LB9', 'Synthetic monthly floor consumption (2026-08)', 1, '2026-08-15', true, '2026-12-16T12:36:46.447Z'),
(178, 25, 3, 'IN', 15619, 'GRN-2026-08-25', 'LOT-2607-LB9', 'Synthetic supplier receipt', 1, '2026-08-04', true, '2026-12-16T12:36:46.447Z'),
(179, 25, 3, 'OUT', 11864, 'ISS-2026-07-25', 'LOT-2607-LB9', 'Synthetic monthly floor consumption (2026-07)', 1, '2026-07-15', true, '2026-12-16T12:36:46.447Z'),
(180, 25, 3, 'OUT', 13162, 'ISS-2026-06-25', 'LOT-2607-LB9', 'Synthetic monthly floor consumption (2026-06)', 1, '2026-06-15', true, '2026-12-16T12:36:46.447Z'),
(181, 26, 2, 'OUT', 647, 'ISS-2026-11-26', 'LOT-2608-SF2', 'Synthetic monthly floor consumption (2026-11)', 1, '2026-11-15', true, '2026-12-16T12:36:46.447Z'),
(182, 26, 2, 'IN', 550, 'GRN-2026-11-26', 'LOT-2608-SF2', 'Synthetic supplier receipt', 1, '2026-11-04', true, '2026-12-16T12:36:46.447Z'),
(183, 26, 2, 'OUT', 518, 'ISS-2026-10-26', 'LOT-2608-SF2', 'Synthetic monthly floor consumption (2026-10)', 1, '2026-10-15', true, '2026-12-16T12:36:46.447Z'),
(184, 26, 2, 'IN', 596, 'GRN-2026-10-26', 'LOT-2608-SF2', 'Synthetic supplier receipt', 1, '2026-10-04', true, '2026-12-16T12:36:46.447Z'),
(185, 26, 2, 'OUT', 412, 'ISS-2026-09-26', 'LOT-2608-SF2', 'Synthetic monthly floor consumption (2026-09)', 1, '2026-09-15', true, '2026-12-16T12:36:46.447Z'),
(186, 26, 2, 'IN', 350, 'GRN-2026-09-26', 'LOT-2608-SF2', 'Synthetic supplier receipt', 1, '2026-09-04', true, '2026-12-16T12:36:46.447Z'),
(187, 26, 2, 'OUT', 467, 'ISS-2026-08-26', 'LOT-2608-SF2', 'Synthetic monthly floor consumption (2026-08)', 1, '2026-08-15', true, '2026-12-16T12:36:46.447Z'),
(188, 26, 2, 'IN', 537, 'GRN-2026-08-26', 'LOT-2608-SF2', 'Synthetic supplier receipt', 1, '2026-08-04', true, '2026-12-16T12:36:46.447Z'),
(189, 26, 2, 'OUT', 461, 'ISS-2026-07-26', 'LOT-2608-SF2', 'Synthetic monthly floor consumption (2026-07)', 1, '2026-07-15', true, '2026-12-16T12:36:46.447Z'),
(190, 26, 2, 'OUT', 496, 'ISS-2026-06-26', 'LOT-2608-SF2', 'Synthetic monthly floor consumption (2026-06)', 1, '2026-06-15', true, '2026-12-16T12:36:46.447Z');
select setval(pg_get_serial_sequence('public.stock_movements', 'id'), (select max(id) from public.stock_movements));
insert into public.production_orders (id, order_code, style_name, buyer_name, warehouse_id, status, target_qty, due_date, created_at) values
(1, 'PRD-2026-401', 'Mens Essential Crew Tee (Navy)', 'Nordic Apparel AB', 1, 'In Progress', 12000, '2026-12-05', '2026-12-16T12:36:46.447Z'),
(2, 'PRD-2026-402', 'Winter Zip Hoodie Program', 'Alpen Sport GmbH', 3, 'Planned', 8500, '2026-12-12', '2026-12-16T12:36:46.447Z'),
(3, 'PRD-2026-403', 'Athleisure Terry Joggers', 'Urban Loom UK', 3, 'Planned', 9200, '2026-12-20', '2026-12-16T12:36:46.447Z'),
(4, 'PRD-2026-404', 'Spring Polo Pique Capsule', 'Meridian Retail', 1, 'Planned', 6400, '2027-01-10', '2026-12-16T12:36:46.447Z');
select setval(pg_get_serial_sequence('public.production_orders', 'id'), (select max(id) from public.production_orders));
insert into public.bom_items (id, production_order_id, material_id, required_qty, allocated_qty) values
(1, 1, 1, 1800, 850),
(2, 1, 5, 260, 210),
(3, 1, 22, 420, 300),
(4, 2, 6, 1450, 180),
(5, 2, 8, 8500, 900),
(6, 2, 21, 320, 150),
(7, 3, 3, 1750, 700),
(8, 3, 25, 9200, 4000),
(9, 4, 4, 950, 400),
(10, 4, 19, 580, 480);
select setval(pg_get_serial_sequence('public.bom_items', 'id'), (select max(id) from public.bom_items));
insert into public.purchase_orders (id, po_number, supplier_id, warehouse_id, status, expected_delivery_date, total_amount, created_by, approved_by, notes, created_at) values
(1, 'PO-2026-881', 1, 1, 'Ordered', '2026-11-24', 11800, 3, 1, 'Standard replenishment for Q4 crew tee run', '2026-12-16T12:36:46.447Z'),
(2, 'PO-2026-882', 5, 1, 'Approved', '2026-12-02', 6450, 3, 1, 'Urgent yarn replenishment', '2026-12-16T12:36:46.447Z');
select setval(pg_get_serial_sequence('public.purchase_orders', 'id'), (select max(id) from public.purchase_orders));
insert into public.purchase_order_items (id, purchase_order_id, material_id, ordered_qty, received_qty, unit_price) values
(1, 1, 1, 2000, 0, 5.9),
(2, 2, 7, 1500, 0, 4.3);
select setval(pg_get_serial_sequence('public.purchase_order_items', 'id'), (select max(id) from public.purchase_order_items));
insert into public.recovery_recommendations (id, material_id, strategy, recoverable_qty, gross_estimated_value, estimated_costs, net_estimated_value, value_type, assumptions_json, target_reference, approval_status, approved_by, notes, created_at, updated_at) values
(1, 10, 'Reuse in Production', 950, 5605, 448.4, 5156.6, 'Avoided Procurement Cost', '["87% compatibility with FAB-SJ-180-NVY (PRD-2026-401)","Includes 8% shade over-dye / QC allowance ($448.40)"]', 'PRD-2026-401', 'Pending Review', null, 'Awaiting Production Planner & QC shade lab-dip review', '2026-12-16T12:36:46.447Z', '2026-12-16T12:36:46.447Z'),
(2, 12, 'Reuse in Production', 1050, 6720, 537.6, 6182.4, 'Avoided Procurement Cost', '["89% compatibility with FAB-FT-280-HGR (PRD-2026-403)","Includes 8% finishing & marker check ($537.60)"]', 'PRD-2026-403', 'Executed', 1, 'Approved for Athleisure Terry Joggers secondary colorway', '2026-12-16T12:36:46.447Z', '2026-12-16T12:36:46.447Z'),
(3, 13, 'Resale / Liquidation', 1290, 2838, 380.56, 2457.44, 'Recovery Revenue', '["Grade B secondary stocklot estimated at 40% of $7,095 book value","12% brokerage + $40 local freight"]', 'Stocklot Secondary Market', 'Approved', 2, 'Approved by Inventory Manager for local stocklot tender', '2026-12-16T12:36:46.447Z', '2026-12-16T12:36:46.447Z');
select setval(pg_get_serial_sequence('public.recovery_recommendations', 'id'), (select max(id) from public.recovery_recommendations));
insert into public.recovery_actions (id, recommendation_id, action_type, actual_recovered_qty, realized_net_value, executed_by, outcome_notes, executed_at) values
(1, 2, 'Production Substitution Issued', 980, 5740, 2, 'Issued 980 kg to Narayanganj cutting floor after QC GSM approval', '2026-12-16T12:36:46.447Z');
select setval(pg_get_serial_sequence('public.recovery_actions', 'id'), (select max(id) from public.recovery_actions));
insert into public.notifications (id, severity, title, message, material_id, is_read, created_at) values
(1, 'critical', 'Stockout Exposure: Brushed Fleece 320 GSM', 'Net effective stock (110 kg free) covers only ~3.6 days vs 21-day supplier lead time.', 6, false, '2026-12-16T12:36:46.447Z'),
(2, 'critical', 'Critical Shortage: Cotton Yarn 30/1 Ne Raw', '160 free cones remaining against 1,150 cones/mo consumption; PO-2026-882 incoming Dec 02.', 7, false, '2026-12-16T12:36:46.447Z'),
(3, 'warning', 'Dead Stock Value Alert: Slate Blue Jersey 185 GSM', '$10,637.50 idle for 272 days in WH-GAZ-02; 87% compatible with PRD-2026-401.', 10, false, '2026-12-16T12:36:46.447Z'),
(4, 'info', 'Recovery Realized: Ash Melange French Terry', '$5,740.00 net procurement cost avoided via PRD-2026-403 substitution.', 12, false, '2026-12-16T12:36:46.447Z');
select setval(pg_get_serial_sequence('public.notifications', 'id'), (select max(id) from public.notifications));
insert into public.audit_logs (id, user_id, user_email, action, entity_type, entity_id, details, created_at) values
(1, 1, 'admin@stockmind.ai', 'SEED_SYNTHETIC_DATASET', 'system', 'stockmind-v1', 'Initialized synthetic knitwear & textile manufacturing dataset (26 SKUs, 4 warehouses, 14-month snapshot history).', '2026-12-16T12:36:46.447Z');
select setval(pg_get_serial_sequence('public.audit_logs', 'id'), (select max(id) from public.audit_logs));
-- Workspace owner (first Admin)
insert into public.team_members (full_name, email, department, invited_role)
values ('Abdullah Masum', 'abdullah.masum.cse@gmail.com', 'Executive Operations', 'Admin');
