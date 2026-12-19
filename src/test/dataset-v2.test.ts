// Loads the synthetic dataset v2 through the same staged, Admin-only import the live app used,
// then checks the acceptance figures: row counts, inventory value, per-unit totals and transfer pairs.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, expect, test } from 'vitest';
import { runDemandForecast } from '@/stockmind/engine/forecastEngine';
import type { MaterialRecord } from '@/stockmind/engine/types';

const ADMIN = '00000000-0000-0000-0000-0000000000a1';
let db: PGlite;
const num = async (sql: string) => Number((await db.query<{ v: number }>(sql)).rows[0]!.v);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  `);
  const dir = join(process.cwd(), 'drizzle/migrations');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(join(dir, f), 'utf8').replaceAll('--> statement-breakpoint', ''));
  }
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values ('${ADMIN}', 'abdullah.masum.cse@gmail.com', now());
    select set_config('test.uid', '${ADMIN}', false);
  `);
  const staged = JSON.parse(gunzipSync(readFileSync(join(process.cwd(), 'data/synthetic-v2-staging.json.gz'))).toString()) as Record<string, unknown[]>;
  for (const [entity, rows] of Object.entries(staged)) {
    for (let i = 0; i < rows.length; i += 1500) {
      await db.query('select public.sm_stage_import_rows($1, $2, $3::jsonb)', ['synthetic-v2', entity, JSON.stringify(rows.slice(i, i + 1500))]);
    }
  }
  for (let step = 1; step <= 5; step++) await db.query('select public.sm_apply_synthetic_v2($1)', [step]);
}, 240_000);

test('row counts match the v2 files exactly and every row is flagged synthetic', async () => {
  const expected: Record<string, number> = {
    warehouses: 4, suppliers: 8, materials: 150, inventory_balances: 724, opening_balances: 302, production_orders: 572,
    bom_items: 1735, purchase_orders: 1493, purchase_order_items: 1493, stock_movements: 6593, inventory_snapshots: 14400,
    material_compatibility: 340, recovery_recommendations: 65, recovery_actions: 11,
  };
  for (const [table, n] of Object.entries(expected)) {
    expect(await num(`select count(*) v from ${table}`), table).toBe(n);
    const flag = table === 'inventory_balances' || table === 'opening_balances' ? `source = 'synthetic'` : 'is_synthetic';
    expect(await num(`select count(*) v from ${table} where ${flag}`), `${table} synthetic`).toBe(n);
  }
});

test('inventory value from the balances is USD 2,278,613.34 and the material totals reconcile with it', async () => {
  expect(await num(`select round(sum(available_qty * unit_cost)::numeric, 2) v from inventory_balances`)).toBe(2278613.34);
  expect(await num(`select round(sum(stock_value)::numeric, 2) v from v_materials`)).toBe(2278613.34);
  expect(await num(`select count(*) v from materials m where abs(m.available_qty - (select sum(available_qty) from inventory_balances b where b.material_id = m.id)) > 1e-6
    or abs(m.reserved_qty - (select sum(reserved_qty) from inventory_balances b where b.material_id = m.id)) > 1e-6`)).toBe(0);
});

test('available totals are kept per unit of measure', async () => {
  const rows = (await db.query<{ uom: string; a: string }>(`select uom, round(sum(available_qty)::numeric, 3) a from inventory_balances group by uom order by uom`)).rows;
  expect(rows.map((r) => [r.uom, Number(r.a)])).toEqual([['kg', 217452.687], ['meters', 335679.86], ['pcs', 853773.32]]);
});

test('no balance is negative and reserved never exceeds available', async () => {
  expect(await num(`select count(*) v from inventory_balances where available_qty < 0 or reserved_qty < 0 or reserved_qty > available_qty`)).toBe(0);
});

test('the 101 transfers pair up and net to zero', async () => {
  const r = (await db.query<{ pairs: number; net: string; legs: number }>(`
    select count(*)::int pairs, round(sum(net)::numeric, 6) net, sum(n)::int legs from (
      select reference_code, count(*) n, sum(case movement_type when 'TRANSFER_IN' then quantity else -quantity end) net
      from stock_movements where movement_type in ('TRANSFER_IN', 'TRANSFER_OUT') group by reference_code
      having count(*) filter (where movement_type = 'TRANSFER_OUT') = 1 and count(*) filter (where movement_type = 'TRANSFER_IN') = 1) x`)).rows[0]!;
  expect(r.pairs).toBe(101);
  expect(r.legs).toBe(202);
  expect(Number(r.net)).toBe(0);
});

test('opening balances are stored for reconciliation only and are not part of current stock', async () => {
  expect(await num(`select round(sum(available_qty)::numeric, 3) v from inventory_balances`)).toBe(217452.687 + 335679.86 + 853773.32);
  expect(await num(`select count(*) v from opening_balances`)).toBe(302);
});

test('a repeat import leaves factory-entered rows alone and does not duplicate the sample', async () => {
  const wh = await num(`select id v from warehouses order by id limit 1`);
  const sup = await num(`select id v from suppliers order by id limit 1`);
  const cat = await num(`select id v from material_categories order by id limit 1`);
  await db.query(`select public.sm_create_material('{"sku":"FACTORY-001","name":"Factory fabric","categoryId":${cat},"warehouseId":${wh},"supplierId":${sup},"availableQty":120,"purchasePrice":4}'::jsonb)`);
  const staged = JSON.parse(gunzipSync(readFileSync(join(process.cwd(), 'data/synthetic-v2-staging.json.gz'))).toString()) as Record<string, unknown[]>;
  for (const [entity, rows] of Object.entries(staged)) {
    await db.query('select public.sm_stage_import_rows($1, $2, $3::jsonb)', ['synthetic-v2', entity, JSON.stringify(rows)]);
  }
  for (let step = 1; step <= 5; step++) await db.query('select public.sm_apply_synthetic_v2($1)', [step]);
  expect(await num(`select count(*) v from materials where is_synthetic`)).toBe(150);
  expect(await num(`select available_qty v from materials where sku = 'FACTORY-001' and not is_synthetic`)).toBe(120);
  expect(await num(`select count(*) v from inventory_balances where source = 'factory'`)).toBe(1);
  expect(await num(`select count(*) v from stock_movements where is_synthetic`)).toBe(6593);
  expect(await num(`select count(*) v from stock_movements where not is_synthetic`)).toBe(1);
});

test('restoring the sample puts v2 back', async () => {
  await db.query(`select public.sm_reset_dataset('restore_sample')`);
  expect(await num('select count(*) v from materials')).toBe(150);
  expect(await num('select count(*) v from stock_movements')).toBe(6593);
  expect(await num(`select round(sum(available_qty * unit_cost)::numeric, 2) v from inventory_balances`)).toBe(2278613.34);
});

test('BOM-driven demand is a floor under the statistical forecast and is reported separately', () => {
  const mat = { id: 1, sku: 'T-1', name: 'Test', uom: 'kg', seasonalPeakMonths: [], leadTimeDays: 14, supplierName: 'S' } as unknown as MaterialRecord;
  const history = Array.from({ length: 12 }, (_, i) => ({ period: `2025-${String(i + 1).padStart(2, '0')}`, actualQty: 100 }));
  const f = runDemandForecast(mat, history, 3, 'Moving Average', 0, { '2025-11': 50, '2026-02': 900, '2026-09': 40 });
  const future = f.series.filter((p) => p.isForecast);
  expect(future.map((p) => p.bomDemandQty)).toEqual([50, 900, 0]); // overdue demand lands in the first month
  expect(future[0]!.forecastQty).toBe(100);
  expect(future[1]!.forecastQty).toBe(900);
  expect(future[1]!.statisticalQty).toBe(100);
  expect(f.bomDemand).toMatchObject({ withinHorizonQty: 950, beyondHorizonQty: 40, totalOpenQty: 990 });
  expect(f.validation.method).toMatch(/Walk-forward/);
});
