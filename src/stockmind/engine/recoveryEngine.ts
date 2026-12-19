import { matchMaterials, specFromMaterial } from './compatibilityEngine';
import type {
  BuyerRestriction,
  ExcessBreakdown,
  MaterialRecord,
  RecoveryOptionEvaluation,
  RecoveryPlanResult,
  WhatIfReuseInput,
  WhatIfReuseResult,
} from './types';

export const RECOVERY_ENGINE_VERSION = 'recovery-assumptions-v2.0';

/** Defaults mirror the recovery_assumptions settings table; the saved settings always win. */
export const DEFAULT_RECOVERY_ASSUMPTIONS: Record<string, number> = {
  target_coverage_months: 3,
  min_reuse_similarity_pct: 70,
  reuse_processing_exact_pct: 2,
  reuse_processing_substitute_pct: 8,
  transfer_freight_per_unit: 0.18,
  transfer_dispatch_fee: 35,
  resale_yield_grade_a_pct: 58,
  resale_yield_grade_b_pct: 40,
  resale_yield_grade_c_pct: 22,
  resale_brokerage_pct: 12,
  resale_loading_fee: 40,
  recycling_payout_cotton_per_unit: 0.55,
  recycling_payout_other_per_unit: 0.32,
  recycling_sorting_per_unit: 0.14,
  recycling_manifest_fee: 25,
};

export interface OpenBomNeed {
  productionOrderCode: string;
  styleName: string;
  buyerName?: string;
  materialId: number;
  requiredQty: number;
  targetMaterial: MaterialRecord;
}

export interface WarehouseShortageNeed {
  warehouseCode: string;
  warehouseName: string;
  shortageQty: number;
  materialSku: string;
  targetMaterial?: MaterialRecord;
}

const money = (n: number) => Number(n.toFixed(2));
const usd = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * True excess: free stock above what the material's own demand and open BOMs still need,
 * minus anything already sitting in the recovery queue. Never "all free stock".
 */
export function computeTrueExcess(input: {
  material: MaterialRecord;
  avgMonthlyDemand: number;
  ownOpenBomQty: number;
  queuedQty: number;
  targetCoverageMonths: number;
}): ExcessBreakdown {
  const { material: m } = input;
  const freeQty = Math.max(0, m.availableQty - m.reservedQty);
  const keepForDemandQty = Math.max(m.minStockLevel, input.avgMonthlyDemand * input.targetCoverageMonths);
  const bomNeedQty = Math.max(0, input.ownOpenBomQty - m.reservedQty);
  const queuedQty = Math.max(0, input.queuedQty);
  const excessQty = Math.max(0, Number((freeQty - Math.max(keepForDemandQty, bomNeedQty) - queuedQty).toFixed(1)));
  return {
    freeQty: Number(freeQty.toFixed(1)),
    keepForDemandQty: Number(keepForDemandQty.toFixed(1)),
    bomNeedQty: Number(bomNeedQty.toFixed(1)),
    queuedQty: Number(queuedQty.toFixed(1)),
    excessQty,
    explanation:
      `Free stock ${freeQty.toLocaleString()} ${m.uom} − kept for demand/BOM ${Math.max(keepForDemandQty, bomNeedQty).toLocaleString(undefined, { maximumFractionDigits: 1 })} ` +
      `(larger of ${input.targetCoverageMonths} months of demand or minimum stock, and unreserved open BOM need) − already queued ${queuedQty.toLocaleString()} = ${excessQty.toLocaleString()} ${m.uom} true excess.`,
  };
}

function infeasible(strategy: RecoveryOptionEvaluation['strategy'], reason: string, checked: string): RecoveryOptionEvaluation {
  return {
    strategy,
    feasible: false,
    feasibilityReason: reason,
    recoverableQty: 0,
    grossEstimatedValue: 0,
    estimatedCosts: 0,
    netRecoveryValue: 0,
    valueType: 'None',
    assumptions: [checked],
    targetReference: null,
    costItems: [],
    targetMaterialId: null,
  };
}

/**
 * Evaluates four mutually exclusive ways to recover the same excess quantity and ranks them by net value.
 * Every rate and cost comes from the assumptions passed in.
 */
export function evaluateRecoveryOptions(
  material: MaterialRecord,
  excess: ExcessBreakdown,
  openBoms: OpenBomNeed[],
  shortageWarehouses: WarehouseShortageNeed[],
  assumptionOverrides: Record<string, number> = {},
  buyerRestrictions: BuyerRestriction[] = [],
): RecoveryPlanResult {
  const a = { ...DEFAULT_RECOVERY_ASSUMPTIONS, ...assumptionOverrides };
  const get = (k: string) => a[k] ?? 0;
  const qty = excess.excessQty;
  const bookValue = money(qty * material.purchasePrice);
  const options: RecoveryOptionEvaluation[] = [];
  const minSim = get('min_reuse_similarity_pct');

  const scoreAgainst = (target: MaterialRecord, buyerName?: string): number => {
    const res = matchMaterials(
      { ...specFromMaterial(target), minSimilarityPct: 0, ...(buyerName ? { buyerName } : {}) },
      [material],
      { buyerRestrictions, topK: 1 },
    );
    return res.candidates[0]?.similarityScore ?? -1;
  };

  // A. Internal reuse in an open BOM of a different material
  if (qty <= 0) {
    options.push(infeasible('Reuse in Production', 'No true excess quantity to reuse.', excess.explanation));
  } else {
    let best: { bom: OpenBomNeed; score: number } | null = null;
    for (const bom of openBoms) {
      if (bom.targetMaterial.id === material.id || bom.requiredQty <= 0) continue;
      const score = scoreAgainst(bom.targetMaterial, bom.buyerName);
      if (score >= minSim && (!best || score > best.score)) best = { bom, score };
    }
    if (!best) {
      options.push(
        infeasible(
          'Reuse in Production',
          `No open production BOM passes the hard constraints with at least ${minSim}% similarity.`,
          'Checked every open production order BOM line, including buyer restrictions.',
        ),
      );
    } else {
      const reusableQty = Math.min(qty, best.bom.requiredQty);
      const gross = money(reusableQty * best.bom.targetMaterial.purchasePrice);
      const rate = best.score >= 100 ? get('reuse_processing_exact_pct') : get('reuse_processing_substitute_pct');
      const cost = money(gross * (rate / 100));
      options.push({
        strategy: 'Reuse in Production',
        feasible: true,
        feasibilityReason: `${best.score}% match with ${best.bom.targetMaterial.sku} needed by ${best.bom.productionOrderCode} (${best.bom.styleName}). QC approval of this pair is required before issue.`,
        recoverableQty: reusableQty,
        grossEstimatedValue: gross,
        estimatedCosts: cost,
        netRecoveryValue: money(gross - cost),
        valueType: 'Avoided Procurement Cost',
        assumptions: [
          `Avoided purchase of ${reusableQty.toLocaleString()} ${material.uom} of ${best.bom.targetMaterial.sku} at ${usd(best.bom.targetMaterial.purchasePrice)}/${material.uom}`,
          `Assumes the order's planned material would otherwise be bought or replenished`,
          `QC, finishing and handling at ${rate}% of gross`,
        ],
        targetReference: best.bom.productionOrderCode,
        costItems: [{ label: `QC, finishing & handling (${rate}%)`, amount: cost }],
        targetMaterialId: best.bom.targetMaterial.id,
      });
    }
  }

  // B. Transfer to a warehouse with a real shortage of a compatible material
  if (qty <= 0) {
    options.push(infeasible('Inter-Warehouse Transfer', 'No true excess quantity to transfer.', excess.explanation));
  } else {
    let bestT: { s: WarehouseShortageNeed; score: number } | null = null;
    for (const s of shortageWarehouses) {
      if (s.warehouseCode === material.warehouseCode || s.shortageQty <= 0) continue;
      const score = s.targetMaterial ? scoreAgainst(s.targetMaterial) : 100;
      if (score >= minSim && (!bestT || s.shortageQty > bestT.s.shortageQty)) bestT = { s, score };
    }
    if (!bestT) {
      options.push(
        infeasible(
          'Inter-Warehouse Transfer',
          'No other warehouse is short of a compatible material.',
          'Compared net stock with the reorder point for every material in the other warehouses.',
        ),
      );
    } else {
      const transferQty = Math.min(qty, bestT.s.shortageQty);
      const unit = bestT.s.targetMaterial?.purchasePrice ?? material.purchasePrice;
      const gross = money(transferQty * unit);
      const freight = money(transferQty * get('transfer_freight_per_unit'));
      const fee = money(get('transfer_dispatch_fee'));
      options.push({
        strategy: 'Inter-Warehouse Transfer',
        feasible: gross - freight - fee > 0,
        feasibilityReason: `${bestT.s.warehouseCode} (${bestT.s.warehouseName}) is ${bestT.s.shortageQty.toLocaleString()} short of ${bestT.s.materialSku} (${bestT.score}% match).`,
        recoverableQty: transferQty,
        grossEstimatedValue: gross,
        estimatedCosts: money(freight + fee),
        netRecoveryValue: money(gross - freight - fee),
        valueType: 'Avoided Procurement Cost',
        assumptions: [
          `Avoided purchase of ${transferQty.toLocaleString()} ${material.uom} of ${bestT.s.materialSku} at ${usd(unit)}/${material.uom}`,
          `Freight and re-binning at ${usd(get('transfer_freight_per_unit'))}/${material.uom} plus ${usd(fee)} dispatch fee`,
        ],
        targetReference: `${bestT.s.warehouseCode} / ${bestT.s.materialSku}`,
        costItems: [
          { label: 'Freight & re-binning', amount: freight },
          { label: 'Dispatch fee', amount: fee },
        ],
        targetMaterialId: bestT.s.targetMaterial?.id ?? null,
      });
    }
  }

  // C. Resale / liquidation
  if (qty <= 0) {
    options.push(infeasible('Resale / Liquidation', 'No true excess quantity to sell.', excess.explanation));
  } else {
    const yieldPct = get(`resale_yield_grade_${material.qualityGrade.toLowerCase()}_pct`);
    const gross = money(bookValue * (yieldPct / 100));
    const brokerage = money(gross * (get('resale_brokerage_pct') / 100));
    const fee = money(get('resale_loading_fee'));
    const net = money(gross - brokerage - fee);
    options.push({
      strategy: 'Resale / Liquidation',
      feasible: net > 0,
      feasibilityReason:
        net > 0
          ? `Stocklot sale of Grade ${material.qualityGrade} material at an assumed ${yieldPct}% of book value.`
          : 'Expected proceeds would not cover brokerage and loading costs.',
      recoverableQty: qty,
      grossEstimatedValue: gross,
      estimatedCosts: money(brokerage + fee),
      netRecoveryValue: net,
      valueType: 'Recovery Revenue',
      assumptions: [
        `Buyer yield ${yieldPct}% of ${usd(bookValue)} book value (Grade ${material.qualityGrade})`,
        `Brokerage and haulage ${get('resale_brokerage_pct')}% of gross plus ${usd(fee)} loading fee`,
        'Estimate only — the real price depends on the buyer inspecting the lot',
      ],
      targetReference: 'Stocklot Secondary Market',
      costItems: [
        { label: `Brokerage & haulage (${get('resale_brokerage_pct')}%)`, amount: brokerage },
        { label: 'Loading fee', amount: fee },
      ],
      targetMaterialId: null,
    });
  }

  // D. Recycling
  if (qty <= 0) {
    options.push(infeasible('Recycling', 'No true excess quantity to recycle.', excess.explanation));
  } else {
    const cotton = material.composition.toLowerCase().includes('cotton');
    const payout = get(cotton ? 'recycling_payout_cotton_per_unit' : 'recycling_payout_other_per_unit');
    const gross = money(qty * payout);
    const sorting = money(qty * get('recycling_sorting_per_unit'));
    const fee = money(get('recycling_manifest_fee'));
    const net = money(gross - sorting - fee);
    options.push({
      strategy: 'Recycling',
      feasible: net > 0,
      feasibilityReason: net > 0 ? 'Fibre recycling channel pays more than sorting and transport cost.' : 'Recycler payout would not cover sorting and transport.',
      recoverableQty: qty,
      grossEstimatedValue: gross,
      estimatedCosts: money(sorting + fee),
      netRecoveryValue: net,
      valueType: 'Recovery Revenue',
      assumptions: [
        `Recycler payout ${usd(payout)}/${material.uom} (${cotton ? 'cotton-rich' : 'other fibres'})`,
        `Sorting and transport ${usd(get('recycling_sorting_per_unit'))}/${material.uom} plus ${usd(fee)} manifest fee`,
      ],
      targetReference: 'Certified Fiber Recycler',
      costItems: [
        { label: 'Sorting & transport', amount: sorting },
        { label: 'Manifest fee', amount: fee },
      ],
      targetMaterialId: null,
    });
  }

  const ranked = [...options].sort((x, y) => Number(y.feasible) - Number(x.feasible) || y.netRecoveryValue - x.netRecoveryValue);
  const top = ranked[0]!;
  return {
    materialId: material.id,
    sku: material.sku,
    materialName: material.name,
    excessOrRiskQty: qty,
    bookValue,
    bestStrategy: top.strategy,
    estimatedNetRecoveryValue: top.feasible ? top.netRecoveryValue : 0,
    options: ranked,
    explanation: top.feasible
      ? `Best option: "${top.strategy}" (${top.valueType}) with an estimated net ${usd(top.netRecoveryValue)} on ${top.recoverableQty.toLocaleString()} ${material.uom}. The four options are alternatives for the same quantity — only one can be queued for it.`
      : 'No recovery option is currently feasible for this material.',
    excess,
    assumptionSettings: a,
  };
}

/** What-if estimate: reuse excess stock instead of buying new material. Not realized value. */
export function simulateProductionReuse(input: WhatIfReuseInput): WhatIfReuseResult {
  const reusableQty = Math.max(0, Math.min(input.availableExcessQty, input.requiredQty));
  const remainingNewPurchaseQty = Math.max(0, input.requiredQty - reusableQty);
  const avoidedProcurementCost = money(reusableQty * input.newPurchaseUnitPrice);
  const additionalProcessingAndHandlingCost = money(
    reusableQty * input.reprocessingCostPerUnit + (reusableQty > 0 ? input.handlingAndTransferCost : 0),
  );
  const newPurchaseRemainingCost = money(remainingNewPurchaseQty * input.newPurchaseUnitPrice);
  const netEstimatedFinancialBenefit = money(avoidedProcurementCost - additionalProcessingAndHandlingCost);
  const workingCapitalFreed = money(reusableQty * input.sourceUnitPrice);
  return {
    reusableQty,
    remainingNewPurchaseQty,
    avoidedProcurementCost,
    additionalProcessingAndHandlingCost,
    newPurchaseRemainingCost,
    netEstimatedFinancialBenefit,
    workingCapitalFreed,
    assumptions: [
      `Reusable quantity is limited to the ${input.availableExcessQty.toLocaleString()} units of true excess in ${input.sourceMaterialName}`,
      `Each reused unit avoids buying new at $${input.newPurchaseUnitPrice.toFixed(2)}`,
      `Reprocessing $${input.reprocessingCostPerUnit.toFixed(2)}/unit plus $${input.handlingAndTransferCost.toFixed(2)} handling/transfer`,
      `Frees $${workingCapitalFreed.toLocaleString()} of stock value (at $${input.sourceUnitPrice.toFixed(2)}/unit book price)`,
      'Estimate only — needs Production & QC confirmation and is not realized value',
    ],
    isEstimate: true,
  };
}
