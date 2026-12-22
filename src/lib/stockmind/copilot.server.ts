import { totalInventoryValue as sumInventoryValue } from "@/stockmind/engine/valuation";
// Port of server/copilot.ts. Keeps the source's Google Gemini provider (GEMINI_API_KEY, GEMINI_MODEL).
import { ApiError, rpc, type Db, type SessionMember } from "./db.server";
import { computeInventoryAnalytics } from "./services.server";
import {
  aggregateOpenBomDemand,
  buildGroundedCopilotFallback,
  extractCodes,
  findInventedCodes,
  findUnknownCodes,
  hasFalseZeroPortfolioClaim,
  selectMethodologyDocs,
  unknownCodeAnswer,
  type CopilotPortfolioSnapshot,
  type KnownCodes,
} from "@/stockmind/engine/copilotGrounding";

const STOCKMIND_KNOWLEDGE_DOCS = [
  {
    docId: "DOC-RISK-01",
    title: "Dead Stock Classification Methodology",
    content:
      "StockMind AI never labels a material as dead stock solely from days since last movement. Risk scores combine inactivity window, historical consumption velocity, turnover ratio, months of supply, upcoming Production Order BOM commitments, reserved quantities, seasonal peak windows, quality grade, and shelf-life limits.",
  },
  {
    docId: "DOC-COMP-02",
    title: "Material Compatibility & QC Sign-off Policy",
    content:
      "Material Compatibility Intelligence runs a two-stage hybrid match: hard constraints first (same category, free stock at least the required quantity, quality grade floor, GSM within tolerance, sufficient width, buyer restrictions), then weighted similarity on composition by fibre percentage (28%), construction (20%), GSM (16%), colour (12%), width (8%), shrinkage (8%) and colour fastness (8%). The target material is never its own substitute and only QC-approved pairs are usable. High similarity does NOT guarantee technical compatibility; Production & QC must approve shrinkage, colorfastness, and marker yield.",
  },
  {
    docId: "DOC-RECOV-03",
    title: "Dead Stock Recovery Financial Rules",
    content:
      "Net Recovery Value = Expected Recovery Revenue or Avoided Procurement Cost minus Relevant Recovery Costs. Strategies (Reuse in Production, Inter-Warehouse Transfer, Resale/Liquidation, Recycling) are alternatives for the same true excess quantity (free stock above demand cover and open BOM needs, minus anything already queued), using the rates saved in Settings. Estimated recovery values are strictly separated from Realized values recorded upon execution.",
  },
];

const SYSTEM_INSTRUCTION = `You are StockMind AI Inventory Copilot for garments and textile manufacturing.
STRICT GROUNDING RULES:
1. Answer ONLY using the verified database records in the JSON context. Methodology documents are included only when the user asks how/why something is calculated or governed; do not add a methodology section when none is provided.
2. The portfolioSnapshot counts are exact database counts. Repeat them exactly when relevant. If totalActiveSkus is greater than 0, never say there are 0/no active materials or SKUs. If highRiskMaterialCount is greater than 0, never say there are no at-risk materials.
3. NEVER invent SKUs, quantities, prices, warehouse codes, dates, or financial savings. If a requested detail is not in the context or is restricted for the user's role, say that plainly instead of estimating.
4. Cite exact SKU, warehouse, production-order or purchase-order codes from the context when you discuss specific records.
5. Clearly distinguish Estimated Recovery Value from Realized Recovery Value.
6. If "codesInQuestionNotFoundInDatabase" lists a code, say plainly that it is not in the database and give no quantity, value or date for it.
7. Stock mutations, purchase orders, transfers and material substitutions require human approval in StockMind. Mention this only as one short final line when the answer recommends an action; do not append a long policy disclaimer to every answer.

ANSWER FORMAT:
- Start with a direct 1-2 sentence summary containing the exact headline count/value.
- Then use short bullets or a compact table for the top records. Prefer the top 5-8 records unless the user asks for more.
- Use bold only for key figures and SKU codes. Use a heading only when it helps scanning.
- Keep the answer under about 250 words unless the user explicitly asks for a longer list.
- Do not dump methodology, definitions or system rules unless the user asked for them.`;

const HIGH_RISK_CATEGORIES = [
  "Potential Dead Stock",
  "Critical Overstock",
  "Excess Stock",
  "Slow-Moving Stock",
];
const POTENTIAL_DEAD_CATEGORIES = ["Potential Dead Stock", "Critical Overstock"];

function questionNeeds(question: string) {
  const q = question.toLowerCase();
  const deadRisk = /dead|risk|slow|excess|overstock|idle|inactive/.test(q);
  const recovery = /recover|reuse|liquidat|resale|recycle|transfer|excess/.test(q);
  const stockout = /stockout|stock-out|reorder|shortage|run out|next 30|coverage/.test(q);
  const production = /production|bom|order|reuse|style|buyer/.test(q);
  const purchasing = /purchase|supplier|po\b|incoming|procure/.test(q);
  const compatibility = /compat|substitut|match|alternative|similar|qc/.test(q);
  const financial =
    /value|financial|money|cost|at risk|realized|recovery value|inventory worth/.test(q);
  const warehouse = /warehouse|location|where/.test(q);
  const general = /inventory|material|sku|stock|portfolio|summary|overview/.test(q);
  return {
    deadRisk,
    recovery,
    stockout,
    production,
    purchasing,
    compatibility,
    financial,
    warehouse,
    general,
  };
}

async function callGemini(args: {
  apiKey: string;
  model: string;
  prompt: string;
}): Promise<string> {
  let res: Response;
  try {
    res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(args.model)}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": args.apiKey },
        signal: AbortSignal.timeout(60_000),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
          contents: [{ role: "user", parts: [{ text: args.prompt }] }],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 1000,
            // Free-tier Flash is much faster without extended thinking; the
            // answer is grounded in the supplied records, not reasoning-heavy.
            thinkingConfig: { thinkingBudget: 0 },
          },
        }),
      },
    );
  } catch (error) {
    const name = error instanceof Error ? error["name"] : "";
    if (name === "TimeoutError" || name === "AbortError") {
      throw new ApiError(
        504,
        "The Copilot took too long to answer. Please try again; a shorter question may help.",
      );
    }
    console.error("[StockMind] Gemini request failed", error);
    throw new ApiError(
      502,
      "The Copilot could not reach the AI provider right now. Please try again.",
    );
  }

  if (!res.ok) {
    console.error("[StockMind] Gemini error", res.status, (await res.text()).slice(0, 500));
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      throw new ApiError(502, "The Gemini API key was rejected. An Admin needs to check the key.");
    }
    if (res.status === 429)
      throw new ApiError(429, "The Copilot is busy right now. Please try again in a minute.");
    throw new ApiError(502, "The Copilot could not answer right now. Please try again.");
  }

  const body = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const answer = (body.candidates?.[0]?.content?.parts ?? [])
    .map((p) => p.text ?? "")
    .join("")
    .trim();
  if (!answer)
    throw new ApiError(
      502,
      "Gemini returned an empty response. Please try rephrasing your question.",
    );
  return answer;
}

export async function runCopilotQuery(db: Db, user: SessionMember, queryText: string) {
  const model = process.env["GEMINI_MODEL"] || "gemini-2.5-flash";
  const needs = questionNeeds(queryText);

  const [analytics, whRes, poRes, recRes, realizedRes, bomRes] = await Promise.all([
    computeInventoryAnalytics(db),
    db.from("warehouses").select("code, name"),
    needs.purchasing || needs.stockout
      ? db
          .from("v_purchase_orders")
          .select(
            "po_number, status, supplier_name, warehouse_code, expected_delivery_date, total_amount",
          )
          .order("id", { ascending: false })
          .limit(10)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null }),
    needs.recovery || needs.deadRisk || needs.financial || needs.general
      ? db
          .from("v_recovery_recommendations")
          .select(
            "id, sku, material_name, strategy, recoverable_qty, net_estimated_value, value_type, approval_status, target_reference",
          )
          .order("net_estimated_value", { ascending: false })
          .limit(8)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null }),
    needs.recovery || needs.financial
      ? db
          .from("v_recovery_actions")
          .select("id, sku, action_type, actual_recovered_qty, realized_net_value, executed_at")
          .order("executed_at", { ascending: false })
          .limit(8)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null }),
    needs.production || needs.recovery || needs.deadRisk || needs.stockout
      ? db
          .from("v_bom_items")
          .select("order_code, style_name, order_status, sku, required_qty, allocated_qty")
          .in("order_status", ["Planned", "In Progress"])
          .limit(2500)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null }),
  ]);

  const { materials, risks, reorders } = analytics;
  const canSeeFullFinancials = ["Admin", "Inventory Manager", "Procurement Officer"].includes(
    user.role,
  );
  const known: KnownCodes = {
    skus: materials.map((m) => m.sku),
    orders: [...new Set((bomRes.data ?? []).map((b) => String(b.order_code)))],
    warehouses: (whRes.data ?? []).map((w) => String(w.code)),
    purchaseOrders: (poRes.data ?? []).map((p) => String(p.po_number)),
  };
  const mentioned = extractCodes(queryText);
  const unknownCodes = findUnknownCodes(queryText, known);

  // A question only about codes that do not exist is answered from the database check alone:
  // no model call, so nothing can be invented.
  if (unknownCodes.length > 0 && unknownCodes.length === mentioned.length) {
    const answer = unknownCodeAnswer(unknownCodes);
    await rpc(
      db,
      "sm_log_copilot",
      { p_query: queryText, p_response: answer, p_citations: [] },
      "Failed to save Copilot history.",
    );
    return {
      answer,
      citations: [],
      groundedRecordsCount: 0,
      model: "database lookup (no AI model used)",
    };
  }

  const apiKey = process.env["GEMINI_API_KEY"];
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY" || apiKey === "<redacted>") {
    throw new ApiError(
      503,
      "The AI Inventory Copilot is not connected yet. An Admin needs to add the Gemini API key.",
    );
  }

  const riskBySku = new Map(risks.map((r) => [r["sku"], r]));
  const reorderBySku = new Map(reorders.map((r) => [r["sku"], r]));
  const focusRecords = materials
    .filter((m) => mentioned.includes(m.sku.toUpperCase()))
    .slice(0, 10)
    .map((m) => {
      const r = riskBySku.get(m.sku);
      const ro = reorderBySku.get(m.sku);
      return {
        sku: m.sku,
        name: m.name,
        warehouse: m.warehouseCode,
        availableQty: m.availableQty,
        reservedQty: m.reservedQty,
        freeQty: Math.max(0, m.availableQty - m.reservedQty),
        uom: m.uom,
        unitPriceUsd: canSeeFullFinancials ? m.purchasePrice : "[Restricted for role]",
        lastMovementDate: m.lastMovementDate,
        risk: r
          ? {
              category: r.riskCategory,
              score: r.riskScore,
              daysInactive: r.daysSinceLastMovement,
              monthsOfSupply: r.monthsOfSupply,
              recommendedAction: r.recommendedAction,
            }
          : null,
        reorder: ro
          ? {
              netEffectiveStock: ro.netEffectiveStock,
              reorderPoint: ro.reorderPoint,
              safetyStock: ro.safetyStock,
              coverageDays: ro.coverageDays,
              stockoutRisk: ro.stockoutRiskLevel,
              recommendedOrderQty: ro.recommendedReorderQty,
              incomingPoQty: ro.incomingPoQty,
            }
          : null,
      };
    });

  const recoveryRows: Array<Record<string, unknown>> = (recRes.data ?? []).map((r) => ({
    ...(r as Record<string, unknown>),
    name: (r as Record<string, unknown>)["material_name"],
  }));
  const realizedRows = realizedRes.data ?? [];
  const totalInventoryValue = sumInventoryValue(materials);
  const highRiskAll = risks
    .filter((r) => HIGH_RISK_CATEGORIES.includes(r.riskCategory))
    .sort((a, b) => b.riskScore - a.riskScore || b.inventoryValue - a.inventoryValue);
  const highRiskItems = highRiskAll.slice(0, 10);
  const stockoutAll = reorders
    .filter((r) => r.stockoutRiskLevel === "Critical" || r.stockoutRiskLevel === "High")
    .sort((a, b) => a.coverageDays - b.coverageDays);
  const stockoutRisks = stockoutAll.slice(0, 8);
  const syntheticMaterials = materials.filter((m) => m.isSynthetic).length;

  const portfolioSnapshot: CopilotPortfolioSnapshot = {
    totalActiveSkus: materials.length,
    potentialDeadAndOverstockSkus: risks.filter((r) =>
      POTENTIAL_DEAD_CATEGORIES.includes(r.riskCategory),
    ).length,
    highRiskMaterialCount: highRiskAll.length,
    totalInventoryValueUsd: canSeeFullFinancials ? Number(totalInventoryValue.toFixed(2)) : null,
  };

  const relevantDocs = selectMethodologyDocs(queryText, STOCKMIND_KNOWLEDGE_DOCS);
  const openBomDemand = aggregateOpenBomDemand(
    (bomRes.data ?? []).map((b) => ({
      order_code: String(b.order_code),
      style_name: String(b.style_name ?? ""),
      order_status: String(b.order_status ?? ""),
      sku: String(b.sku),
      required_qty: Number(b.required_qty) || 0,
      allocated_qty: Number(b.allocated_qty) || 0,
    })),
    12,
  );

  const relevantSkus = new Set<string>([
    ...focusRecords.map((r) => r["sku"]),
    ...(needs.deadRisk || needs.recovery || needs.general
      ? highRiskItems.map((r) => r["sku"])
      : []),
    ...(needs.stockout ? stockoutRisks.map((r) => r["sku"]) : []),
    ...recoveryRows.map((r) => String(r["sku"])),
  ]);
  const warehouseSample =
    needs.compatibility || needs.warehouse
      ? materials
          .filter((m) => relevantSkus.has(m.sku) || Math.max(0, m.availableQty - m.reservedQty) > 0)
          .sort(
            (a, b) =>
              Math.max(0, b.availableQty - b.reservedQty) -
              Math.max(0, a.availableQty - a.reservedQty),
          )
          .slice(0, 20)
          .map((m) => ({
            sku: m.sku,
            name: m.name,
            warehouse: `${m.warehouseCode} (${m.warehouseName})`,
            freeQty: Math.max(0, m.availableQty - m.reservedQty),
            uom: m.uom,
            gsm: m.gsm,
            widthInches: m.widthInches,
            color: m.color,
            construction: m.construction,
          }))
      : [];

  const topRiskMaterials = highRiskItems.map((r) => ({
    sku: r["sku"],
    name: r.materialName,
    category: r.riskCategory,
    score: r.riskScore,
    daysInactive: r.daysSinceLastMovement,
    monthsOfSupply: r.monthsOfSupply,
    upcomingBomQty: r.upcomingBomQty,
    inventoryValueUsd: canSeeFullFinancials ? r.inventoryValue : null,
    recommendedAction: r.recommendedAction,
  }));

  // Exact counts first, then only the record groups this question needs.
  // The old context sent every material and every open BOM line, which made
  // answers slower and made the headline counts easier for the model to miss.
  const groundedContext: Record<string, unknown> = {
    portfolioSnapshot: {
      ...portfolioSnapshot,
      totalInventoryValueUsd:
        portfolioSnapshot.totalInventoryValueUsd === null
          ? "[Restricted for role]"
          : portfolioSnapshot.totalInventoryValueUsd,
      syntheticMaterials,
      factoryMaterials: materials.length - syntheticMaterials,
      criticalOrHighStockoutCount: stockoutAll.length,
    },
    dataProvenanceNotice: `${syntheticMaterials} of ${materials.length} materials are synthetic sample data; the rest were entered or imported by the factory.`,
    codesInQuestionNotFoundInDatabase: unknownCodes,
    recordsForCodesInQuestion: focusRecords,
    authenticatedUserRole: user.role,
  };
  if (
    needs.deadRisk ||
    needs.recovery ||
    needs.financial ||
    needs.general ||
    focusRecords.length > 0
  ) {
    groundedContext["topRiskMaterials"] = topRiskMaterials;
  }
  if (needs.stockout || needs.general) {
    groundedContext["stockoutAlerts"] = stockoutRisks.map((s) => ({
      sku: s.sku,
      name: s.materialName,
      riskLevel: s.stockoutRiskLevel,
      availableQty: s.availableQty,
      reservedQty: s.reservedQty,
      incomingPoQty: s.incomingPoQty,
      coverageDays: s.coverageDays,
      estimatedStockoutDate: s.estimatedStockoutDate,
      recommendedReorderQty: s.recommendedReorderQty,
    }));
  }
  if (needs.recovery || needs.deadRisk || needs.financial || needs.general) {
    groundedContext["recoveryPipeline"] = canSeeFullFinancials
      ? recoveryRows
      : recoveryRows.map((r) => ({ ...r, net_estimated_value: "[Restricted for role]" }));
  }
  if (needs.recovery || needs.financial) {
    groundedContext["realizedRecoveries"] = canSeeFullFinancials
      ? realizedRows
      : realizedRows.map((r) => ({ ...r, realized_net_value: "[Restricted for role]" }));
  }
  if (needs.production || needs.recovery || needs.deadRisk || needs.stockout) {
    groundedContext["openBomDemand"] = openBomDemand;
  }
  if (needs.purchasing || needs.stockout) {
    groundedContext["purchaseOrders"] = (poRes.data ?? []).map((p) => ({
      ...p,
      total_amount: canSeeFullFinancials ? p.total_amount : "[Restricted for role]",
    }));
  }
  if (warehouseSample.length > 0) {
    groundedContext["warehouses"] = whRes.data ?? [];
    groundedContext["relevantWarehouseStockSample"] = warehouseSample;
  }
  if (relevantDocs.length > 0) {
    groundedContext["methodologyDocs"] = relevantDocs;
  }

  const prompt = `VERIFIED_BUSINESS_DATA_JSON:\n${JSON.stringify(groundedContext)}\n\nUSER_QUESTION:\n${queryText}`;
  const groundedFallback = () =>
    buildGroundedCopilotFallback({
      snapshot: portfolioSnapshot,
      topRiskMaterials,
      syntheticMaterials,
      recoveryPipeline: recoveryRows.map((r) => ({
        sku: String(r["sku"]),
        name: String(r["name"] ?? ""),
        strategy: String(r["strategy"] ?? ""),
        recoverableQty: Number(r["recoverable_qty"]) || 0,
        netEstimatedValueUsd: canSeeFullFinancials ? Number(r["net_estimated_value"]) || 0 : null,
        approvalStatus: String(r["approval_status"] ?? ""),
      })),
    });
  let answerText: string;
  try {
    answerText = await callGemini({ apiKey, model, prompt });
  } catch (error) {
    // Free-tier Gemini times out or rate-limits sometimes. One retry, then a
    // deterministic answer from the same verified records instead of an error.
    const status = error instanceof ApiError ? error.status : 0;
    if (status === 502 && error instanceof Error && /API key/.test(error.message)) throw error;
    console.warn("[StockMind] Copilot Gemini call failed; retrying once", error);
    try {
      answerText = await callGemini({ apiKey, model, prompt });
    } catch (retryError) {
      console.warn("[StockMind] Copilot retry failed; using grounded fallback", retryError);
      answerText = `${groundedFallback()}\n\n_The AI provider did not respond in time, so this answer was generated directly from the verified StockMind records above._`;
    }
  }

  if (hasFalseZeroPortfolioClaim(answerText, portfolioSnapshot)) {
    console.warn(
      "[StockMind] Copilot false-zero portfolio claim blocked; retrying once",
      portfolioSnapshot,
    );
    const correctionPrompt = `${prompt}\n\nCORRECTION REQUIRED:\nYour previous draft contradicted portfolioSnapshot. The exact counts are totalActiveSkus=${portfolioSnapshot.totalActiveSkus}, highRiskMaterialCount=${portfolioSnapshot.highRiskMaterialCount}, potentialDeadAndOverstockSkus=${portfolioSnapshot.potentialDeadAndOverstockSkus}. Rewrite the answer from the verified records. Do not say the portfolio, active SKUs or at-risk materials are zero when these counts are above zero. Do not add methodology unless methodologyDocs are present.`;
    try {
      const retry = await callGemini({ apiKey, model, prompt: correctionPrompt });
      answerText = hasFalseZeroPortfolioClaim(retry, portfolioSnapshot)
        ? buildGroundedCopilotFallback({
            snapshot: portfolioSnapshot,
            topRiskMaterials,
            syntheticMaterials,
            recoveryPipeline: recoveryRows.map((r) => ({
              sku: String(r["sku"]),
              name: String(r["name"] ?? ""),
              strategy: String(r["strategy"] ?? ""),
              recoverableQty: Number(r["recoverable_qty"]) || 0,
              netEstimatedValueUsd: canSeeFullFinancials
                ? Number(r["net_estimated_value"]) || 0
                : null,
              approvalStatus: String(r["approval_status"] ?? ""),
            })),
          })
        : retry;
    } catch (error) {
      console.warn("[StockMind] Copilot correction retry failed; using grounded fallback", error);
      answerText = buildGroundedCopilotFallback({
        snapshot: portfolioSnapshot,
        topRiskMaterials,
        syntheticMaterials,
        recoveryPipeline: recoveryRows.map((r) => ({
          sku: String(r["sku"]),
          name: String(r["name"] ?? ""),
          strategy: String(r["strategy"] ?? ""),
          recoverableQty: Number(r["recoverable_qty"]) || 0,
          netEstimatedValueUsd: canSeeFullFinancials ? Number(r["net_estimated_value"]) || 0 : null,
          approvalStatus: String(r["approval_status"] ?? ""),
        })),
      });
    }
  }

  // Any code in the answer that is not a real record is called out rather than left to look like data.
  const invented = findInventedCodes(answerText, known).filter((c) => !unknownCodes.includes(c));
  if (invented.length > 0) {
    answerText += `\n\n> Check: ${invented.join(", ")} ${invented.length > 1 ? "are" : "is"} not in the StockMind database. Disregard any figure attached to ${invented.length > 1 ? "them" : "it"}.`;
  }

  const citations: Array<{ type: string; code: string; label: string }> = [];
  for (const m of materials) {
    if (answerText.includes(m.sku))
      citations.push({ type: "Material", code: m.sku, label: `${m.name} (${m.warehouseCode})` });
  }
  for (const code of [...known.orders, ...known.purchaseOrders]) {
    if (answerText.includes(code))
      citations.push({
        type: known.orders.includes(code) ? "Production Order" : "Purchase Order",
        code,
        label: code,
      });
  }
  for (const w of whRes.data ?? []) {
    if (answerText.includes(String(w.code)))
      citations.push({ type: "Warehouse", code: String(w.code), label: String(w.name) });
  }
  for (const d of relevantDocs) {
    if (answerText.includes(d.docId) || answerText.toLowerCase().includes(d.title.toLowerCase())) {
      citations.push({ type: "Policy", code: d.docId, label: d.title });
    }
  }

  await rpc(
    db,
    "sm_log_copilot",
    { p_query: queryText, p_response: answerText, p_citations: citations },
    "Failed to save Copilot history.",
  );

  const groundedRecordsCount =
    focusRecords.length +
    (groundedContext["topRiskMaterials"] ? topRiskMaterials.length : 0) +
    (groundedContext["stockoutAlerts"] ? stockoutRisks.length : 0) +
    recoveryRows.length +
    realizedRows.length +
    openBomDemand.topOpenBomDemandBySku.length +
    warehouseSample.length;

  return {
    answer: answerText,
    citations: citations.slice(0, 8),
    groundedRecordsCount,
    model,
  };
}
