// Loads inputs from Cloud as the signed-in caller and runs the pure engines.
import { assessInventoryRisk } from "@/stockmind/engine/riskEngine";
import { runDemandForecast } from "@/stockmind/engine/forecastEngine";
import {
  calculateReorderRecommendation,
  type ReorderSimulationParams,
} from "@/stockmind/engine/reorderEngine";
import { matchMaterials } from "@/stockmind/engine/compatibilityEngine";
import {
  computeTrueExcess,
  evaluateRecoveryOptions,
  type OpenBomNeed,
  type WarehouseShortageNeed,
} from "@/stockmind/engine/recoveryEngine";
import { getMlPredictionsForMaterials, ML_LABEL } from "./ml.server";
import type {
  ExcessBreakdown,
  ForecastModelName,
  MaterialRecord,
  MaterialSpecQuery,
  ReorderRecommendationResult,
  RiskAssessmentResult,
} from "@/stockmind/engine/types";
import {
  getAllMaterials,
  getBomCommitmentsMap,
  getBuyerRestrictions,
  getIncomingPoMap,
  getMaterialById,
  getMaterialSnapshots,
  getMonthlyHistory,
  historyToDemandMap,
  type HistoryRow,
  getOpenBomDemandByMonth,
  getOpenBomRows,
  getOrderBuyerMap,
  getQcStatusMap,
  getQueuedRecoveryMap,
  getRecoveryAssumptions,
  referenceDateIso,
  type Db,
} from "./db.server";

interface Scope {
  warehouseId?: number | undefined;
  categoryId?: number | undefined;
}

function consumptions(map: Map<number, { actualQty: number | null }[]>, id: number): number[] {
  return (map.get(id) ?? []).map((s) => Number(s.actualQty ?? 0));
}

export async function computeInventoryAnalytics(
  db: Db,
  filters: Scope = {},
  sim?: ReorderSimulationParams,
) {
  // With a warehouse filter the history is that warehouse's own, matching the quantities shown for it.
  const [materials, history, bomMap, poMap, ref] = await Promise.all([
    getAllMaterials(db, filters),
    getMonthlyHistory(db, { warehouseId: filters.warehouseId }),
    getBomCommitmentsMap(db),
    getIncomingPoMap(db),
    referenceDateIso(db),
  ]);
  if (materials.length === 0) {
    return {
      materials,
      risks: [] as RiskAssessmentResult[],
      reorders: [] as ReorderRecommendationResult[],
      avgMonthly: new Map<number, number>(),
      bomMap: new Map<number, number>(),
      history: [] as HistoryRow[],
    };
  }
  const snapshotMap = historyToDemandMap(
    history,
    materials.map((m) => m.id),
  );
  const refMonth = Number(ref.slice(5, 7));
  const mlMap = await getMlPredictionsForMaterials(
    materials.map((mat) => ({
      sku: mat.sku,
      categoryName: mat.categoryName,
      monthlyConsumptions: consumptions(snapshotMap, mat.id),
      closingQty: mat.availableQty + mat.reservedQty,
      openBomDemand: bomMap.get(mat.id) ?? 0,
      monthNum: Number.isFinite(refMonth) ? (refMonth - 1 + 12) % 12 : 0,
    })),
  );
  const avgMonthly = new Map<number, number>();
  const risks = materials.map((mat) => {
    const r = assessInventoryRisk({
      material: mat,
      monthlyConsumptions: consumptions(snapshotMap, mat.id),
      upcomingBomQty: bomMap.get(mat.id) ?? 0,
      referenceDateIso: ref,
    });
    avgMonthly.set(mat.id, r.avgMonthlyDemand);
    const ml = mlMap.get(mat.sku);
    if (ml) {
      r.mlDeadStockProb90d = ml.mlDeadStockProb90d;
      r.mlForecastNextMonthQty = ml.mlForecastNextMonthQty;
      r.mlModelVersion = ML_LABEL;
      r.mlPredictionSource = ml.source;
    }
    return r;
  });
  const reorders = materials.map((mat) =>
    calculateReorderRecommendation(
      mat,
      consumptions(snapshotMap, mat.id),
      poMap.get(mat.id) ?? 0,
      bomMap.get(mat.id) ?? 0,
      ref,
      sim,
    ),
  );
  return { materials, risks, reorders, avgMonthly, bomMap, history };
}

export async function computeAllRiskAssessments(db: Db, filters: Scope = {}) {
  return (await computeInventoryAnalytics(db, filters)).risks;
}

export async function computeReorderRecommendations(
  db: Db,
  filters: Scope = {},
  sim?: ReorderSimulationParams,
) {
  return (await computeInventoryAnalytics(db, filters, sim)).reorders;
}

export async function computeMaterialForecast(
  db: Db,
  materialId: number,
  horizonMonths: number,
  preferredModel?: ForecastModelName,
) {
  const mat = await getMaterialById(db, materialId);
  if (!mat) return null;
  const [history, bomMap, bomByMonth] = await Promise.all([
    getMaterialSnapshots(db, materialId),
    getBomCommitmentsMap(db),
    getOpenBomDemandByMonth(db, materialId),
  ]);
  return runDemandForecast(
    mat,
    history,
    horizonMonths,
    preferredModel,
    bomMap.get(materialId) ?? 0,
    Object.fromEntries(bomByMonth),
  );
}

const SURPLUS_CATEGORIES = [
  "Potential Dead Stock",
  "Critical Overstock",
  "Excess Stock",
  "Slow-Moving Stock",
];

export async function computeCompatibilityMatches(db: Db, query: MaterialSpecQuery) {
  const [{ materials, risks }, restrictions, qcMap] = await Promise.all([
    computeInventoryAnalytics(db),
    getBuyerRestrictions(db),
    getQcStatusMap(db),
  ]);
  // A search that starts from a known material inherits its recorded shrinkage and colour fastness.
  const target = query.targetMaterialId
    ? materials.find((m) => m.id === query.targetMaterialId)
    : undefined;
  if (target) {
    query = {
      ...query,
      shrinkagePct: query.shrinkagePct ?? target.shrinkagePct ?? null,
      colorFastnessRating: query.colorFastnessRating ?? target.colorFastnessRating ?? null,
    };
  }
  const result = matchMaterials(query, materials, { buyerRestrictions: restrictions, topK: 10 });
  const riskMap = new Map(risks.map((r) => [r.materialId, r]));
  const candidates = result.candidates.map((c) => {
    const cat = riskMap.get(c.materialId)?.riskCategory ?? null;
    const surplus = cat !== null && SURPLUS_CATEGORIES.includes(cat);
    return {
      ...c,
      stockRiskCategory: cat,
      stockRiskNote: surplus
        ? `This candidate is itself ${cat}: using it also reduces idle stock, but check lot age and condition.`
        : null,
      qcStatus: query.targetMaterialId
        ? (qcMap.get(`${query.targetMaterialId}:${c.materialId}`) ?? null)
        : null,
    };
  });
  return { ...result, candidates };
}

export async function computeExcessForMaterial(
  db: Db,
  mat: MaterialRecord,
  assumptions: Record<string, number>,
): Promise<ExcessBreakdown> {
  const [history, bomMap, queued] = await Promise.all([
    getMaterialSnapshots(db, mat.id),
    getBomCommitmentsMap(db),
    getQueuedRecoveryMap(db),
  ]);
  const vals = history.map((h) => Number(h.actualQty ?? 0));
  const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
  return computeTrueExcess({
    material: mat,
    avgMonthlyDemand: avg,
    ownOpenBomQty: bomMap.get(mat.id) ?? 0,
    queuedQty: queued.get(mat.id) ?? 0,
    targetCoverageMonths: assumptions["target_coverage_months"] ?? 3,
  });
}

export async function computeRecoveryEvaluationForMaterial(db: Db, materialId: number) {
  const [
    { materials, reorders, avgMonthly, bomMap },
    bomRows,
    assumptions,
    queued,
    restrictions,
    buyers,
  ] = await Promise.all([
    computeInventoryAnalytics(db),
    getOpenBomRows(db),
    getRecoveryAssumptions(db),
    getQueuedRecoveryMap(db),
    getBuyerRestrictions(db),
    getOrderBuyerMap(db),
  ]);
  const matMap = new Map<number, MaterialRecord>(materials.map((m) => [m.id, m]));
  const mat = matMap.get(materialId);
  if (!mat) return null;

  const excess = computeTrueExcess({
    material: mat,
    avgMonthlyDemand: avgMonthly.get(mat.id) ?? 0,
    ownOpenBomQty: bomMap.get(mat.id) ?? 0,
    queuedQty: queued.get(mat.id) ?? 0,
    targetCoverageMonths: assumptions["target_coverage_months"] ?? 3,
  });

  const openBoms: OpenBomNeed[] = [];
  for (const r of bomRows) {
    const rem = Number(r.required_qty) - Number(r.allocated_qty);
    const target = matMap.get(r.material_id);
    if (rem <= 0 || !target) continue;
    const buyer = buyers.get(r.order_code);
    openBoms.push({
      productionOrderCode: r.order_code,
      styleName: r.style_name,
      materialId: r.material_id,
      requiredQty: rem,
      targetMaterial: target,
      ...(buyer ? { buyerName: buyer } : {}),
    });
  }

  // A real shortage: net effective stock is below the reorder point in another warehouse.
  const shortages: WarehouseShortageNeed[] = [];
  for (const r of reorders) {
    const target = matMap.get(r.materialId);
    if (!target || target.id === mat.id || target.warehouseId === mat.warehouseId) continue;
    const short = r.reorderPoint - r.netEffectiveStock;
    if (short <= 0 || r.avgDailyDemand <= 0) continue;
    shortages.push({
      warehouseCode: target.warehouseCode,
      warehouseName: target.warehouseName,
      shortageQty: Math.round(short),
      materialSku: target.sku,
      targetMaterial: target,
    });
  }

  return evaluateRecoveryOptions(mat, excess, openBoms, shortages, assumptions, restrictions);
}

export interface LiveAlert {
  key: string;
  severity: "critical" | "warning" | "info";
  title: string;
  message: string;
  materialId: number;
}

const usd = (n: number) =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Alerts are derived from the same risk and reorder results every other screen shows. */
export function buildLiveAlerts(
  risks: RiskAssessmentResult[],
  reorders: ReorderRecommendationResult[],
): LiveAlert[] {
  const alerts: LiveAlert[] = [];
  for (const r of reorders) {
    if (r.stockoutRiskLevel !== "Critical" && r.stockoutRiskLevel !== "High") continue;
    alerts.push({
      key: `stockout:${r.materialId}`,
      severity: r.stockoutRiskLevel === "Critical" ? "critical" : "warning",
      title: `${r.stockoutRiskLevel} stockout risk: ${r.sku}`,
      message:
        `${r.materialName}: net effective stock ${r.netEffectiveStock.toLocaleString()} vs reorder point ${r.reorderPoint.toLocaleString()}; ` +
        `coverage ${r.coverageDays} days against a ${r.leadTimeDays}-day lead time` +
        (r.estimatedStockoutDate ? `; estimated stockout ${r.estimatedStockoutDate}.` : "."),
      materialId: r.materialId,
    });
  }
  for (const r of risks) {
    if (r.riskCategory !== "Potential Dead Stock" && r.riskCategory !== "Critical Overstock")
      continue;
    alerts.push({
      key: `risk:${r.materialId}`,
      severity: "warning",
      title: `${r.riskCategory}: ${r.sku}`,
      message: `${r.materialName}: ${usd(r.inventoryValue)} of stock, ${r.daysSinceLastMovement} days since last movement, risk score ${r.riskScore}/100.`,
      materialId: r.materialId,
    });
  }
  return alerts;
}
