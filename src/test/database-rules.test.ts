// Runs the real migrations in an in-memory Postgres and exercises the sm_* database functions
// that enforce the stock, purchase order, QC and recovery rules.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, expect, test } from 'vitest';

const ADMIN = '00000000-0000-0000-0000-0000000000a1';
let db: PGlite;

async function call<T = Record<string, unknown>>(fn: string, args: string): Promise<T> {
  const res = await db.query<{ r: T }>(`select public.${fn}(${args}) as r`);
  return res.rows[0]!.r;
}
interface Row {
  status: string;
  available_qty: number;
  c: number;
  v: number;
  q: number;
  s: string;
}
const one = async (sql: string) => (await db.query<Row>(sql)).rows[0]!;

beforeAll(async () => {
  db = new PGlite();
  // Minimal stand-ins for the hosted platform's auth schema and roles.
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  `);
  // These rules are checked against the small original sample; the v2 dataset import has its own test.
  const dir = process.env['SM_MIGRATIONS_DIR'] ?? join(process.cwd(), 'drizzle/migrations');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql') && !x.includes('synthetic_v2')).sort()) {
    await db.exec(readFileSync(join(dir, f), 'utf8').replaceAll('--> statement-breakpoint', ''));
  }
  // Sign the first Admin in: confirming the email links the team-list entry and grants the role.
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values ('${ADMIN}', 'abdullah.masum.cse@gmail.com', now());
    select set_config('test.uid', '${ADMIN}', false);
  `);
}, 120_000);

test('the signed-in Admin is recognised', async () => {
  const me = await call<{ role: string }>('sm_me', '');
  expect(me.role).toBe('Admin');
});

test('a draft PO from the reorder planner is Pending Approval, and cannot be received until approved', async () => {
  const po = await call<{ id: number; status: string }>('sm_create_purchase_order', `'{"materialId":6,"quantity":500}'::jsonb`);
  expect(po.status).toBe('Pending Approval');
  expect((await one(`select status, approved_by from purchase_orders where id = ${po.id}`)).status).toBe('Pending Approval');
  await expect(call('sm_receive_po', `${po.id}, '{}'::jsonb`)).rejects.toThrow(/Only an approved purchase order/);

  const before = Number((await one('select available_qty from materials where id = 6')).available_qty);
  await call('sm_update_po_status', `${po.id}, 'Approved'`);
  const rec = await call<{ status: string }>('sm_receive_po', `${po.id}, '{}'::jsonb`);
  expect(rec.status).toBe('Received');
  expect(Number((await one('select available_qty from materials where id = 6')).available_qty)).toBe(before + 500);
  expect(Number((await one(`select count(*) c from stock_movements where material_id = 6 and movement_type = 'IN' and not is_synthetic`)).c)).toBe(1);
  await expect(call('sm_receive_po', `${po.id}, '{}'::jsonb`)).rejects.toThrow();
});

test('stock cannot go negative', async () => {
  await expect(call('sm_record_stock_movement', `'{"materialId":9,"movementType":"OUT","quantity":999999}'::jsonb`)).rejects.toThrow(/Negative stock is blocked/);
});

test('queueing two recoveries for the same quantity: the second is reduced, a third is blocked', async () => {
  // Material 11: 1,420 kg free, nothing queued in the sample data.
  const body = (qty: number) =>
    `'{"materialId":11,"strategy":"Resale / Liquidation","recoverableQty":${qty},"grossEstimatedValue":1000,"estimatedCosts":100,"netEstimatedValue":900,"valueType":"Recovery Revenue"}'::jsonb`;
  const first = await call<{ recoverableQty: number; reduced: boolean }>('sm_create_recovery', body(1000));
  expect(first).toMatchObject({ recoverableQty: 1000, reduced: false });
  const second = await call<{ id: number; recoverableQty: number; reduced: boolean }>('sm_create_recovery', body(1000));
  expect(second).toMatchObject({ recoverableQty: 420, reduced: true });
  expect(Number((await one(`select net_estimated_value v from recovery_recommendations where id = ${second.id}`)).v)).toBe(378);
  await expect(call('sm_create_recovery', body(1000))).rejects.toThrow(/already in the recovery queue/);
  const queued = await one(`select sum(recoverable_qty) q from recovery_recommendations where material_id = 11 and approval_status in ('Pending Review','Approved','Modified')`);
  expect(Number(queued.q)).toBe(1420);
});

test('executing a recovery updates stock and realized finance exactly once', async () => {
  // Sample recommendation 3: resale of FAB-PQ-230-OLI (material 13), already Approved.
  const stock = async () => Number((await one('select available_qty from materials where id = 13')).available_qty);
  const realized = async () => Number((await one('select coalesce(sum(realized_net_value), 0) v from recovery_actions')).v);
  const finance = async () => Number((await one(`select count(*) c from financial_records where material_id = 13 and is_realized`)).c);
  const [s0, r0, f0] = [await stock(), await realized(), await finance()];

  await expect(call('sm_execute_recovery', `1, '{"actualRecoveredQty":100,"realizedNetValue":500}'::jsonb`)).rejects.toThrow(/Only an approved recommendation/);
  await call('sm_execute_recovery', `3, '{"actualRecoveredQty":1200,"realizedNetValue":2300.5,"outcomeNotes":"Sold to stocklot buyer"}'::jsonb`);
  expect(await stock()).toBe(s0 - 1200);
  expect(await realized()).toBe(r0 + 2300.5);
  expect(await finance()).toBe(f0 + 1);
  expect((await one('select approval_status s from recovery_recommendations where id = 3')).s).toBe('Executed');

  await expect(call('sm_execute_recovery', `3, '{"actualRecoveredQty":1200,"realizedNetValue":2300.5}'::jsonb`)).rejects.toThrow(/already executed/);
  expect(await stock()).toBe(s0 - 1200);
  expect(await realized()).toBe(r0 + 2300.5);
  expect(await finance()).toBe(f0 + 1);
});

test('QC: a submission starts Pending, needs a reason to decide, and a material cannot substitute itself', async () => {
  await expect(call('sm_log_compatibility', `'{"sourceMaterialId":1,"candidateMaterialId":1,"qcStatus":"Approved"}'::jsonb`)).rejects.toThrow(/its own substitute/);
  const sub = await call<{ id: number; qcStatus: string }>('sm_log_compatibility', `'{"sourceMaterialId":1,"candidateMaterialId":10,"similarityScore":88,"qcStatus":"Approved"}'::jsonb`);
  expect(sub.qcStatus).toBe('Pending QC');
  await expect(call('sm_log_compatibility', `'{"sourceMaterialId":1,"candidateMaterialId":10}'::jsonb`)).rejects.toThrow(/already waiting/);
  await expect(call('sm_qc_decision', `${sub.id}, '{"decision":"Rejected"}'::jsonb`)).rejects.toThrow(/reason is required/);
  const done = await call<{ qcStatus: string }>('sm_qc_decision', `${sub.id}, '{"decision":"Approved","reason":"Lab dip and shrinkage test passed"}'::jsonb`);
  expect(done.qcStatus).toBe('Approved');
  await expect(call('sm_qc_decision', `${sub.id}, '{"decision":"Rejected","reason":"late"}'::jsonb`)).rejects.toThrow(/already approved/);
});

test('a transfer moves a batch between warehouses with paired movements and an unchanged total', async () => {
  const m = (await db.query<{ id: number; warehouse_id: number; batch_number: string }>(
    `select id, warehouse_id, batch_number from materials where available_qty - reserved_qty >= 50 and id not in (6, 9, 11, 13) order by id limit 1`,
  )).rows[0]!;
  const dest = Number((await one(`select id as c from warehouses where id <> ${m.warehouse_id} order by id limit 1`)).c);
  const total = async () => Number((await one(`select sum(available_qty) q from inventory_balances where material_id = ${m.id}`)).q);
  const at = async (wh: number) =>
    Number((await one(`select coalesce(sum(available_qty), 0) q from inventory_balances where material_id = ${m.id} and warehouse_id = ${wh}`)).q);
  const [t0, s0] = [await total(), await at(m.warehouse_id)];
  expect(await at(dest)).toBe(0);

  await call('sm_record_stock_movement', `'{"materialId":${m.id},"movementType":"TRANSFER_OUT","quantity":40,"targetWarehouseId":${dest},"referenceCode":"TRF-TEST-1"}'::jsonb`);
  expect(await at(m.warehouse_id)).toBe(s0 - 40);
  expect(await at(dest)).toBe(40);
  expect(await total()).toBe(t0);
  expect(Number((await one(`select available_qty from materials where id = ${m.id}`)).available_qty)).toBe(t0);

  const legs = (await db.query<{ movement_type: string; quantity: number; warehouse_id: number; batch_number: string; before_qty: number; after_qty: number }>(
    `select movement_type, quantity, warehouse_id, batch_number, before_qty, after_qty from stock_movements where reference_code = 'TRF-TEST-1' order by id`,
  )).rows;
  expect(legs.map((l) => l.movement_type)).toEqual(['TRANSFER_OUT', 'TRANSFER_IN']);
  expect(legs[0]).toMatchObject({ quantity: 40, warehouse_id: m.warehouse_id, batch_number: m.batch_number, before_qty: s0, after_qty: s0 - 40 });
  expect(legs[1]).toMatchObject({ quantity: 40, warehouse_id: dest, batch_number: m.batch_number, before_qty: 0, after_qty: 40 });

  await expect(call('sm_record_stock_movement', `'{"materialId":${m.id},"movementType":"TRANSFER_OUT","quantity":5}'::jsonb`)).rejects.toThrow(/destination warehouse/);
  await expect(call('sm_record_stock_movement', `'{"materialId":${m.id},"movementType":"TRANSFER_OUT","quantity":5,"targetWarehouseId":${m.warehouse_id}}'::jsonb`)).rejects.toThrow(/must be different/);
  await expect(call('sm_record_stock_movement', `'{"materialId":${m.id},"movementType":"TRANSFER_OUT","quantity":9999999,"targetWarehouseId":${dest}}'::jsonb`)).rejects.toThrow(/Negative stock is blocked/);
  expect(await total()).toBe(t0);
});

test('reserved stock cannot be issued, scrapped or recovered; only free stock leaves', async () => {
  const m = (await db.query<{ id: number; warehouse_id: number; available_qty: number }>(
    `select id, warehouse_id, available_qty from materials m where available_qty >= 100 and id not in (6, 9, 11, 13)
       and (select count(*) from inventory_balances b where b.material_id = m.id) = 1
       and not exists (select 1 from recovery_recommendations r where r.material_id = m.id) order by id limit 1`,
  )).rows[0]!;
  const avail = Number(m.available_qty);
  await call('sm_update_material', `${m.id}, '{"reservedQty":${avail - 10}}'::jsonb`);
  const bal = async () => (await db.query<{ available_qty: number; reserved_qty: number }>(`select available_qty, reserved_qty from inventory_balances where material_id = ${m.id}`)).rows[0]!;
  expect(await bal()).toMatchObject({ available_qty: avail, reserved_qty: avail - 10 });

  const mv = (type: string, qty: number) => `'{"materialId":${m.id},"movementType":"${type}","quantity":${qty},"referenceDate":"2026-11-20"}'::jsonb`;
  await expect(call('sm_record_stock_movement', mv('OUT', 11))).rejects.toThrow(/reserved stock cannot be issued/);
  await expect(call('sm_record_stock_movement', mv('SCRAP', 11))).rejects.toThrow(/reserved stock cannot be issued/);
  await expect(call('sm_record_stock_movement', mv('ADJUST', avail - 20))).rejects.toThrow(/Release the reservation/);
  expect(await bal()).toMatchObject({ available_qty: avail, reserved_qty: avail - 10 });

  // The 10 free units can go: 6 issued, 4 scrapped.
  const consumedBefore = Number((await one(`select coalesce(sum(consumed_qty), 0) q from inventory_snapshots where material_id = ${m.id} and period_ym = '2026-11'`)).q);
  await call('sm_record_stock_movement', mv('OUT', 6));
  await call('sm_record_stock_movement', mv('SCRAP', 4));
  expect(await bal()).toMatchObject({ available_qty: avail - 10, reserved_qty: avail - 10 });
  expect(Number((await one(`select available_qty from materials where id = ${m.id}`)).available_qty)).toBe(avail - 10);
  // The month's history follows the movement: only the issue counts as consumption.
  const snap = (await db.query<{ consumed_qty: number; closing_qty: number }>(
    `select consumed_qty, closing_qty from inventory_snapshots where material_id = ${m.id} and warehouse_id = ${m.warehouse_id} and period_ym = '2026-11'`,
  )).rows[0]!;
  expect(Number(snap.consumed_qty)).toBe(consumedBefore + 6);
  expect(Number(snap.closing_qty)).toBe(avail - 10);

  // An approved recovery cannot take the reserved remainder either.
  const rec = Number((await one(`insert into recovery_recommendations (material_id, strategy, recoverable_qty, gross_estimated_value, estimated_costs, net_estimated_value, value_type, assumptions_json, approval_status)
    values (${m.id}, 'Recycling', 5, 10, 1, 9, 'Recovery Revenue', '[]', 'Approved') returning id as c`)).c);
  await expect(call('sm_execute_recovery', `${rec}, '{"actualRecoveredQty":5,"realizedNetValue":9}'::jsonb`)).rejects.toThrow(/Reserved stock cannot be recovered/);
  await db.exec(`delete from recovery_recommendations where id = ${rec}`);

  // The table itself refuses a reservation above the balance or a negative balance.
  await expect(db.exec(`update inventory_balances set reserved_qty = available_qty + 1 where material_id = ${m.id}`)).rejects.toThrow(/reserved_within_available/);
  await expect(db.exec(`update inventory_balances set available_qty = -1, reserved_qty = 0 where material_id = ${m.id}`)).rejects.toThrow(/available_nonneg/);
});

test('material totals always equal the sum of their batch balances', async () => {
  const off = await one(`select count(*) c from materials m where abs(m.available_qty - coalesce((select sum(available_qty) from inventory_balances b where b.material_id = m.id), 0)) > 1e-6
     or abs(m.reserved_qty - coalesce((select sum(reserved_qty) from inventory_balances b where b.material_id = m.id), 0)) > 1e-6`);
  expect(Number(off.c)).toBe(0);
});

test('resetting the dataset is Admin-only and puts the sample stock back', async () => {
  const seedQty = Number((await one(`select (r->>'available_qty')::float8 as available_qty from dataset_baselines b, jsonb_array_elements(b.rows) r where b.table_name = 'materials' and (r->>'id')::int = 6`)).available_qty);
  expect(Number((await one('select available_qty from materials where id = 6')).available_qty)).toBe(seedQty + 500);

  const MANAGER = '00000000-0000-0000-0000-0000000000b2';
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values ('${MANAGER}', 'inventory@stockmind.ai', now());
    select set_config('test.uid', '${MANAGER}', false);
  `);
  await expect(call('sm_reset_dataset', `'restore_sample'`)).rejects.toThrow(/not authorized/);
  await db.exec(`select set_config('test.uid', '${ADMIN}', false)`);

  await call('sm_reset_dataset', `'restore_sample'`);
  expect(Number((await one('select available_qty from materials where id = 6')).available_qty)).toBe(seedQty);
  expect(Number((await one('select count(*) c from stock_movements where not is_synthetic')).c)).toBe(0);
  expect(Number((await one('select count(*) c from materials')).c)).toBe(26);
  // New records after a restore do not collide with restored ids.
  const po = await call<{ id: number }>('sm_create_purchase_order', `'{"materialId":6,"quantity":10}'::jsonb`);
  expect(po.id).toBeGreaterThan(0);

  await call('sm_reset_dataset', `'clear_all'`);
  expect(Number((await one('select count(*) c from materials')).c)).toBe(0);
  expect(Number((await one('select count(*) c from warehouses')).c)).toBeGreaterThan(0);
  await call('sm_reset_dataset', `'restore_sample'`);
  expect(Number((await one('select count(*) c from materials')).c)).toBe(26);
});

test('someone who is not on the team list cannot change anything', async () => {
  await db.exec(`select set_config('test.uid', '00000000-0000-0000-0000-0000000000ff', false)`);
  await expect(call('sm_create_purchase_order', `'{"materialId":6,"quantity":10}'::jsonb`)).rejects.toThrow(/not on the StockMind team list/);
  await db.exec(`select set_config('test.uid', '${ADMIN}', false)`);
});
