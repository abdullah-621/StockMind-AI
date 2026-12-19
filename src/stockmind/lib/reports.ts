// Pure builders for exported reports, so their totals can be tested against the dashboard figures.
import { bookValue, totalInventoryValue } from '../engine/valuation';
import type { MaterialRecord, ReorderRecommendationResult, RiskAssessmentResult } from '../engine/types';

export type ReportRow = Record<string, string | number>;

export function buildInventoryRiskReport(materials: Array<MaterialRecord & { risk: RiskAssessmentResult | null }>): ReportRow[] {
  const rows: ReportRow[] = materials.map((m) => ({
    SKU: m.sku,
    Name: m.name,
    Category: m.categoryName,
    Warehouse: m.warehouseCode,
    AvailableQty: m.availableQty,
    ReservedQty: m.reservedQty,
    UOM: m.uom,
    UnitPriceUSD: m.purchasePrice,
    BookValueUSD: bookValue(m),
    RiskCategory: m.risk?.riskCategory ?? '',
    RiskScore: m.risk?.riskScore ?? 0,
    DaysSinceLastMovement: m.risk?.daysSinceLastMovement ?? 0,
    MonthsOfSupply: m.risk?.monthsOfSupply ?? 0,
    UpcomingBOMQty: m.risk?.upcomingBomQty ?? 0,
    Explanation: m.risk?.explanation ?? '',
    RecommendedAction: m.risk?.recommendedAction ?? '',
    RiskEngineVersion: m.risk?.modelVersion ?? '',
    DataOrigin: m.isSynthetic ? 'Synthetic sample' : 'Factory entry/import',
  }));
  rows.push({
    SKU: 'TOTAL',
    Name: `${materials.length} materials`,
    Category: '',
    Warehouse: '',
    AvailableQty: '',
    ReservedQty: '',
    UOM: '',
    UnitPriceUSD: '',
    // Summed before rounding, exactly as the dashboard's Total Inventory Value.
    BookValueUSD: totalInventoryValue(materials),
    RiskCategory: '',
    RiskScore: '',
    DaysSinceLastMovement: '',
    MonthsOfSupply: '',
    UpcomingBOMQty: '',
    Explanation: '',
    RecommendedAction: '',
    RiskEngineVersion: '',
    DataOrigin: '',
  });
  return rows;
}

export function buildReorderReport(reorders: ReorderRecommendationResult[]): ReportRow[] {
  return reorders.map((r) => ({
    SKU: r.sku,
    Material: r.materialName,
    StockoutRisk: r.stockoutRiskLevel,
    AvgDailyDemand: r.avgDailyDemand,
    LeadTimeDays: r.leadTimeDays,
    SafetyStock: r.safetyStock,
    ReorderPoint: r.reorderPoint,
    FreeQty: Math.max(0, r.availableQty - r.reservedQty),
    IncomingPOQty: r.incomingPoQty,
    OpenBOMQty: r.bomCommittedQty,
    NetEffectiveStock: r.netEffectiveStock,
    CoverageDays: r.coverageDays,
    EstimatedStockoutDate: r.estimatedStockoutDate ?? 'N/A',
    RecommendedOrderQty: r.recommendedReorderQty,
    SuggestedOrderDate: r.recommendedReorderQty > 0 ? r.suggestedReorderDate : 'N/A',
    Explanation: r.explanation,
  }));
}

interface PipelineRow {
  id: number;
  sku: string;
  material_name: string;
  warehouse_code: string;
  strategy: string;
  recoverable_qty: number;
  uom: string;
  gross_estimated_value: number;
  estimated_costs: number;
  net_estimated_value: number;
  value_type: string;
  approval_status: string;
  target_reference: string | null;
  assumptions: string[];
  created_at: string;
}

const OPEN = ['Pending Review', 'Approved', 'Modified'];

export function buildRecoveryPipelineReport(recs: PipelineRow[]): ReportRow[] {
  const rows: ReportRow[] = recs.map((r) => ({
    ID: r.id,
    SKU: r.sku,
    Material: r.material_name,
    Warehouse: r.warehouse_code,
    Strategy: r.strategy,
    Target: r.target_reference ?? '',
    Qty: r.recoverable_qty,
    UOM: r.uom,
    GrossEstimateUSD: r.gross_estimated_value,
    EstimatedCostsUSD: r.estimated_costs,
    NetEstimateUSD: r.net_estimated_value,
    ValueType: r.value_type,
    Status: r.approval_status,
    CountsInOpenPipeline: OPEN.includes(r.approval_status) ? 'Yes' : 'No',
    Assumptions: (r.assumptions ?? []).join(' | '),
    Created: r.created_at,
  }));
  rows.push({
    ID: 'TOTAL OPEN PIPELINE (estimate)',
    SKU: '', Material: '', Warehouse: '', Strategy: '', Target: '', Qty: '', UOM: '', GrossEstimateUSD: '', EstimatedCostsUSD: '',
    NetEstimateUSD: openPipelineTotal(recs),
    ValueType: '', Status: '', CountsInOpenPipeline: '', Assumptions: '', Created: '',
  });
  return rows;
}

/** Same definition as the dashboard and financial summary: queued, approved or modified, not yet executed. */
export function openPipelineTotal(recs: Array<{ net_estimated_value: number; approval_status: string }>): number {
  return Number(recs.filter((r) => OPEN.includes(r.approval_status)).reduce((s, r) => s + Number(r.net_estimated_value), 0).toFixed(2));
}

interface LedgerRow {
  id: number;
  recommendation_id: number;
  sku: string;
  material_name: string;
  strategy: string;
  actual_recovered_qty: number;
  realized_net_value: number;
  executed_by_name: string | null;
  outcome_notes: string;
  executed_at: string;
}

export function buildRecoveryLedgerReport(actions: LedgerRow[]): ReportRow[] {
  const rows: ReportRow[] = actions.map((a) => ({
    ID: a.id,
    RecommendationID: a.recommendation_id,
    SKU: a.sku,
    Material: a.material_name,
    Strategy: a.strategy,
    ActualQty: a.actual_recovered_qty,
    RealizedNetUSD: a.realized_net_value,
    ExecutedBy: a.executed_by_name ?? '',
    Notes: a.outcome_notes,
    ExecutedAt: a.executed_at,
  }));
  rows.push({
    ID: 'TOTAL REALIZED',
    RecommendationID: '', SKU: '', Material: '', Strategy: '', ActualQty: '',
    RealizedNetUSD: Number(actions.reduce((s, a) => s + Number(a.realized_net_value), 0).toFixed(2)),
    ExecutedBy: '', Notes: '', ExecutedAt: '',
  });
  return rows;
}

interface MovementRow {
  id: number;
  movement_date: string;
  movement_type: string;
  sku: string;
  material_name: string;
  warehouse_code: string;
  quantity: number;
  uom: string;
  reference_code: string;
  batch_number: string;
  notes: string;
  performed_by_name: string | null;
  is_synthetic: number | boolean;
}

export function buildMovementsReport(movements: MovementRow[]): ReportRow[] {
  return movements.map((m) => ({
    Date: m.movement_date,
    Type: m.movement_type,
    SKU: m.sku,
    Material: m.material_name,
    Warehouse: m.warehouse_code,
    Quantity: m.quantity,
    UOM: m.uom,
    Reference: m.reference_code,
    Batch: m.batch_number,
    Notes: m.notes,
    PerformedBy: m.performed_by_name ?? '',
    DataOrigin: m.is_synthetic ? 'Synthetic sample' : 'Recorded in app',
  }));
}
