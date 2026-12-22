export type UserRole =
  | "Admin"
  | "Inventory Manager"
  | "Procurement Officer"
  | "Warehouse Manager"
  | "Production Planner";

export type RiskCategory =
  | "Healthy Stock"
  | "Slow-Moving Stock"
  | "Excess Stock"
  | "Potential Dead Stock"
  | "Critical Overstock"
  | "At-Risk Inventory";

export type RecoveryStrategyType =
  "Reuse in Production" | "Inter-Warehouse Transfer" | "Resale / Liquidation" | "Recycling";

export type ApprovalStatus = "Pending Review" | "Approved" | "Rejected" | "Modified" | "Executed";

export interface MaterialRecord {
  id: number;
  sku: string;
  name: string;
  categoryId: number;
  categoryName: string;
  materialType: string;
  composition: string;
  color: string;
  colorFamily: string;
  gsm: number;
  widthInches: number;
  construction: string;
  qualityGrade: "A" | "B" | "C";
  uom: "kg" | "meters" | "cones" | "pcs";
  availableQty: number;
  reservedQty: number;
  warehouseId: number;
  warehouseCode: string;
  warehouseName: string;
  supplierId: number;
  supplierName: string;
  purchasePrice: number;
  purchaseDate: string;
  lastMovementDate: string;
  batchNumber: string;
  minStockLevel: number;
  leadTimeDays: number;
  shelfLifeDays: number | null;
  seasonalPeakMonths: number[];
  isSynthetic: boolean;
  /** Value of the batch balances (sum of quantity x batch unit cost). */
  stockValue?: number;
  batchCount?: number;
  warehouseCount?: number;
  shrinkagePct?: number | null;
  colorFastnessRating?: number | null;
}

export interface RiskFactorContribution {
  factor: string;
  impactPoints: number;
  detail: string;
  direction: "increases_risk" | "reduces_risk";
}

export interface RiskAssessmentResult {
  materialId: number;
  sku: string;
  materialName: string;
  riskCategory: RiskCategory;
  riskScore: number;
  baselineMethod: "Rule-Based + Statistical Anomaly";
  daysSinceLastMovement: number;
  avgMonthlyDemand: number;
  turnoverRatio: number;
  monthsOfSupply: number;
  upcomingBomQty: number;
  anomalyZScore: number;
  isConsumptionAnomaly: boolean;
  contributions: RiskFactorContribution[];
  explanation: string;
  recommendedAction: string;
  inventoryValue: number;
  modelVersion: string;
  engineName: string;
  baseScore: number;
  consumptionTrendPct: number;
  reservedSharePct: number;
  shelfLifeRemainingDays: number | null;
  isPeakSeasonApproaching: boolean;
  /** Trained-ML signal (synthetic v2), when available; rule score above stays authoritative. */
  mlDeadStockProb90d?: number | null;
  mlForecastNextMonthQty?: number | null;
  mlModelVersion?: string | null;
  /** Where the ML numbers came from: live ML service call or precomputed fallback. */
  mlPredictionSource?: "live" | "precomputed" | null;
}

export interface MonthlyDemandPoint {
  period: string; // YYYY-MM
  actualQty: number | null;
  isForecast?: boolean;
  forecastQty?: number;
  lowerBound?: number;
  upperBound?: number;
  /** Known demand from open production orders due in this month (required minus issued). */
  bomDemandQty?: number;
  /** The statistical model's own figure, before known BOM demand is taken into account. */
  statisticalQty?: number;
}

export type ForecastModelName = "Moving Average" | "Holt Exponential Smoothing" | "Seasonal Naive";

export interface ModelEvaluationMetrics {
  modelName: ForecastModelName;
  mae: number;
  rmse: number;
  wape: number; // %
  validationPeriods: number;
}

export interface ForecastOutput {
  materialId: number;
  sku: string;
  materialName: string;
  selectedModel: ForecastModelName;
  evaluations: ModelEvaluationMetrics[];
  series: MonthlyDemandPoint[];
  nextPeriodForecast: number;
  totalHorizonForecast: number;
  influentialFactors: Array<{ factor: string; weightLabel: string; description: string }>;
  splitSummary: string;
  modelVersion: string;
  engineName: string;
  horizonMonths: number;
  modelChosenBy: "Lowest WAPE" | "User selection";
  validation: {
    method: "Walk-forward (expanding window, one month ahead)";
    folds: number;
    minTrainMonths: number;
    firstPeriod: string | null;
    lastPeriod: string | null;
  };
  zeroDemand: boolean;
  notice: string | null;
  bomDemand: {
    totalOpenQty: number;
    withinHorizonQty: number;
    beyondHorizonQty: number;
    byMonth: Array<{ period: string; qty: number }>;
  };
}

export interface ReorderRecommendationResult {
  materialId: number;
  sku: string;
  materialName: string;
  availableQty: number;
  reservedQty: number;
  incomingPoQty: number;
  bomCommittedQty: number;
  netEffectiveStock: number;
  avgDailyDemand: number;
  leadTimeDays: number;
  safetyStock: number;
  reorderPoint: number;
  coverageDays: number;
  estimatedStockoutDate: string | null;
  stockoutRiskLevel: "Critical" | "High" | "Moderate" | "Low";
  recommendedReorderQty: number;
  suggestedReorderDate: string;
  supplierRiskNote: string;
  explanation: string;
}

export interface MaterialSpecQuery {
  targetMaterialId?: number;
  categoryName: string;
  composition: string;
  color: string;
  colorFamily: string;
  gsm: number;
  widthInches: number;
  construction: string;
  minQualityGrade?: "A" | "B" | "C";
  strictComposition?: boolean;
  requiredQty?: number;
  gsmTolerancePct?: number;
  shrinkagePct?: number | null;
  colorFastnessRating?: number | null;
  buyerName?: string;
  minSimilarityPct?: number;
}

export interface BuyerRestriction {
  buyerName: string;
  ruleType:
    | "min_quality_grade"
    | "max_gsm_tolerance_pct"
    | "excluded_fiber"
    | "exact_colour_required"
    | "excluded_material"
    | "approved_buyers_only"
    | "shade_approval_required";
  /** Set when the rule applies to one material rather than to everything a buyer orders. */
  materialId?: number | null;
  ruleValue: string;
}

export interface RejectedCandidate {
  materialId: number;
  sku: string;
  reason: string;
}

export interface CompatibilityCandidate {
  materialId: number;
  sku: string;
  materialName: string;
  warehouseCode: string;
  warehouseName: string;
  availableQty: number;
  uom: string;
  unitPrice: number;
  similarityScore: number; // 0-100
  knnDistance: number;
  matchingAttributes: string[];
  attributeDifferences: string[];
  explanation: string;
  potentialUseCase: string;
  requiresQcApproval: true;
  qcNote: string;
  compositionMatchPct: number;
  constraintsPassed: string[];
  stockRiskCategory?: RiskCategory | null;
  stockRiskNote?: string | null;
  qcStatus?: "Approved" | "Pending QC" | "Rejected" | null;
}

export interface RecoveryOptionEvaluation {
  strategy: RecoveryStrategyType;
  feasible: boolean;
  feasibilityReason: string;
  recoverableQty: number;
  grossEstimatedValue: number;
  estimatedCosts: number;
  netRecoveryValue: number;
  valueType: "Avoided Procurement Cost" | "Recovery Revenue" | "None";
  assumptions: string[];
  targetReference: string | null;
  costItems: Array<{ label: string; amount: number }>;
  targetMaterialId: number | null;
}

export interface RecoveryPlanResult {
  materialId: number;
  sku: string;
  materialName: string;
  excessOrRiskQty: number;
  bookValue: number;
  bestStrategy: RecoveryStrategyType;
  estimatedNetRecoveryValue: number;
  options: RecoveryOptionEvaluation[];
  explanation: string;
  excess: ExcessBreakdown;
  assumptionSettings: Record<string, number>;
}

export interface ExcessBreakdown {
  freeQty: number;
  keepForDemandQty: number;
  bomNeedQty: number;
  queuedQty: number;
  excessQty: number;
  explanation: string;
}

export interface WhatIfReuseInput {
  sourceMaterialId: number;
  sourceMaterialName: string;
  sourceUnitPrice: number;
  availableExcessQty: number;
  requiredQty: number;
  newPurchaseUnitPrice: number;
  reprocessingCostPerUnit: number;
  handlingAndTransferCost: number;
}

export interface WhatIfReuseResult {
  reusableQty: number;
  remainingNewPurchaseQty: number;
  avoidedProcurementCost: number;
  additionalProcessingAndHandlingCost: number;
  newPurchaseRemainingCost: number;
  netEstimatedFinancialBenefit: number;
  workingCapitalFreed: number;
  assumptions: string[];
  isEstimate: true;
}
