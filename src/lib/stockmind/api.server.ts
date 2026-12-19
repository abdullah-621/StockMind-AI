// The StockMind /api/* contract from the original Express server, served from Cloud.
import {
  simulateProductionReuse,
  RECOVERY_ENGINE_VERSION,
} from "@/stockmind/engine/recoveryEngine";
import { RISK_ENGINE_NAME, RISK_ENGINE_VERSION } from "@/stockmind/engine/riskEngine";
import type { ForecastModelName, MaterialSpecQuery } from "@/stockmind/engine/types";
import { bookValue, totalInventoryValue as sumInventoryValue } from "@/stockmind/engine/valuation";
import {
  ApiError,
  createCallerClient,
  fetchAll,
  getAllMaterials,
  getBuyerRestrictions,
  getRecoveryAssumptionRows,
  getRecoveryAssumptions,
  getMaterialBalances,
  getMaterialById,
  getMaterialSnapshots,
  getWarehouseStock,
  raise,
  referenceDateIso,
  rpc,
  type Db,
  type SessionMember,
} from "./db.server";
import {
  buildLiveAlerts,
  computeExcessForMaterial,
  computeAllRiskAssessments,
  computeCompatibilityMatches,
  computeInventoryAnalytics,
  computeMaterialForecast,
  computeRecoveryEvaluationForMaterial,
  computeReorderRecommendations,
} from "./services.server";
import { runCopilotQuery } from "./copilot.server";
import { mlServiceStatus } from "./ml.server";

type Body = Record<string, unknown>;

interface Ctx {
  db: Db;
  user: SessionMember;
  params: string[];
  query: URLSearchParams;
  body: Body;
}

type Handler = (ctx: Ctx) => Promise<unknown>;

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "x-frame-options": "DENY",
    },
  });

const num = (v: string | null | undefined): number | undefined => {
  if (v === null || v === undefined || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

async function list<T>(db: Db, table: string, fallback: string, order = "id"): Promise<T[]> {
  return fetchAll<T>(
    (from, to) => db.from(table).select("*").order(order, { ascending: true }).range(from, to),
    fallback,
  );
}

const routes: Array<{ method: string; pattern: RegExp; status?: number; handler: Handler }> = [];
const route = (method: string, path: string, handler: Handler, status?: number) => {
  const pattern = new RegExp("^" + path.replace(/:[a-zA-Z]+/g, "([^/]+)") + "$");
  routes.push({ method, pattern, handler, ...(status ? { status } : {}) });
};

// ---------- Auth & users ----------
route("GET", "/auth/me", async ({ user }) => ({ user }));
route("POST", "/auth/session-start", async ({ db }) => {
  await rpc(db, "sm_log_login", undefined, "Failed to record sign-in.");
  return { success: true };
});
route("GET", "/auth/demo-accounts", async ({ db, user }) => {
  requireAdmin(user);
  const { data, error } = await db
    .from("v_team_members")
    .select("id, full_name, email, department, role")
    .eq("is_active", true)
    .order("id");
  if (error) raise(error, "Failed to fetch team accounts.");
  return { accounts: data };
});
route("GET", "/users", async ({ db, user }) => {
  requireAdmin(user);
  const [users, roles] = await Promise.all([
    db.from("v_team_members").select("*").order("id"),
    db.from("roles").select("id, name, description").order("id"),
  ]);
  if (users.error) raise(users.error, "Failed to fetch users.");
  if (roles.error) raise(roles.error, "Failed to fetch users.");
  return { users: users.data, roles: roles.data };
});
route(
  "POST",
  "/users",
  async ({ db, body }) => rpc(db, "sm_add_team_member", { p: body }, "Failed to add team member."),
  201,
);
route("PATCH", "/users/:id/role", async ({ db, params, body }) =>
  rpc(
    db,
    "sm_update_member_role",
    { p_member_id: Number(params[0]), p_role: String(body["roleName"] ?? "") },
    "Failed to update user role.",
  ),
);

function requireAdmin(user: SessionMember) {
  if (user.role !== "Admin") {
    throw new ApiError(
      403,
      `Role '${user.role}' is not authorized for this operation. Required: Admin.`,
    );
  }
}

// ---------- Master data ----------
route("GET", "/warehouses", async ({ db }) => ({
  warehouses: await list(db, "v_warehouses", "Failed to fetch warehouses."),
}));
route("GET", "/suppliers", async ({ db }) => ({
  suppliers: await list(db, "suppliers", "Failed to fetch suppliers."),
}));
route("GET", "/categories", async ({ db }) => ({
  categories: await list(db, "material_categories", "Failed to fetch categories."),
}));

// ---------- Materials ----------
route("GET", "/materials", async ({ db, query }) => {
  const warehouseId = num(query.get("warehouseId"));
  const categoryId = num(query.get("categoryId"));
  const search = query.get("search") ?? undefined;
  const [materials, risks] = await Promise.all([
    getAllMaterials(db, { warehouseId, categoryId, search }),
    computeAllRiskAssessments(db, { warehouseId, categoryId }),
  ]);
  const riskMap = new Map(risks.map((r) => [r.materialId, r]));
  return { materials: materials.map((m) => ({ ...m, risk: riskMap.get(m.id) ?? null })) };
});
route("GET", "/materials/:id", async ({ db, params }) => {
  const id = Number(params[0]);
  const mat = await getMaterialById(db, id);
  if (!mat) throw new ApiError(404, "Material not found.");
  const [snapshots, balances, movements, risks] = await Promise.all([
    getMaterialSnapshots(db, id),
    getMaterialBalances(db, id),
    db
      .from("v_stock_movements")
      .select("*")
      .eq("material_id", id)
      .order("movement_date", { ascending: false })
      .order("id", { ascending: false })
      .limit(25),
    computeAllRiskAssessments(db),
  ]);
  if (movements.error) raise(movements.error, "Failed to fetch material.");
  return {
    material: mat,
    snapshots,
    balances,
    movements: movements.data,
    risk: risks.find((r) => r.materialId === id) ?? null,
  };
});
route(
  "POST",
  "/materials",
  async ({ db, body }) => {
    const res = await rpc<{ id: number }>(
      db,
      "sm_create_material",
      { p: { ...body, referenceDate: await referenceDateIso(db) } },
      "Failed to create material.",
    );
    return { material: await getMaterialById(db, res.id) };
  },
  201,
);
route("PUT", "/materials/:id", async ({ db, params, body }) => {
  const id = Number(params[0]);
  await rpc(db, "sm_update_material", { p_id: id, p: body }, "Failed to update material.");
  return { material: await getMaterialById(db, id) };
});
route("DELETE", "/materials/:id", async ({ db, params }) =>
  rpc(db, "sm_delete_material", { p_id: Number(params[0]) }, "Failed to delete material."),
);
route("POST", "/materials/import", async ({ db, body }) => {
  const rows = validateMaterialImportRows(body["rows"]);
  return rpc(
    db,
    "sm_import_materials",
    { p_rows: rows, p_reference_date: await referenceDateIso(db) },
    "Import failed due to server error.",
  );
});

/** Server-side guard for factory CSV/Excel imports; the DB function still enforces role and duplicates. */
function validateMaterialImportRows(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ApiError(400, "Import payload must include at least one row.");
  }
  if (value.length > 1000) {
    throw new ApiError(400, "Import at most 1,000 rows at a time. Split the file and try again.");
  }
  const numericFields = [
    "gsm",
    "widthInches",
    "availableQty",
    "purchasePrice",
    "minStockLevel",
    "leadTimeDays",
  ];
  return value.map((row, index) => {
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      throw new ApiError(400, `Import row ${index + 2} must be an object.`);
    }
    const record = row as Record<string, unknown>;
    const sku = String(record["sku"] ?? record["SKU"] ?? "").trim();
    const name = String(record["name"] ?? record["Name"] ?? record["Material Name"] ?? "").trim();
    if (!sku || !name)
      throw new ApiError(400, `Import row ${index + 2}: SKU and Material Name are required.`);
    if (sku.length > 80 || name.length > 200) {
      throw new ApiError(400, `Import row ${index + 2}: SKU or Material Name is too long.`);
    }
    for (const field of numericFields) {
      const raw = record[field];
      if (raw !== undefined && raw !== null && raw !== "") {
        const numeric = Number(raw);
        if (!Number.isFinite(numeric) || numeric < 0) {
          throw new ApiError(
            400,
            `Import row ${index + 2}: ${field} must be a number of 0 or more.`,
          );
        }
      }
    }
    return record;
  });
}

// ---------- Stock movements ----------
route("GET", "/stock-movements", async ({ db, query }) => {
  let q = db.from("v_stock_movements").select("*");
  const materialId = num(query.get("materialId"));
  const movementType = query.get("movementType");
  if (materialId) q = q.eq("material_id", materialId);
  if (movementType && movementType !== "ALL") q = q.eq("movement_type", movementType);
  if (query.get("all") === "1") {
    // Full export: every matching row, read page by page.
    const rows = await fetchAll<Record<string, unknown>>((from, to) => {
      let fq = db.from("v_stock_movements").select("*");
      if (materialId) fq = fq.eq("material_id", materialId);
      if (movementType && movementType !== "ALL") fq = fq.eq("movement_type", movementType);
      return fq
        .order("movement_date", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to);
    }, "Failed to fetch stock movements.");
    return { movements: rows.map((m) => ({ ...m, is_synthetic: m["is_synthetic"] ? 1 : 0 })) };
  }
  const { data, error } = await q
    .order("movement_date", { ascending: false })
    .order("id", { ascending: false })
    .limit(200);
  if (error) raise(error, "Failed to fetch stock movements.");
  return { movements: (data ?? []).map((m) => ({ ...m, is_synthetic: m.is_synthetic ? 1 : 0 })) };
});
route(
  "POST",
  "/stock-movements",
  async ({ db, body }) => {
    const res = await rpc<{ movementId: number; materialId: number }>(
      db,
      "sm_record_stock_movement",
      { p: { ...body, referenceDate: await referenceDateIso(db) } },
      "Failed to record stock movement.",
    );
    return { movementId: res.movementId, material: await getMaterialById(db, res.materialId) };
  },
  201,
);

// ---------- Production & purchase orders ----------
route("GET", "/production-orders", async ({ db }) => {
  const [orders, boms] = await Promise.all([
    list<Record<string, unknown>>(
      db,
      "v_production_orders",
      "Failed to fetch production orders.",
      "due_date",
    ),
    list<Record<string, unknown>>(db, "v_bom_items", "Failed to fetch production orders."),
  ]);
  const byOrder = new Map<number, Record<string, unknown>[]>();
  for (const b of boms) {
    const id = Number(b["production_order_id"]);
    byOrder.set(id, [...(byOrder.get(id) ?? []), b]);
  }
  return {
    productionOrders: orders.map((o) => ({ ...o, bomItems: byOrder.get(Number(o["id"])) ?? [] })),
  };
});
route("GET", "/purchase-orders", async ({ db }) => {
  const [pos, items] = await Promise.all([
    fetchAll<Record<string, unknown>>(
      (from, to) =>
        db
          .from("v_purchase_orders")
          .select("*")
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .range(from, to),
      "Failed to fetch purchase orders.",
    ),
    list<Record<string, unknown>>(db, "v_purchase_order_items", "Failed to fetch purchase orders."),
  ]);
  const byPo = new Map<number, Record<string, unknown>[]>();
  for (const it of items) {
    const id = Number(it["purchase_order_id"]);
    byPo.set(id, [...(byPo.get(id) ?? []), it]);
  }
  return { purchaseOrders: pos.map((p) => ({ ...p, items: byPo.get(Number(p["id"])) ?? [] })) };
});
route(
  "POST",
  "/purchase-orders",
  async ({ db, body }) =>
    rpc(
      db,
      "sm_create_purchase_order",
      { p: { ...body, referenceDate: await referenceDateIso(db) } },
      "Failed to create purchase order.",
    ),
  201,
);
route("PATCH", "/purchase-orders/:id/status", async ({ db, params, body }) =>
  rpc(
    db,
    "sm_update_po_status",
    { p_id: Number(params[0]), p_status: String(body["status"] ?? "") },
    "Failed to update purchase order status.",
  ),
);

route("POST", "/purchase-orders/:id/receive", async ({ db, params, body }) =>
  rpc(
    db,
    "sm_receive_po",
    { p_id: Number(params[0]), p: { ...body, referenceDate: await referenceDateIso(db) } },
    "Failed to receive purchase order.",
  ),
);

// ---------- Forecasting, risk & reorder ----------
route("GET", "/forecasting/:materialId", async ({ db, params, query }) => {
  const horizon = Math.min(12, Math.max(1, num(query.get("horizon")) ?? 3));
  const model = (query.get("model") || undefined) as ForecastModelName | undefined;
  const forecast = await computeMaterialForecast(db, Number(params[0]), horizon, model);
  if (!forecast) throw new ApiError(404, "Material not found.");
  return { forecast };
});
route(
  "POST",
  "/forecasting/:materialId/runs",
  async ({ db, params, body }) => {
    const horizon = Math.min(12, Math.max(1, Number(body["horizon"]) || 3));
    const model = (body["model"] || undefined) as ForecastModelName | undefined;
    const f = await computeMaterialForecast(db, Number(params[0]), horizon, model);
    if (!f) throw new ApiError(404, "Material not found.");
    const selected = f.evaluations.find((e) => e.modelName === f.selectedModel);
    const res = await rpc<{ runId: number }>(
      db,
      "sm_save_forecast_run",
      {
        p: {
          engineName: f.engineName,
          engineVersion: f.modelVersion,
          params: {
            materialId: f.materialId,
            sku: f.sku,
            horizonMonths: f.horizonMonths,
            model: f.selectedModel,
            modelChosenBy: f.modelChosenBy,
            validation: f.validation,
            zeroDemand: f.zeroDemand,
          },
          metrics: { evaluations: f.evaluations },
          rows: f.series
            .filter((p) => p.isForecast)
            .map((p) => ({
              materialId: f.materialId,
              modelName: f.selectedModel,
              period: p.period,
              forecastQty: p.forecastQty ?? 0,
              lowerBound: p.lowerBound ?? 0,
              upperBound: p.upperBound ?? 0,
              wape: selected?.wape ?? 0,
            })),
        },
      },
      "Failed to save the forecast run.",
    );
    return { runId: res.runId, forecast: f };
  },
  201,
);
route("GET", "/engine-runs", async ({ db, query }) => {
  const kind = query.get("kind") === "forecast" ? "forecast" : "risk";
  const { data, error } = await db
    .from("v_engine_runs")
    .select("*")
    .eq("engine_kind", kind)
    .order("id", { ascending: false })
    .limit(20);
  if (error) raise(error, "Failed to load saved runs.");
  const parse = (t: unknown) => {
    try {
      return JSON.parse(String(t || "{}")) as unknown;
    } catch {
      return {};
    }
  };
  return {
    runs: (data ?? []).map((r) => ({
      ...r,
      params: parse(r.params_json),
      metrics: parse(r.metrics_json),
    })),
  };
});
route(
  "POST",
  "/inventory-risk/runs",
  async ({ db, query }) => {
    const scope = {
      warehouseId: num(query.get("warehouseId")),
      categoryId: num(query.get("categoryId")),
    };
    const risks = await computeAllRiskAssessments(db, scope);
    if (risks.length === 0) throw new ApiError(400, "There are no materials to assess.");
    const byCategory: Record<string, number> = {};
    for (const r of risks) byCategory[r.riskCategory] = (byCategory[r.riskCategory] ?? 0) + 1;
    return rpc(
      db,
      "sm_save_risk_run",
      {
        p: {
          engineName: RISK_ENGINE_NAME,
          engineVersion: RISK_ENGINE_VERSION,
          params: { referenceDate: await referenceDateIso(db), ...scope },
          metrics: { byCategory },
          rows: risks.map((r) => ({
            materialId: r.materialId,
            riskCategory: r.riskCategory,
            riskScore: r.riskScore,
            explanation: r.explanation,
            details: {
              contributions: r.contributions,
              recommendedAction: r.recommendedAction,
              monthsOfSupply: r.monthsOfSupply,
              upcomingBomQty: r.upcomingBomQty,
              inventoryValue: r.inventoryValue,
            },
          })),
        },
      },
      "Failed to save the risk assessment run.",
    );
  },
  201,
);
route("GET", "/inventory-risk", async ({ db, query }) => ({
  assessments: await computeAllRiskAssessments(db, {
    warehouseId: num(query.get("warehouseId")),
    categoryId: num(query.get("categoryId")),
  }),
}));
route("GET", "/inventory-risk/reorders", async ({ db, query }) => ({
  reorders: await computeReorderRecommendations(
    db,
    { warehouseId: num(query.get("warehouseId")), categoryId: num(query.get("categoryId")) },
    {
      demandMultiplier: num(query.get("demandMultiplier")) ?? 1,
      leadTimeDeltaDays: num(query.get("leadTimeDeltaDays")) ?? 0,
      serviceLevelZ: num(query.get("serviceLevelZ")) ?? 1.65,
    },
  ),
}));

// ---------- Material compatibility ----------
route("POST", "/material-matching/search", async ({ db, body: q }) => {
  if (!q["categoryName"] || !q["composition"]) {
    throw new ApiError(400, "Category and composition are required for compatibility matching.");
  }
  const spec: MaterialSpecQuery = {
    categoryName: String(q["categoryName"]),
    composition: String(q["composition"]),
    color: String(q["color"] ?? ""),
    colorFamily: String(q["colorFamily"] ?? ""),
    gsm: Number(q["gsm"] ?? 0),
    widthInches: Number(q["widthInches"] ?? 0),
    construction: String(q["construction"] ?? ""),
    minQualityGrade: (["A", "B", "C"].includes(String(q["minQualityGrade"]))
      ? q["minQualityGrade"]
      : "B") as "A" | "B" | "C",
    strictComposition: Boolean(q["strictComposition"]),
    shrinkagePct:
      q["shrinkagePct"] === null || q["shrinkagePct"] === undefined || q["shrinkagePct"] === ""
        ? null
        : Number(q["shrinkagePct"]),
    colorFastnessRating:
      q["colorFastnessRating"] === null ||
      q["colorFastnessRating"] === undefined ||
      q["colorFastnessRating"] === ""
        ? null
        : Number(q["colorFastnessRating"]),
  };
  const tol = Number(q["gsmTolerancePct"]);
  if (
    Number.isFinite(tol) &&
    tol >= 0 &&
    q["gsmTolerancePct"] !== "" &&
    q["gsmTolerancePct"] !== null &&
    q["gsmTolerancePct"] !== undefined
  )
    spec.gsmTolerancePct = tol;
  if (q["buyerName"]) spec.buyerName = String(q["buyerName"]);
  if (q["targetMaterialId"]) spec.targetMaterialId = Number(q["targetMaterialId"]);
  if (Number(q["requiredQty"]) > 0) spec.requiredQty = Number(q["requiredQty"]);
  return computeCompatibilityMatches(db, spec);
});
route("GET", "/material-matching/approvals", async ({ db }) => ({
  approvals: await fetchAll(
    (from, to) =>
      db
        .from("v_compatibility_approvals")
        .select("*")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to),
    "Failed to fetch compatibility approvals.",
  ),
}));
route(
  "POST",
  "/material-matching/approvals",
  async ({ db, body }) =>
    rpc(db, "sm_log_compatibility", { p: body }, "Failed to log compatibility approval."),
  201,
);

route("PATCH", "/material-matching/approvals/:id/decision", async ({ db, params, body }) =>
  rpc(
    db,
    "sm_qc_decision",
    { p_id: Number(params[0]), p: body },
    "Failed to record the QC decision.",
  ),
);
route("GET", "/buyer-restrictions", async ({ db }) => ({
  restrictions: await getBuyerRestrictions(db),
}));
route(
  "POST",
  "/buyer-restrictions",
  async ({ db, body }) =>
    rpc(db, "sm_add_buyer_restriction", { p: body }, "Failed to add buyer restriction."),
  201,
);
route("DELETE", "/buyer-restrictions/:id", async ({ db, params }) =>
  rpc(
    db,
    "sm_delete_buyer_restriction",
    { p_id: Number(params[0]) },
    "Failed to remove buyer restriction.",
  ),
);

// ---------- Recovery ----------
route("GET", "/recovery/recommendations", async ({ db }) => {
  const [recs, actions] = await Promise.all([
    fetchAll<Record<string, unknown>>(
      (from, to) =>
        db
          .from("v_recovery_recommendations")
          .select("*")
          .order("net_estimated_value", { ascending: false })
          .order("id")
          .range(from, to),
      "Failed to fetch recovery recommendations.",
    ),
    fetchAll<Record<string, unknown>>(
      (from, to) =>
        db
          .from("v_recovery_actions")
          .select("*")
          .order("executed_at", { ascending: false })
          .order("id")
          .range(from, to),
      "Failed to fetch recovery recommendations.",
    ),
  ]);
  return {
    recommendations: recs.map((r) => {
      let assumptions: unknown = [];
      try {
        assumptions = JSON.parse(String(r["assumptions_json"] || "[]"));
      } catch {
        assumptions = [];
      }
      let assumptionSettings: unknown = {};
      try {
        assumptionSettings = JSON.parse(String(r["assumption_settings_json"] || "{}"));
      } catch {
        assumptionSettings = {};
      }
      return { ...r, assumptions, assumptionSettings };
    }),
    actions,
  };
});
route("GET", "/recovery/evaluate/:materialId", async ({ db, params }) => {
  const evaluation = await computeRecoveryEvaluationForMaterial(db, Number(params[0]));
  if (!evaluation) throw new ApiError(404, "Material not found.");
  return { evaluation };
});
route(
  "POST",
  "/recovery/recommendations",
  async ({ db, body }) => {
    // The figures are recomputed here from current stock and settings, never taken from the browser.
    const evaluation = await computeRecoveryEvaluationForMaterial(db, Number(body["materialId"]));
    if (!evaluation) throw new ApiError(404, "Material not found.");
    const opt = evaluation.options.find((o) => o.strategy === String(body["strategy"] ?? ""));
    if (!opt) throw new ApiError(400, "Unknown recovery strategy.");
    if (!opt.feasible || opt.recoverableQty <= 0) {
      throw new ApiError(
        409,
        evaluation.excess.excessQty <= 0
          ? `No unqueued excess quantity is left for ${evaluation.sku}. ${evaluation.excess.explanation}`
          : opt.feasibilityReason,
      );
    }
    return rpc(
      db,
      "sm_create_recovery",
      {
        p: {
          materialId: evaluation.materialId,
          strategy: opt.strategy,
          recoverableQty: opt.recoverableQty,
          grossEstimatedValue: opt.grossEstimatedValue,
          estimatedCosts: opt.estimatedCosts,
          netEstimatedValue: opt.netRecoveryValue,
          valueType: opt.valueType,
          assumptions: [
            ...opt.assumptions,
            ...opt.costItems.map((c) => `Cost: ${c.label} $${c.amount.toFixed(2)}`),
          ],
          targetReference: opt.targetReference,
          targetMaterialId: opt.targetMaterialId,
          notes: opt.feasibilityReason,
          assumptionSettings: {
            engineVersion: RECOVERY_ENGINE_VERSION,
            ...evaluation.assumptionSettings,
          },
        },
      },
      "Failed to create recovery recommendation.",
    );
  },
  201,
);
route("PATCH", "/recovery/recommendations/:id/decision", async ({ db, params, body }) =>
  rpc(
    db,
    "sm_recovery_decision",
    { p_id: Number(params[0]), p: body },
    "Failed to update recovery decision.",
  ),
);
route("POST", "/recovery/recommendations/:id/execute", async ({ db, params, body }) =>
  rpc(
    db,
    "sm_execute_recovery",
    { p_id: Number(params[0]), p: { ...body, referenceDate: await referenceDateIso(db) } },
    "Failed to execute recovery action.",
  ),
);

// ---------- Financial ----------
route("GET", "/financial/summary", async ({ db, query }) => {
  const rate = num(query.get("holdingRate")) ?? 0.18;
  const [materials, risks, recs, actions] = await Promise.all([
    getAllMaterials(db),
    computeAllRiskAssessments(db),
    fetchAll<{ net_estimated_value: number; approval_status: string }>(
      (from, to) =>
        db
          .from("recovery_recommendations")
          .select("net_estimated_value, approval_status, id")
          .order("id")
          .range(from, to),
      "Failed to compute financial summary.",
    ),
    fetchAll<{ realized_net_value: number }>(
      (from, to) =>
        db.from("recovery_actions").select("realized_net_value, id").order("id").range(from, to),
      "Failed to compute financial summary.",
    ),
  ]);
  const riskMap = new Map(risks.map((r) => [r.materialId, r]));
  let total = 0;
  let blocked = 0;
  let dead = 0;
  let excess = 0;
  const breakdown = materials.map((m) => {
    const val = bookValue(m);
    const r = riskMap.get(m.id);
    const cat = r?.riskCategory ?? "Healthy Stock";
    total += val;
    if (
      ["Slow-Moving Stock", "Excess Stock", "Potential Dead Stock", "Critical Overstock"].includes(
        cat,
      )
    )
      blocked += val;
    if (cat === "Potential Dead Stock") dead += val;
    if (cat === "Critical Overstock" || cat === "Excess Stock") excess += val;
    return {
      materialId: m.id,
      sku: m.sku,
      name: m.name,
      warehouseCode: m.warehouseCode,
      riskCategory: cat,
      bookValue: val,
      annualHoldingCost: Number((val * rate).toFixed(2)),
      monthsOfSupply: r?.monthsOfSupply ?? 0,
    };
  });
  const pipeline = recs
    .filter((r) => ["Pending Review", "Approved", "Modified"].includes(r.approval_status))
    .reduce((s, r) => s + Number(r.net_estimated_value), 0);
  const realized = actions.reduce((s, a) => s + Number(a.realized_net_value), 0);
  return {
    summary: {
      totalInventoryValue: sumInventoryValue(materials),
      blockedWorkingCapital: Number(blocked.toFixed(2)),
      potentialDeadStockValue: Number(dead.toFixed(2)),
      excessOverstockValue: Number(excess.toFixed(2)),
      annualHoldingRatePct: Number((rate * 100).toFixed(1)),
      estimatedAnnualHoldingCost: Number((total * rate).toFixed(2)),
      blockedAnnualHoldingCost: Number((blocked * rate).toFixed(2)),
      estimatedPipelineRecoveryValue: Number(pipeline.toFixed(2)),
      realizedRecoveryValue: Number(realized.toFixed(2)),
    },
    breakdown: breakdown.sort((a, b) => b.bookValue - a.bookValue),
  };
});
route("POST", "/financial/simulate-reuse", async ({ db, body: b }) => {
  const mat = await getMaterialById(db, Number(b["sourceMaterialId"]));
  if (!mat) throw new ApiError(404, "Source material not found.");
  const excess = await computeExcessForMaterial(db, mat, await getRecoveryAssumptions(db));
  const simulation = simulateProductionReuse({
    sourceMaterialId: mat.id,
    sourceMaterialName: mat.name,
    sourceUnitPrice: mat.purchasePrice,
    availableExcessQty: excess.excessQty,
    requiredQty: Math.max(1, Number(b["requiredQty"] || 500)),
    newPurchaseUnitPrice: Math.max(
      0.01,
      Number(b["newPurchaseUnitPrice"] || mat.purchasePrice * 1.05),
    ),
    reprocessingCostPerUnit: Math.max(0, Number(b["reprocessingCostPerUnit"] ?? 0.35)),
    handlingAndTransferCost: Math.max(0, Number(b["handlingAndTransferCost"] ?? 60)),
  });
  return { simulation, sourceMaterial: mat, excess };
});

// ---------- Dashboard ----------
route("GET", "/analytics/dashboard", async ({ db, query }) => {
  const warehouseId = num(query.get("warehouseId"));
  const categoryId = num(query.get("categoryId"));
  const inScope = (r: { warehouse_id: number; category_id: number }) =>
    (!warehouseId || r.warehouse_id === warehouseId) &&
    (!categoryId || r.category_id === categoryId);

  const [
    { materials, risks, reorders, history: snapshots },
    recRows,
    realizedRows,
    warehouseStock,
  ] = await Promise.all([
    computeInventoryAnalytics(db, { warehouseId, categoryId }),
    fetchAll<{
      strategy: string;
      net_estimated_value: number;
      approval_status: string;
      warehouse_id: number;
      category_id: number;
    }>(
      (from, to) =>
        db
          .from("v_recovery_recommendations")
          .select("strategy, net_estimated_value, approval_status, warehouse_id, category_id, id")
          .order("id")
          .range(from, to),
      "Failed to compute dashboard analytics.",
    ),
    fetchAll<{ realized_net_value: number; warehouse_id: number; category_id: number }>(
      (from, to) =>
        db
          .from("v_recovery_actions")
          .select("realized_net_value, warehouse_id, category_id, id")
          .order("id")
          .range(from, to),
      "Failed to compute dashboard analytics.",
    ),
    getWarehouseStock(db, warehouseId),
  ]);

  const totalInventoryValue = sumInventoryValue(materials);
  const slowMovingValue = risks
    .filter((r) => r.riskCategory === "Slow-Moving Stock")
    .reduce((s, r) => s + r.inventoryValue, 0);
  const deadStockValue = risks
    .filter((r) => r.riskCategory === "Potential Dead Stock")
    .reduce((s, r) => s + r.inventoryValue, 0);
  // Quantities are never added across units of measure: kg, meters and pieces are reported side by side.
  const matById = new Map(materials.map((m) => [m.id, m]));
  const availableByUom: Record<string, number> = {};
  const reservedByUom: Record<string, number> = {};
  const excessByUom: Record<string, number> = {};
  for (const m of materials) {
    availableByUom[m.uom] = (availableByUom[m.uom] ?? 0) + m.availableQty;
    reservedByUom[m.uom] = (reservedByUom[m.uom] ?? 0) + m.reservedQty;
  }
  for (const r of risks) {
    if (!["Excess Stock", "Critical Overstock", "Potential Dead Stock"].includes(r.riskCategory))
      continue;
    const m = matById.get(r.materialId);
    if (m)
      excessByUom[m.uom] = (excessByUom[m.uom] ?? 0) + Math.max(0, m.availableQty - m.reservedQty);
  }
  const roundUom = (o: Record<string, number>) =>
    Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v * 1000) / 1000]));
  const stockoutRiskCount = reorders.filter(
    (r) => r.stockoutRiskLevel === "Critical" || r.stockoutRiskLevel === "High",
  ).length;
  const avgTurnover =
    risks.length > 0 ? risks.reduce((s, r) => s + r.turnoverRatio, 0) / risks.length : 0;

  const filteredRecs = recRows.filter(inScope);
  const realizedTotal = realizedRows
    .filter(inScope)
    .reduce((s, r) => s + Number(r.realized_net_value), 0);
  const pipelinePotential = filteredRecs
    .filter((r) => r.approval_status !== "Rejected" && r.approval_status !== "Executed")
    .reduce((s, r) => s + Number(r.net_estimated_value), 0);

  const catAgg = new Map<string, { category: string; value: number; skuCount: number }>();
  for (const m of materials) {
    const c = catAgg.get(m.categoryName) ?? { category: m.categoryName, value: 0, skuCount: 0 };
    c.value = Number((c.value + bookValue(m)).toFixed(2));
    c.skuCount += 1;
    catAgg.set(m.categoryName, c);
  }
  // Value by warehouse comes straight from the batch balances, so a material held in several stores counts in each.
  const whAgg = new Map<
    string,
    { warehouse: string; code: string; value: number; skuCount: number }
  >();
  for (const w of warehouseStock) {
    if (!matById.has(w.material_id) || Number(w.available_qty) <= 0) continue;
    const a = whAgg.get(w.warehouse_code) ?? {
      warehouse: w.warehouse_name,
      code: w.warehouse_code,
      value: 0,
      skuCount: 0,
    };
    a.value += Number(w.stock_value);
    a.skuCount += 1;
    whAgg.set(w.warehouse_code, a);
  }
  for (const a of whAgg.values()) a.value = Number(a.value.toFixed(2));
  const riskDist = new Map<string, { category: string; count: number; value: number }>();
  for (const r of risks) {
    const d = riskDist.get(r.riskCategory) ?? { category: r.riskCategory, count: 0, value: 0 };
    d.count += 1;
    d.value = Number((d.value + r.inventoryValue).toFixed(2));
    riskDist.set(r.riskCategory, d);
  }
  const trend = new Map<string, Record<string, number | string>>();
  const trendUoms = new Set<string>();
  for (const sn of snapshots) {
    const m = matById.get(sn.material_id);
    if (!m) continue;
    trendUoms.add(m.uom);
    const t = trend.get(sn.period_ym) ?? { period: sn.period_ym, inventoryValue: 0 };
    t[`consumed_${m.uom}`] = Number(t[`consumed_${m.uom}`] ?? 0) + Number(sn.consumed_qty);
    t[`received_${m.uom}`] = Number(t[`received_${m.uom}`] ?? 0) + Number(sn.received_qty);
    t["inventoryValue"] = Number(t["inventoryValue"]) + Number(sn.snapshot_value);
    trend.set(sn.period_ym, t);
  }
  const monthlyTrend = [...trend.values()]
    .sort((x, y) => String(x["period"]).localeCompare(String(y["period"])))
    .map((t) =>
      Object.fromEntries(
        Object.entries(t).map(([k, v]) => [
          k,
          typeof v === "number" ? Math.round(v * 100) / 100 : v,
        ]),
      ),
    );
  const strat = new Map<string, { strategy: string; estimatedValue: number; count: number }>();
  for (const r of filteredRecs) {
    const s = strat.get(r.strategy) ?? { strategy: r.strategy, estimatedValue: 0, count: 0 };
    s.estimatedValue = Number((s.estimatedValue + Number(r.net_estimated_value)).toFixed(2));
    s.count += 1;
    strat.set(r.strategy, s);
  }

  return {
    kpis: {
      totalInventoryValue: Number(totalInventoryValue.toFixed(2)),
      totalActiveMaterials: materials.length,
      slowMovingValue: Number(slowMovingValue.toFixed(2)),
      potentialDeadStockValue: Number(deadStockValue.toFixed(2)),
      stockoutRiskCount,
      availableByUom: roundUom(availableByUom),
      reservedByUom: roundUom(reservedByUom),
      excessByUom: roundUom(excessByUom),
      potentialRecoveryValue: Number(pipelinePotential.toFixed(2)),
      realizedRecoveryValue: Number(realizedTotal.toFixed(2)),
      inventoryTurnover: Number(avgTurnover.toFixed(2)),
    },
    charts: {
      byCategory: [...catAgg.values()].sort((a, b) => b.value - a.value),
      byWarehouse: [...whAgg.values()].sort((a, b) => b.value - a.value),
      riskDistribution: [...riskDist.values()],
      monthlyTrend,
      trendUoms: [...trendUoms].sort(),
      recoveryByStrategy: [...strat.values()],
    },
    priorityActions: {
      topDeadStock: risks
        .filter((r) => ["Potential Dead Stock", "Critical Overstock"].includes(r.riskCategory))
        .sort((a, b) => b.inventoryValue - a.inventoryValue)
        .slice(0, 5),
      topStockouts: reorders
        .filter((r) => r.stockoutRiskLevel === "Critical" || r.stockoutRiskLevel === "High")
        .sort((a, b) => a.coverageDays - b.coverageDays)
        .slice(0, 5),
    },
  };
});

// ---------- Copilot ----------
route("POST", "/copilot/chat", async ({ db, user, body }) => {
  const q = String(body["query"] ?? "").trim();
  if (!q) throw new ApiError(400, "Please enter a question for the AI Inventory Copilot.");
  if (q.length > 4000) throw new ApiError(400, "Please keep your question under 4,000 characters.");
  return runCopilotQuery(db, user, q);
});
route("GET", "/copilot/history", async ({ db, user }) => {
  const { data, error } = await db
    .from("ai_conversation_logs")
    .select("id, query_text, response_text, citations_json, created_at")
    .eq("user_id", user.id)
    .order("id", { ascending: false })
    .limit(20);
  if (error) raise(error, "Failed to fetch copilot history.");
  return {
    history: (data ?? []).map((r) => {
      let citations: unknown = [];
      try {
        citations = JSON.parse(String(r.citations_json || "[]"));
      } catch {
        citations = [];
      }
      return { ...r, citations };
    }),
  };
});

// ---------- Notifications & audit ----------
route("GET", "/notifications", async ({ db }) => {
  const { risks, reorders } = await computeInventoryAnalytics(db);
  await rpc(
    db,
    "sm_sync_alerts",
    { p: buildLiveAlerts(risks, reorders) },
    "Failed to refresh alerts.",
  );
  const { data, error } = await db
    .from("v_notifications")
    .select("*")
    .order("is_read", { ascending: true })
    .order("id", { ascending: false })
    .limit(50);
  if (error) raise(error, "Failed to fetch notifications.");
  return { notifications: (data ?? []).map((n) => ({ ...n, is_read: n.is_read ? 1 : 0 })) };
});
route("PATCH", "/notifications/:id/read", async ({ db, params }) =>
  rpc(
    db,
    "sm_mark_notification_read",
    { p_id: Number(params[0]) },
    "Failed to mark notification as read.",
  ),
);
route("POST", "/notifications/read-all", async ({ db }) =>
  rpc(db, "sm_mark_all_notifications_read", undefined, "Failed to mark all notifications as read."),
);
route("GET", "/audit-logs", async ({ db, user }) => {
  requireAdmin(user);
  const { data, error } = await db
    .from("audit_logs")
    .select("*")
    .order("id", { ascending: false })
    .limit(100);
  if (error) raise(error, "Failed to fetch audit logs.");
  return { logs: data };
});

// ---------- Settings ----------
route("GET", "/settings/ml-status", async ({ user }) => {
  requireAdmin(user);
  return { ml: await mlServiceStatus() };
});
route("GET", "/settings/recovery-assumptions", async ({ db }) => ({
  assumptions: await getRecoveryAssumptionRows(db),
}));
route("PUT", "/settings/recovery-assumptions", async ({ db, body }) =>
  rpc(
    db,
    "sm_update_recovery_assumptions",
    { p: body["values"] ?? {} },
    "Failed to save recovery assumptions.",
  ),
);
route("GET", "/settings/dataset", async ({ db }) => {
  const count = async (table: string, synthetic?: boolean) => {
    let q = db.from(table).select("id", { count: "exact", head: true });
    if (synthetic !== undefined) q = q.eq("is_synthetic", synthetic);
    const { count: c, error } = await q;
    if (error) raise(error, "Failed to load dataset summary.");
    return c ?? 0;
  };
  const [matSyn, matReal, movSyn, movReal, snapSyn, snapReal, warehouses, orders, pos] =
    await Promise.all([
      count("materials", true),
      count("materials", false),
      count("stock_movements", true),
      count("stock_movements", false),
      count("inventory_snapshots", true),
      count("inventory_snapshots", false),
      count("warehouses"),
      count("production_orders"),
      count("purchase_orders"),
    ]);
  return {
    dataset: {
      materials: { synthetic: matSyn, factory: matReal },
      stockMovements: { synthetic: movSyn, factory: movReal },
      monthlySnapshots: { synthetic: snapSyn, factory: snapReal },
      warehouses,
      productionOrders: orders,
      purchaseOrders: pos,
      referenceDate: await referenceDateIso(db),
      label: datasetLabel(matSyn, movSyn, matReal),
    },
  };
});

route("POST", "/settings/dataset/reset", async ({ db, body }) => {
  const mode = String(body["mode"] ?? "");
  if (body["confirm"] !== "RESET") throw new ApiError(400, "Type RESET to confirm.");
  return rpc(db, "sm_reset_dataset", { p_mode: mode }, "Failed to reset the dataset.");
});

/** The visible data label: the synthetic sample's version and size, or factory data once the sample is gone. */
function datasetLabel(
  syntheticMaterials: number,
  syntheticMovements: number,
  factoryMaterials: number,
): string {
  if (syntheticMaterials === 0) return factoryMaterials > 0 ? "Factory data" : "No data loaded";
  const base = `Synthetic data v2 — ${syntheticMaterials.toLocaleString("en-US")} SKUs, ${syntheticMovements.toLocaleString("en-US")} movements`;
  return factoryMaterials > 0
    ? `${base} + ${factoryMaterials.toLocaleString("en-US")} factory SKUs`
    : base;
}

/** Entry point for /api/* requests. */
export async function handleApiRequest(request: Request, splat: string): Promise<Response> {
  const path = "/" + splat.replace(/^\/+|\/+$/g, "");
  const method = request.method.toUpperCase();

  if (method === "GET" && path === "/health") {
    return json({
      status: "ok",
      platform: "StockMind AI",
      referenceDate: await referenceDateIso(),
    });
  }

  const matches = routes.filter((r) => r.pattern.test(path));
  const match = matches.find((r) => r.method === method);
  if (!match) {
    return json(
      { error: matches.length ? "Method not allowed." : "API endpoint not found." },
      matches.length ? 405 : 404,
    );
  }

  try {
    const header = request.headers.get("authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!token || token.split(".").length !== 3) throw new ApiError(401, "Authentication required");
    const db = createCallerClient(token);
    const { data: claims, error: claimsError } = await db.auth.getClaims(token);
    if (claimsError || !claims?.claims?.sub)
      throw new ApiError(401, "Invalid or expired authentication token");

    const user = await rpc<SessionMember | null>(
      db,
      "sm_me",
      undefined,
      "Failed to load your account.",
    );
    if (!user) {
      if (path === "/auth/me") return json({ user: null, notOnTeam: true });
      throw new ApiError(
        403,
        "Your account is not on the StockMind team list. Ask an Admin to add you.",
      );
    }

    let body: Body = {};
    if (method !== "GET" && method !== "DELETE") {
      const contentLength = Number(request.headers.get("content-length") ?? 0);
      if (Number.isFinite(contentLength) && contentLength > 2_000_000) {
        throw new ApiError(
          413,
          "Request body is too large. Split imports into files of at most 1,000 rows.",
        );
      }
      const text = await request.text();
      if (text.length > 2_000_000) {
        throw new ApiError(
          413,
          "Request body is too large. Split imports into files of at most 1,000 rows.",
        );
      }
      if (text) {
        try {
          const parsed: unknown = JSON.parse(text);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed as Body;
        } catch {
          throw new ApiError(400, "Request body must be valid JSON.");
        }
      }
    }

    const params = (match.pattern.exec(path) ?? []).slice(1).map((p) => decodeURIComponent(p));
    const result = await match.handler({
      db,
      user,
      params,
      query: new URL(request.url).searchParams,
      body,
    });
    return json(result, match.status ?? 200);
  } catch (err) {
    if (err instanceof ApiError) return json({ error: err.message }, err.status);
    console.error("[StockMind] API error", path, err);
    return json({ error: "Request failed due to server error." }, 500);
  }
}
