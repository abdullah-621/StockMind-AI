// Acceptance rules from the product brief for the intelligence and recovery layers.
import { expect, test } from 'vitest';
import { assessInventoryRisk } from '../stockmind/engine/riskEngine';
import { runDemandForecast, walkForwardValidate } from '../stockmind/engine/forecastEngine';
import { compositionSimilarity, matchMaterials, parseComposition } from '../stockmind/engine/compatibilityEngine';
import { computeTrueExcess, evaluateRecoveryOptions } from '../stockmind/engine/recoveryEngine';
import { findUnknownCodes } from '../stockmind/engine/copilotGrounding';
import type { MaterialRecord, MonthlyDemandPoint } from '../stockmind/engine/types';

function mat(o: Partial<MaterialRecord> = {}): MaterialRecord {
  return {
    id: 1, sku: 'FAB-SJ-180-NVY', name: 'Single Jersey 180 Navy', categoryId: 1, categoryName: 'Knitted Fabrics',
    materialType: 'Single Jersey', composition: '100% Combed Cotton', color: 'Navy Blue', colorFamily: 'Blue', gsm: 180,
    widthInches: 72, construction: 'Single Jersey', qualityGrade: 'A', uom: 'kg', availableQty: 1000, reservedQty: 0,
    warehouseId: 1, warehouseCode: 'WH-DHK-01', warehouseName: 'Dhaka', supplierId: 1, supplierName: 'Apex', purchasePrice: 6,
    purchaseDate: '2026-01-01', lastMovementDate: '2026-11-01', batchNumber: 'L1', minStockLevel: 100, leadTimeDays: 14,
    shelfLifeDays: null, seasonalPeakMonths: [], isSynthetic: true, ...o,
  };
}

const DEAD_HISTORY = [220, 210, 190, 180, 140, 90, 40, 20, 10, 0, 0, 0];

test('a material with upcoming BOM demand is never labelled Potential Dead Stock', () => {
  const idle = mat({ availableQty: 2400, lastMovementDate: '2026-01-10', qualityGrade: 'C', seasonalPeakMonths: [3] });
  const without = assessInventoryRisk({ material: idle, monthlyConsumptions: DEAD_HISTORY, upcomingBomQty: 0, referenceDateIso: '2026-11-17' });
  expect(without.riskCategory).toBe('Potential Dead Stock');
  for (const bom of [1, 50, 600, 5000]) {
    const withBom = assessInventoryRisk({ material: idle, monthlyConsumptions: DEAD_HISTORY, upcomingBomQty: bom, referenceDateIso: '2026-11-17' });
    expect(withBom.riskCategory).not.toBe('Potential Dead Stock');
    expect(withBom.riskScore).toBeLessThan(without.riskScore);
  }
});

test('an approaching peak season reduces risk and blocks the dead-stock label', () => {
  const idle = mat({ availableQty: 2400, lastMovementDate: '2026-01-10', qualityGrade: 'C', seasonalPeakMonths: [12] });
  const r = assessInventoryRisk({ material: idle, monthlyConsumptions: DEAD_HISTORY, upcomingBomQty: 0, referenceDateIso: '2026-11-17' });
  expect(r.riskCategory).not.toBe('Potential Dead Stock');
  expect(r.contributions.some((c) => c.factor === 'Approaching Peak Season' && c.impactPoints < 0)).toBe(true);
});

test('idle days alone do not make dead stock', () => {
  const r = assessInventoryRisk({
    material: mat({ availableQty: 300, lastMovementDate: '2026-01-10' }),
    monthlyConsumptions: [300, 310, 290, 305, 300, 295, 300, 310, 290, 305, 300, 295],
    upcomingBomQty: 0,
    referenceDateIso: '2026-11-17',
  });
  expect(r.riskCategory).not.toBe('Potential Dead Stock');
});

test('forecast validation uses only past data to predict each future period', () => {
  const values = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
  const periods = values.map((_, i) => `2026-${String(i + 1).padStart(2, '0')}`);
  const folds = walkForwardValidate(values, periods, []);
  expect(folds.length).toBeGreaterThan(0);
  // Changing a validation month and everything after it must not change that month's prediction.
  for (const f of folds) {
    const idx = periods.indexOf(f.period);
    expect(f.trainMonths).toBe(idx);
    const tampered = values.map((v, i) => (i >= idx ? v * 1000 : v));
    const again = walkForwardValidate(tampered, periods, []).find((x) => x.period === f.period)!;
    expect(again.predictions).toEqual(f.predictions);
  }
});

test('forecast reports MAE, RMSE and WAPE per model, picks lowest WAPE, widens bands, honours a chosen model', () => {
  const history: MonthlyDemandPoint[] = [300, 320, 310, 340, 360, 350, 380, 400, 410, 430, 440, 470, 480, 500].map((v, i) => ({
    period: i < 12 ? `2025-${String(i + 1).padStart(2, '0')}` : `2026-${String(i - 11).padStart(2, '0')}`,
    actualQty: v,
  }));
  const out = runDemandForecast(mat(), history, 12);
  expect(out.evaluations.map((e) => e.modelName).sort()).toEqual(['Holt Exponential Smoothing', 'Moving Average', 'Seasonal Naive']);
  const best = [...out.evaluations].sort((a, b) => a.wape - b.wape || a.rmse - b.rmse)[0]!;
  expect(out.selectedModel).toBe(best.modelName);
  const fc = out.series.filter((p) => p.isForecast);
  expect(fc).toHaveLength(12);
  const width = (i: number) => fc[i]!.upperBound! - fc[i]!.lowerBound!;
  expect(width(11)).toBeGreaterThan(width(0));
  expect(runDemandForecast(mat(), history, 3, 'Seasonal Naive').selectedModel).toBe('Seasonal Naive');
});

test('a material with no recent demand gets an honest zero forecast with an explanation', () => {
  const history = DEAD_HISTORY.map((v, i) => ({ period: `2026-${String(i + 1).padStart(2, '0')}`, actualQty: v }));
  const out = runDemandForecast(mat(), history, 6, 'Seasonal Naive');
  expect(out.zeroDemand).toBe(true);
  expect(out.totalHorizonForecast).toBe(0);
  expect(out.notice).toMatch(/no consumption for the last 3 months/);
  expect(out.influentialFactors[0]!.weightLabel).toBe('No recent demand');
});

test('composition percentages are parsed per fibre: 80/20 is not 20/80', () => {
  expect(Object.fromEntries(parseComposition('80% Cotton 20% Polyester'))).toEqual({ cotton: 80, polyester: 20 });
  expect(Object.fromEntries(parseComposition('80/20 Cotton/Polyester'))).toEqual({ cotton: 80, polyester: 20 });
  expect(compositionSimilarity('80% Cotton 20% Polyester', '80% Cotton / 20% Polyester')).toBe(1);
  expect(compositionSimilarity('80% Cotton 20% Polyester', '20% Cotton 80% Polyester')).toBeCloseTo(0.4, 5);
  expect(compositionSimilarity('100% Combed Cotton', '100% Organic Cotton')).toBe(1);
});

test('matching never returns the target itself or a candidate that breaks a hard constraint', () => {
  const target = mat({ id: 1 });
  const inventory = [
    target,
    mat({ id: 2, sku: 'OK-185', gsm: 185, color: 'Royal Blue', availableQty: 900 }),
    mat({ id: 3, sku: 'WRONG-CAT', categoryName: 'Woven Fabrics' }),
    mat({ id: 4, sku: 'TOO-LITTLE', availableQty: 700, reservedQty: 300 }),
    mat({ id: 5, sku: 'LOW-GRADE', qualityGrade: 'C' }),
    mat({ id: 6, sku: 'GSM-OFF', gsm: 205 }),
    mat({ id: 7, sku: 'NARROW', widthInches: 68 }),
    mat({ id: 8, sku: 'BUYER-BAN', composition: '95% Cotton 5% Elastane' }),
    mat({ id: 9, sku: 'GRADE-B', qualityGrade: 'B' }),
  ];
  const res = matchMaterials(
    {
      targetMaterialId: 1, categoryName: 'Knitted Fabrics', composition: '100% Combed Cotton', color: 'Navy Blue', colorFamily: 'Blue',
      gsm: 180, widthInches: 72, construction: 'Single Jersey', minQualityGrade: 'B', requiredQty: 500, gsmTolerancePct: 10, buyerName: 'Meridian Retail',
    },
    inventory,
    {
      buyerRestrictions: [
        { buyerName: 'Meridian Retail', ruleType: 'excluded_fiber', ruleValue: 'elastane' },
        { buyerName: 'Meridian Retail', ruleType: 'min_quality_grade', ruleValue: 'A' },
        { buyerName: 'Someone Else', ruleType: 'exact_colour_required', ruleValue: 'true' },
      ],
    },
  );
  expect(res.candidates.map((c) => c.sku)).toEqual(['OK-185']);
  expect(res.candidates.some((c) => c.materialId === 1)).toBe(false);
  expect(res.rejected.map((r) => r.sku).sort()).toEqual(['BUYER-BAN', 'GRADE-B', 'GSM-OFF', 'LOW-GRADE', 'NARROW', 'TOO-LITTLE', 'WRONG-CAT']);
  for (const c of res.candidates) {
    expect(c.availableQty).toBeGreaterThanOrEqual(500);
    expect(c.requiresQcApproval).toBe(true);
  }
});

test('recovery uses true excess, not all free stock, and already-queued quantity is not offered twice', () => {
  const m = mat({ id: 10, availableQty: 1000, reservedQty: 100, minStockLevel: 150 });
  const first = computeTrueExcess({ material: m, avgMonthlyDemand: 100, ownOpenBomQty: 0, queuedQty: 0, targetCoverageMonths: 3 });
  expect(first.freeQty).toBe(900);
  expect(first.excessQty).toBe(600); // 900 free - 300 kept for 3 months of demand
  const second = computeTrueExcess({ material: m, avgMonthlyDemand: 100, ownOpenBomQty: 0, queuedQty: 600, targetCoverageMonths: 3 });
  expect(second.excessQty).toBe(0);
  const plan = evaluateRecoveryOptions(m, second, [], []);
  expect(plan.options.every((o) => !o.feasible && o.recoverableQty === 0)).toBe(true);
  const bomHeavy = computeTrueExcess({ material: m, avgMonthlyDemand: 0, ownOpenBomQty: 800, queuedQty: 0, targetCoverageMonths: 3 });
  expect(bomHeavy.excessQty).toBe(200); // 900 free - 700 unreserved BOM need
});

test('recovery rates come from the assumptions passed in, with net = gross - itemised costs', () => {
  const m = mat({ id: 10, availableQty: 1000, minStockLevel: 0, purchasePrice: 5 });
  const excess = computeTrueExcess({ material: m, avgMonthlyDemand: 0, ownOpenBomQty: 0, queuedQty: 0, targetCoverageMonths: 3 });
  const base = evaluateRecoveryOptions(m, excess, [], []).options.find((o) => o.strategy === 'Resale / Liquidation')!;
  const changed = evaluateRecoveryOptions(m, excess, [], [], { resale_yield_grade_a_pct: 30, resale_brokerage_pct: 0, resale_loading_fee: 0 }).options.find(
    (o) => o.strategy === 'Resale / Liquidation',
  )!;
  expect(base.grossEstimatedValue).toBe(2900); // 58% of 5,000
  expect(changed.grossEstimatedValue).toBe(1500);
  expect(changed.netRecoveryValue).toBe(1500);
  for (const o of [base, changed]) {
    const costs = o.costItems.reduce((s, c) => s + c.amount, 0);
    expect(o.estimatedCosts).toBeCloseTo(costs, 2);
    expect(o.netRecoveryValue).toBeCloseTo(o.grossEstimatedValue - costs, 2);
  }
});

test('the Copilot recognises codes that are not in the database', () => {
  const known = { skus: ['FAB-SJ-180-NVY'], orders: ['PRD-2026-401'], warehouses: ['WH-DHK-01'], purchaseOrders: ['PO-2026-881'] };
  expect(findUnknownCodes('How much FAB-SJ-180-NVY is in WH-DHK-01 for PRD-2026-401?', known)).toEqual([]);
  expect(findUnknownCodes('What is the quantity of FAB-XX-999-ZZZ?', known)).toEqual(['FAB-XX-999-ZZZ']);
  expect(findUnknownCodes('stock of fab-sj-180-nvy and WH-XYZ-09', known)).toEqual(['WH-XYZ-09']);
});

test('exported report totals match the dashboard figures', async () => {
  const { buildInventoryRiskReport, buildRecoveryPipelineReport, openPipelineTotal } = await import('../stockmind/lib/reports');
  const { totalInventoryValue } = await import('../stockmind/engine/valuation');
  // Prices chosen so that rounding each row first would drift from the dashboard total.
  const materials = [
    mat({ id: 1, availableQty: 333.3, purchasePrice: 1.115 }),
    mat({ id: 2, availableQty: 777.7, purchasePrice: 2.335 }),
    mat({ id: 3, availableQty: 0.5, purchasePrice: 0.01 }),
  ].map((m) => ({ ...m, risk: null }));
  const dashboardTotal = totalInventoryValue(materials);
  expect(dashboardTotal).toBe(Number((333.3 * 1.115 + 777.7 * 2.335 + 0.5 * 0.01).toFixed(2)));
  const rows = buildInventoryRiskReport(materials);
  const totalRow = rows[rows.length - 1]!;
  expect(totalRow['SKU']).toBe('TOTAL');
  expect(totalRow['BookValueUSD']).toBe(dashboardTotal);
  expect(rows).toHaveLength(materials.length + 1);

  const recs = [
    { net_estimated_value: 100.1, approval_status: 'Pending Review' },
    { net_estimated_value: 200.2, approval_status: 'Approved' },
    { net_estimated_value: 50, approval_status: 'Modified' },
    { net_estimated_value: 999, approval_status: 'Executed' },
    { net_estimated_value: 888, approval_status: 'Rejected' },
  ];
  expect(openPipelineTotal(recs)).toBe(350.3);
  const base = { id: 1, sku: 'S', material_name: 'M', warehouse_code: 'W', strategy: 'Recycling', recoverable_qty: 1, uom: 'kg', gross_estimated_value: 0, estimated_costs: 0, value_type: 'Recovery Revenue', target_reference: null, assumptions: [], created_at: '' };
  const pipeline = buildRecoveryPipelineReport(recs.map((r) => ({ ...base, ...r })));
  expect(pipeline[pipeline.length - 1]!['NetEstimateUSD']).toBe(350.3);
});
