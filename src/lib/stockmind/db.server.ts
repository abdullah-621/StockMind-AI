// Server-only data access for the StockMind API. Every query runs as the signed-in caller,
// so row-level security and the role checks inside the sm_* database functions apply.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type {
  BuyerRestriction,
  MaterialRecord,
  MonthlyDemandPoint,
  UserRole,
} from "@/stockmind/engine/types";

export type Db = SupabaseClient;

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function isNewKey(value: string): boolean {
  return value.startsWith("sb_publishable_") || value.startsWith("sb_secret_");
}

export function createCallerClient(token: string): Db {
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !key) throw new ApiError(500, "Backend is not configured.");
  return createClient(url, key, {
    global: {
      headers: { Authorization: `Bearer ${token}` },
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        if (isNewKey(key) && headers.get("Authorization") === `Bearer ${key}`)
          headers.delete("Authorization");
        headers.set("apikey", key);
        return fetch(input, { ...init, headers });
      },
    },
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
  });
}

export interface SessionMember {
  id: number;
  email: string;
  fullName: string;
  department: string;
  role: UserRole;
  permissions: string[];
}

const refDateCache = new WeakMap<Db, Promise<string>>();

/**
 * The date the app treats as "today". While the synthetic sample is loaded this is the sample's last
 * movement date, so stock ages and open orders read as the dataset intends; otherwise the real date.
 */
export function validReferenceDateIso(value: string | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const date = new Date(`${trimmed}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== trimmed
    ? null
    : trimmed;
}

export function referenceDateIso(db?: Db): Promise<string> {
  const today = new Date().toISOString().slice(0, 10);
  const rawFixed = process.env["REFERENCE_DATE_ISO"];
  const fixed = validReferenceDateIso(rawFixed);
  if (rawFixed && !fixed) {
    console.error(
      "[StockMind] REFERENCE_DATE_ISO must be a real YYYY-MM-DD date; ignoring the invalid value.",
    );
  }
  if (fixed || !db) return Promise.resolve(fixed || today);
  let cached = refDateCache.get(db);
  if (!cached) {
    cached = (async () => {
      const { data, error } = await db
        .from("v_dataset_dates")
        .select("synthetic_end_date, has_synthetic_materials")
        .maybeSingle();
      if (error) raise(error, "Failed to load the dataset date.");
      return data?.has_synthetic_materials && data.synthetic_end_date
        ? String(data.synthetic_end_date).slice(0, 10)
        : today;
    })();
    refDateCache.set(db, cached);
  }
  return cached;
}

interface PgError {
  code?: string;
  message: string;
}

export function raise(error: PgError, fallback: string): never {
  const map: Record<string, number> = {
    SM400: 400,
    SM401: 403,
    SM403: 403,
    SM404: 404,
    SM409: 409,
  };
  const status = error.code ? map[error.code] : undefined;
  if (status) throw new ApiError(status, error.message);
  if (error.code === "23503") {
    throw new ApiError(
      409,
      "This record is still referenced by orders, BOMs or recovery history and cannot be removed.",
    );
  }
  console.error("[StockMind] database error", error.code, error.message);
  throw new ApiError(500, fallback);
}

export async function rpc<T>(
  db: Db,
  fn: string,
  args: Record<string, unknown> | undefined,
  fallback: string,
): Promise<T> {
  const { data, error } = await db.rpc(fn, args ?? {});
  if (error) raise(error, fallback);
  return data as T;
}

/** Reads every row of a query, page by page, so lists never stop at the 1,000-row response cap. */
export async function fetchAll<T>(
  build: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: unknown[] | null; error: PgError | null }>,
  fallback: string,
): Promise<T[]> {
  const pageSize = 1000;
  const out: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await build(from, from + pageSize - 1);
    if (error) raise(error, fallback);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < pageSize) break;
  }
  return out;
}

interface RawMaterialRow {
  id: number;
  sku: string;
  name: string;
  category_id: number;
  category_name: string;
  material_type: string;
  composition: string;
  color: string;
  color_family: string;
  gsm: number;
  width_inches: number;
  construction: string;
  quality_grade: "A" | "B" | "C";
  uom: "kg" | "meters" | "cones" | "pcs";
  available_qty: number;
  reserved_qty: number;
  warehouse_id: number;
  warehouse_code: string;
  warehouse_name: string;
  supplier_id: number;
  supplier_name: string;
  purchase_price: number;
  purchase_date: string;
  last_movement_date: string;
  batch_number: string;
  min_stock_level: number;
  lead_time_days: number;
  shelf_life_days: number | null;
  seasonal_peak_months: string;
  is_synthetic: boolean;
  shrinkage_pct: number | null;
  color_fastness_rating: number | null;
  stock_value: number | null;
  batch_count: number | null;
  warehouse_count: number | null;
}

function mapMaterialRow(r: RawMaterialRow): MaterialRecord {
  let peaks: number[] = [];
  try {
    peaks = JSON.parse(r.seasonal_peak_months || "[]") as number[];
  } catch {
    peaks = [];
  }
  return {
    id: r.id,
    sku: r.sku,
    name: r.name,
    categoryId: r.category_id,
    categoryName: r.category_name,
    materialType: r.material_type,
    composition: r.composition,
    color: r.color,
    colorFamily: r.color_family,
    gsm: Number(r.gsm),
    widthInches: Number(r.width_inches),
    construction: r.construction,
    qualityGrade: r.quality_grade,
    uom: r.uom,
    availableQty: Number(r.available_qty),
    reservedQty: Number(r.reserved_qty),
    warehouseId: r.warehouse_id,
    warehouseCode: r.warehouse_code,
    warehouseName: r.warehouse_name,
    supplierId: r.supplier_id,
    supplierName: r.supplier_name,
    purchasePrice: Number(r.purchase_price),
    purchaseDate: r.purchase_date,
    lastMovementDate: r.last_movement_date,
    batchNumber: r.batch_number,
    minStockLevel: Number(r.min_stock_level),
    leadTimeDays: Number(r.lead_time_days),
    shelfLifeDays: r.shelf_life_days,
    seasonalPeakMonths: peaks,
    isSynthetic: Boolean(r.is_synthetic),
    shrinkagePct:
      r.shrinkage_pct === null || r.shrinkage_pct === undefined ? null : Number(r.shrinkage_pct),
    colorFastnessRating:
      r.color_fastness_rating === null || r.color_fastness_rating === undefined
        ? null
        : Number(r.color_fastness_rating),
    stockValue: Number(r.stock_value ?? 0),
    batchCount: Number(r.batch_count ?? 0),
    warehouseCount: Number(r.warehouse_count ?? 0),
  };
}

export interface MaterialFilters {
  warehouseId?: number | undefined;
  categoryId?: number | undefined;
  search?: string | undefined;
}

export interface WarehouseStockRow {
  material_id: number;
  warehouse_id: number;
  warehouse_code: string;
  warehouse_name: string;
  available_qty: number;
  reserved_qty: number;
  stock_value: number;
  batch_count: number;
}

/** Stock per material and warehouse, summed from the batch balances. */
export async function getWarehouseStock(
  db: Db,
  warehouseId?: number,
): Promise<WarehouseStockRow[]> {
  return fetchAll<WarehouseStockRow>((from, to) => {
    let q = db.from("v_material_warehouse_stock").select("*");
    if (warehouseId) q = q.eq("warehouse_id", warehouseId);
    return q.order("material_id").order("warehouse_id").range(from, to);
  }, "Failed to load warehouse stock.");
}

export async function getAllMaterials(
  db: Db,
  filters: MaterialFilters = {},
): Promise<MaterialRecord[]> {
  const rows = await fetchAll<RawMaterialRow>((from, to) => {
    let q = db.from("v_materials").select("*");
    if (filters.categoryId) q = q.eq("category_id", filters.categoryId);
    const term = filters.search
      ?.trim()
      .replace(/[,()*%\\]/g, " ")
      .trim();
    if (term) {
      const p = `%${term}%`;
      q = q.or(
        `sku.ilike.${p},name.ilike.${p},color.ilike.${p},composition.ilike.${p},construction.ilike.${p}`,
      );
    }
    return q.order("id", { ascending: true }).range(from, to);
  }, "Failed to fetch materials.");
  const materials = rows.map(mapMaterialRow);
  if (!filters.warehouseId) return materials;
  // A warehouse filter shows only what that warehouse holds: its own quantities and value, from the batch balances.
  const stock = new Map(
    (await getWarehouseStock(db, filters.warehouseId)).map((r) => [r.material_id, r]),
  );
  return materials
    .filter((m) => stock.has(m.id))
    .map((m) => {
      const w = stock.get(m.id)!;
      return {
        ...m,
        availableQty: Number(w.available_qty),
        reservedQty: Number(w.reserved_qty),
        stockValue: Number(w.stock_value),
        batchCount: Number(w.batch_count),
        warehouseCount: 1,
        warehouseId: w.warehouse_id,
        warehouseCode: w.warehouse_code,
        warehouseName: w.warehouse_name,
      };
    });
}

export async function getMaterialById(db: Db, id: number): Promise<MaterialRecord | null> {
  const { data, error } = await db.from("v_materials").select("*").eq("id", id).maybeSingle();
  if (error) raise(error, "Failed to fetch material.");
  return data ? mapMaterialRow(data as RawMaterialRow) : null;
}

export interface HistoryRow {
  material_id: number;
  period_ym: string;
  consumed_qty: number;
  received_qty: number;
  snapshot_value: number;
}

/** Like fetchAll, but asks for the first few pages at once; used for the larger history reads. */
async function fetchAllParallel<T>(
  build: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: unknown[] | null; error: PgError | null }>,
  fallback: string,
  guessPages: number,
): Promise<T[]> {
  const pageSize = 1000;
  const first = await Promise.all(
    Array.from({ length: guessPages }, (_, i) => build(i * pageSize, (i + 1) * pageSize - 1)),
  );
  const out: T[] = [];
  for (const { data, error } of first) {
    if (error) raise(error, fallback);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < pageSize) return out;
  }
  for (let from = guessPages * pageSize; ; from += pageSize) {
    const { data, error } = await build(from, from + pageSize - 1);
    if (error) raise(error, fallback);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < pageSize) return out;
  }
}

/**
 * Monthly consumed, received and closing value per material: summed across warehouses, or for one
 * warehouse when a warehouse is given.
 */
export async function getMonthlyHistory(
  db: Db,
  opts: { warehouseId?: number | undefined; materialIds?: number[] } = {},
): Promise<HistoryRow[]> {
  const few = opts.materialIds && opts.materialIds.length <= 50 ? opts.materialIds : undefined;
  return fetchAllParallel<HistoryRow>(
    (from, to) => {
      if (opts.warehouseId) {
        let q = db
          .from("inventory_snapshots")
          .select("material_id, period_ym, consumed_qty, received_qty, snapshot_value, id")
          .eq("warehouse_id", opts.warehouseId);
        if (few) q = q.in("material_id", few);
        return q.order("material_id").order("period_ym").order("id").range(from, to);
      }
      let q = db
        .from("v_monthly_material_history")
        .select("material_id, period_ym, consumed_qty, received_qty, snapshot_value");
      if (few) q = q.in("material_id", few);
      return q.order("material_id").order("period_ym").range(from, to);
    },
    "Failed to load inventory history.",
    few ? 1 : 4,
  );
}

/** Consumption series per material from history rows. Months with no record count as zero. */
export function historyToDemandMap(
  rows: HistoryRow[],
  materialIds: number[],
): Map<number, MonthlyDemandPoint[]> {
  const map = new Map<number, MonthlyDemandPoint[]>();
  const wanted = new Set(materialIds);
  for (const r of rows) {
    if (!wanted.has(r.material_id)) continue;
    const list = map.get(r.material_id) ?? [];
    let last = list[list.length - 1]?.period;
    while (last && nextMonth(last) < r.period_ym) {
      last = nextMonth(last);
      list.push({ period: last, actualQty: 0 });
    }
    list.push({ period: r.period_ym, actualQty: Number(r.consumed_qty) });
    map.set(r.material_id, list);
  }
  return map;
}

export async function getMaterialSnapshotsMap(
  db: Db,
  materialIds: number[],
): Promise<Map<number, MonthlyDemandPoint[]>> {
  if (materialIds.length === 0) return new Map();
  return historyToDemandMap(await getMonthlyHistory(db, { materialIds }), materialIds);
}

function nextMonth(ym: string): string {
  const [y, m] = ym.split("-");
  const d = new Date(Date.UTC(Number(y), Number(m), 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export async function getMaterialSnapshots(
  db: Db,
  materialId: number,
): Promise<MonthlyDemandPoint[]> {
  return (await getMaterialSnapshotsMap(db, [materialId])).get(materialId) ?? [];
}

export interface BomRow {
  id: number;
  production_order_id: number;
  material_id: number;
  required_qty: number;
  allocated_qty: number;
  issued_qty: number;
  order_code: string;
  style_name: string;
  order_status: string;
  due_date: string;
  [key: string]: unknown;
}

export async function getOpenBomRows(db: Db): Promise<BomRow[]> {
  return fetchAll<BomRow>(
    (from, to) =>
      db
        .from("v_bom_items")
        .select("*")
        .in("order_status", ["Planned", "In Progress"])
        .order("id")
        .range(from, to),
    "Failed to load BOM commitments.",
  );
}

export async function getBomCommitmentsMap(db: Db): Promise<Map<number, number>> {
  const map = new Map<number, number>();
  for (const b of await getOpenBomRows(db)) {
    map.set(
      b.material_id,
      (map.get(b.material_id) ?? 0) + Math.max(0, Number(b.required_qty) - Number(b.allocated_qty)),
    );
  }
  return map;
}

/**
 * Known demand from open production orders: what each BOM line still has to be issued (required minus issued),
 * by the month the order is due. Anything already overdue falls in the first forecast month.
 */
export async function getOpenBomDemandByMonth(
  db: Db,
  materialId: number,
): Promise<Map<string, number>> {
  const rows = await fetchAll<BomRow>(
    (from, to) =>
      db
        .from("v_bom_items")
        .select("*")
        .eq("material_id", materialId)
        .in("order_status", ["Planned", "In Progress"])
        .order("id")
        .range(from, to),
    "Failed to load BOM demand.",
  );
  const map = new Map<string, number>();
  for (const b of rows) {
    const open = Math.max(0, Number(b.required_qty) - Number(b.issued_qty ?? 0));
    if (open <= 0) continue;
    const ym = String(b.due_date ?? "").slice(0, 7);
    map.set(ym, (map.get(ym) ?? 0) + open);
  }
  return map;
}

export interface BalanceRow {
  id: number;
  material_id: number;
  warehouse_id: number;
  warehouse_code: string;
  warehouse_name: string;
  batch_number: string;
  available_qty: number;
  reserved_qty: number;
  free_qty: number;
  unit_cost: number;
  uom: string;
  source: string;
}

export async function getMaterialBalances(db: Db, materialId: number): Promise<BalanceRow[]> {
  return fetchAll<BalanceRow>(
    (from, to) =>
      db
        .from("v_inventory_balances")
        .select("*")
        .eq("material_id", materialId)
        .order("warehouse_code")
        .order("batch_number")
        .order("id")
        .range(from, to),
    "Failed to load batch balances.",
  );
}

export async function getIncomingPoMap(db: Db): Promise<Map<number, number>> {
  const rows = await fetchAll<{ material_id: number; ordered_qty: number; received_qty: number }>(
    (from, to) =>
      db
        .from("v_purchase_order_items")
        .select("material_id, ordered_qty, received_qty, id")
        .in("po_status", ["Approved", "Ordered", "Partially Received"])
        .order("id")
        .range(from, to),
    "Failed to load incoming purchase orders.",
  );
  const map = new Map<number, number>();
  for (const r of rows) {
    map.set(
      r.material_id,
      (map.get(r.material_id) ?? 0) + Math.max(0, Number(r.ordered_qty) - Number(r.received_qty)),
    );
  }
  return map;
}

export async function getBuyerRestrictions(db: Db): Promise<
  Array<
    BuyerRestriction & {
      id: number;
      notes: string;
      isSynthetic: boolean;
      materialId: number | null;
    }
  >
> {
  const rows = await fetchAll<{
    id: number;
    buyer_name: string;
    rule_type: BuyerRestriction["ruleType"];
    rule_value: string;
    notes: string;
    is_synthetic: boolean;
    material_id: number | null;
  }>(
    (from, to) =>
      db.from("buyer_restrictions").select("*").order("buyer_name").order("id").range(from, to),
    "Failed to load buyer restrictions.",
  );
  return rows.map((r) => ({
    id: r.id,
    buyerName: r.buyer_name,
    ruleType: r.rule_type,
    ruleValue: r.rule_value,
    notes: r.notes,
    isSynthetic: r.is_synthetic,
    materialId: r.material_id,
  }));
}

export interface AssumptionRow {
  key: string;
  label: string;
  value: number;
  unit: string;
  sort_order: number;
  updated_at: string;
}

export async function getRecoveryAssumptionRows(db: Db): Promise<AssumptionRow[]> {
  const { data, error } = await db
    .from("recovery_assumptions")
    .select("key, label, value, unit, sort_order, updated_at")
    .order("sort_order");
  if (error) raise(error, "Failed to load recovery assumptions.");
  return (data ?? []) as AssumptionRow[];
}

export async function getRecoveryAssumptions(db: Db): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const r of await getRecoveryAssumptionRows(db)) out[r.key] = Number(r.value);
  return out;
}

/** Quantity per material already sitting in the recovery queue (not rejected, not executed). */
export async function getQueuedRecoveryMap(db: Db): Promise<Map<number, number>> {
  const rows = await fetchAll<{ material_id: number; recoverable_qty: number }>(
    (from, to) =>
      db
        .from("recovery_recommendations")
        .select("material_id, recoverable_qty, id")
        .in("approval_status", ["Pending Review", "Approved", "Modified"])
        .order("id")
        .range(from, to),
    "Failed to load the recovery queue.",
  );
  const map = new Map<number, number>();
  for (const r of rows)
    map.set(r.material_id, (map.get(r.material_id) ?? 0) + Number(r.recoverable_qty));
  return map;
}

export async function getOrderBuyerMap(db: Db): Promise<Map<string, string>> {
  const rows = await fetchAll<{ order_code: string; buyer_name: string }>(
    (from, to) =>
      db.from("production_orders").select("order_code, buyer_name, id").order("id").range(from, to),
    "Failed to load production orders.",
  );
  return new Map(rows.map((r) => [r.order_code, r.buyer_name]));
}

/** Latest QC status per "source:candidate" pair. */
export async function getQcStatusMap(
  db: Db,
): Promise<Map<string, "Approved" | "Pending QC" | "Rejected">> {
  const rows = await fetchAll<{
    source_material_id: number;
    candidate_material_id: number;
    qc_status: "Approved" | "Pending QC" | "Rejected";
  }>(
    (from, to) =>
      db
        .from("material_compatibility")
        .select("source_material_id, candidate_material_id, qc_status, id")
        .order("id")
        .range(from, to),
    "Failed to load QC decisions.",
  );
  const map = new Map<string, "Approved" | "Pending QC" | "Rejected">();
  for (const r of rows) map.set(`${r.source_material_id}:${r.candidate_material_id}`, r.qc_status);
  return map;
}
