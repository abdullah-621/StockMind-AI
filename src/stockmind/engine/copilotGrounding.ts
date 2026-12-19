// Pure helpers that keep the Copilot grounded in database records.

export interface KnownCodes {
  skus: string[];
  orders: string[];
  warehouses: string[];
  purchaseOrders: string[];
}

const CODE_RE = /\b[A-Z]{2,4}(?:-[A-Z0-9/]{1,8}){1,4}\b/gi;

/** Codes that look like a SKU, order or warehouse code in the question. */
export function extractCodes(question: string): string[] {
  const found = question.match(CODE_RE) ?? [];
  return [
    ...new Set(
      found.map((c) => c.toUpperCase()).filter((c) => /\d/.test(c) || c.split("-").length >= 3),
    ),
  ];
}

/** Codes mentioned in the question that do not exist in the database. */
export function findUnknownCodes(question: string, known: KnownCodes): string[] {
  const all = new Set(
    [...known.skus, ...known.orders, ...known.warehouses, ...known.purchaseOrders].map((c) =>
      c.toUpperCase(),
    ),
  );
  return extractCodes(question).filter((c) => !all.has(c));
}

export function unknownCodeAnswer(codes: string[]): string {
  const list = codes.map((c) => `**${c}**`).join(", ");
  return (
    `I can't find ${list} in the StockMind database, so I have no quantity, value or status to report for ${codes.length > 1 ? "them" : "it"} ` +
    `and I won't estimate one. Check the code in Smart Inventory (materials), Demand & Reorder (purchase orders) or Material Matching (production orders), then ask again with the exact code.`
  );
}

/** Every code cited in an answer that is not a real record — used to reject invented citations. */
export function findInventedCodes(answer: string, known: KnownCodes): string[] {
  return findUnknownCodes(answer, known).filter((c) => !/^DOC-/.test(c));
}

export interface CopilotMethodologyDoc {
  docId: string;
  title: string;
  content: string;
}

const METHODOLOGY_QUESTION_RE =
  /\b(methodology|method|policy|policies|how (?:is|are|do|does|did)|why|formula|calculation|calculated|score|scoring|rule|rules|definition|define|explain|explanation|qc sign|sign-off|approval process)\b/i;

/**
 * Methodology is reference material, not part of every operational answer.
 * Include it only when the user asks how/why something is calculated or
 * governed. A normal "which materials are at risk?" question gets records,
 * not a policy dump.
 */
export function selectMethodologyDocs<T extends CopilotMethodologyDoc>(
  question: string,
  docs: T[],
): T[] {
  if (!METHODOLOGY_QUESTION_RE.test(question)) return [];
  const q = question.toLowerCase();
  const selected = docs.filter((d) => {
    if (d.docId === "DOC-RISK-01") return /dead|risk|score/.test(q);
    if (d.docId === "DOC-COMP-02") return /compat|match|substitut|qc|sign/.test(q);
    if (d.docId === "DOC-RECOV-03")
      return /recover|net recovery|recovery value|liquidat|resale|recycle/.test(q);
    return true;
  });
  return selected.length > 0 ? selected : docs.slice(0, 1);
}

export interface CopilotPortfolioSnapshot {
  totalActiveSkus: number;
  potentialDeadAndOverstockSkus: number;
  highRiskMaterialCount: number;
  totalInventoryValueUsd: number | null;
}

export interface CopilotTopRiskMaterial {
  sku: string;
  name: string;
  category: string;
  score: number;
  daysInactive: number;
  monthsOfSupply: number;
  inventoryValueUsd: number | null;
  recommendedAction?: string;
}

export interface CopilotRecoveryRow {
  sku: string;
  name: string;
  strategy: string;
  recoverableQty: number;
  netEstimatedValueUsd: number | null;
  approvalStatus: string;
}

/**
 * Last-line guard against the failure mode where a model sees a large JSON
 * context and answers as if the portfolio were empty. This deliberately
 * checks only exact, portfolio-level zero claims; a legitimate "0 materials
 * in warehouse X" remains allowed because it is not a total/active claim.
 */
export function hasFalseZeroPortfolioClaim(
  answer: string,
  snapshot: CopilotPortfolioSnapshot,
): boolean {
  const text = answer.replace(/,/g, "").toLowerCase();
  if (snapshot.totalActiveSkus > 0) {
    const totalZeroPatterns = [
      /\btotal active skus?\s*[:=]?\s*0\b/,
      /\bactive skus?\s*[:=]?\s*0\b/,
      /\b0\s+(?:total\s+)?(?:active\s+)?(?:materials?|skus?)\b(?!\s+(?:in|at|for|from|within|under)\b)/,
      /\bno\s+(?:active\s+)?(?:materials?|skus?)\s+(?:are\s+)?(?:in|logged|recorded|available|identified)\b/,
      /\bthere are no (?:materials?|skus?)\b/,
    ];
    if (totalZeroPatterns.some((re) => re.test(text))) return true;
  }
  if (snapshot.potentialDeadAndOverstockSkus > 0) {
    const potentialZeroPatterns = [
      /\bpotential dead(?:\/overstock| and overstock|[- ]stock)? skus?\s*[:=]?\s*0\b/,
      /\b0\s+potential dead(?:\/overstock| and overstock|[- ]stock)?\s+(?:materials?|skus?)?\b/,
    ];
    if (potentialZeroPatterns.some((re) => re.test(text))) return true;
  }
  if (snapshot.highRiskMaterialCount > 0) {
    const highRiskZeroPatterns = [
      /\b0\s+materials?\s+(?:identified\s+)?with high (?:dead-stock )?risk\b/,
      /\bhigh (?:dead-stock )?risk materials?\s*[:=]?\s*0\b/,
      /\bno (?:at-risk|high-risk|high dead-stock risk) materials?\b/,
      /\bno materials? (?:are )?at risk\b/,
    ];
    if (highRiskZeroPatterns.some((re) => re.test(text))) return true;
  }
  if (snapshot.totalInventoryValueUsd !== null && snapshot.totalInventoryValueUsd > 0) {
    if (/\b(?:total )?inventory value\s*[:=]?\s*\$?0(?:\.0+)?\b/.test(text)) return true;
  }
  return false;
}

const usd = (value: number) =>
  `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Deterministic grounded fallback. Used if the model still contradicts the
 * exact portfolio counts after one correction retry, so the user never sees
 * a false empty-portfolio answer.
 */
export function buildGroundedCopilotFallback(args: {
  snapshot: CopilotPortfolioSnapshot;
  topRiskMaterials: CopilotTopRiskMaterial[];
  recoveryPipeline?: CopilotRecoveryRow[];
  syntheticMaterials?: number;
}): string {
  const { snapshot, topRiskMaterials, recoveryPipeline = [], syntheticMaterials } = args;
  const lines: string[] = [];
  const valueText =
    snapshot.totalInventoryValueUsd === null
      ? "inventory value is restricted for your role"
      : `inventory value is **${usd(snapshot.totalInventoryValueUsd)}**`;
  lines.push(
    `StockMind currently has **${snapshot.totalActiveSkus} active SKUs** and ${valueText}. ` +
      `**${snapshot.highRiskMaterialCount} materials** are in the higher-risk group, including **${snapshot.potentialDeadAndOverstockSkus} potential dead/overstock SKUs**.`,
  );
  if (syntheticMaterials !== undefined && snapshot.totalActiveSkus > 0) {
    lines.push(
      syntheticMaterials === snapshot.totalActiveSkus
        ? "These records are synthetic sample data, not real factory results."
        : `${syntheticMaterials} of ${snapshot.totalActiveSkus} materials are synthetic sample data.`,
    );
  }
  if (topRiskMaterials.length > 0) {
    lines.push("", "### Highest-risk materials");
    for (const item of topRiskMaterials.slice(0, 8)) {
      const value =
        item.inventoryValueUsd === null ? "value restricted" : usd(item.inventoryValueUsd);
      const action = item.recommendedAction ? ` Next step: ${item.recommendedAction}` : "";
      lines.push(
        `- **${item.sku}** — ${item.name}: **${item.category}**, risk score **${item.score}**, ${item.daysInactive} days inactive, ${item.monthsOfSupply} months of supply, ${value}.${action}`,
      );
    }
  }
  if (recoveryPipeline.length > 0) {
    lines.push("", "### Recovery options already in the pipeline");
    for (const row of recoveryPipeline.slice(0, 5)) {
      const value =
        row.netEstimatedValueUsd === null
          ? "estimated value restricted"
          : `estimated net value ${usd(row.netEstimatedValueUsd)}`;
      lines.push(
        `- **${row.sku}** — ${row.strategy}: ${row.recoverableQty} units, ${value}, status **${row.approvalStatus}**.`,
      );
    }
  }
  lines.push(
    "",
    "Recovery, substitution, transfer and purchase decisions still need human approval in StockMind before execution.",
  );
  return lines.join("\n");
}

export interface OpenBomContextRow {
  order_code: string;
  style_name?: string;
  order_status?: string;
  sku: string;
  required_qty: number | string;
  allocated_qty: number | string;
}

/**
 * Aggregate open BOM demand by SKU for the Copilot context. Sending every
 * BOM line makes the prompt large and increases the chance that exact
 * portfolio counts are lost in the noise.
 */
export function aggregateOpenBomDemand(rows: OpenBomContextRow[], limit = 20) {
  const bySku = new Map<
    string,
    {
      sku: string;
      openQty: number;
      requiredQty: number;
      allocatedQty: number;
      orderCodes: string[];
      orderCount: number;
    }
  >();
  for (const row of rows) {
    const required = Number(row.required_qty) || 0;
    const allocated = Number(row.allocated_qty) || 0;
    const open = Math.max(0, required - allocated);
    if (open <= 0) continue;
    const current = bySku.get(row.sku) ?? {
      sku: row.sku,
      openQty: 0,
      requiredQty: 0,
      allocatedQty: 0,
      orderCodes: [],
      orderCount: 0,
    };
    current.openQty += open;
    current.requiredQty += required;
    current.allocatedQty += allocated;
    current.orderCount += 1;
    if (!current.orderCodes.includes(row.order_code) && current.orderCodes.length < 3)
      current.orderCodes.push(row.order_code);
    bySku.set(row.sku, current);
  }
  const aggregated = [...bySku.values()].sort((a, b) => b.openQty - a.openQty);
  return {
    totalOpenBomLines: rows.length,
    skusWithOpenDemand: aggregated.length,
    topOpenBomDemandBySku: aggregated.slice(0, limit),
  };
}
