import type {
  BuyerRestriction,
  CompatibilityCandidate,
  MaterialRecord,
  MaterialSpecQuery,
  RejectedCandidate,
} from './types';

export const MATCHING_ENGINE_VERSION = 'matching-constraints-v2.0';
export const DEFAULT_GSM_TOLERANCE_PCT = 10;

const FIBER_ALIASES: Array<[RegExp, string]> = [
  [/cotton/, 'cotton'],
  [/polyester|\bpoly\b|\bpes\b/, 'polyester'],
  [/elastane|spandex|lycra/, 'elastane'],
  [/viscose|rayon/, 'viscose'],
  [/nylon|polyamide/, 'nylon'],
  [/wool/, 'wool'],
  [/acrylic/, 'acrylic'],
  [/linen|flax/, 'linen'],
  [/modal/, 'modal'],
  [/silk/, 'silk'],
];

function normalizeFiber(raw: string): string {
  const s = raw.toLowerCase().trim();
  for (const [re, name] of FIBER_ALIASES) if (re.test(s)) return name;
  return s.replace(/\s+/g, ' ');
}

/**
 * Parses "80% Cotton 20% Polyester", "80/20 Cotton/Polyester" or "Cotton" into fibre -> percentage.
 * Percentages stay attached to their own fibre, so 80/20 and 20/80 are different materials.
 */
export function parseComposition(comp: string): Map<string, number> {
  const out = new Map<string, number>();
  const text = comp.trim();
  if (!text) return out;
  const add = (fiber: string, pct: number) => {
    const f = normalizeFiber(fiber);
    if (f && pct > 0) out.set(f, (out.get(f) ?? 0) + pct);
  };

  const pairRe = /(\d+(?:\.\d+)?)\s*%\s*([a-zA-Z][a-zA-Z\s-]*?)(?=\s*(?:\d|[,/+&;]|$))/g;
  let m: RegExpExecArray | null;
  while ((m = pairRe.exec(text)) !== null) add(m[2]!, Number(m[1]));
  if (out.size > 0) return out;

  // "80/20 Cotton/Polyester"
  const ratio = /^\s*(\d+(?:\.\d+)?(?:\s*\/\s*\d+(?:\.\d+)?)+)\s+(.+)$/.exec(text);
  if (ratio) {
    const pcts = ratio[1]!.split('/').map((x) => Number(x.trim()));
    const fibers = ratio[2]!.split(/[/,]/).map((x) => x.trim()).filter(Boolean);
    if (pcts.length === fibers.length) {
      fibers.forEach((f, i) => add(f, pcts[i]!));
      if (out.size > 0) return out;
    }
  }
  add(text.replace(/[^a-zA-Z\s]/g, ' '), 100);
  return out;
}

/** Share of the blend the two compositions have in common (0..1). */
export function compositionSimilarity(a: string, b: string): number {
  const pa = parseComposition(a);
  const pb = parseComposition(b);
  if (pa.size === 0 || pb.size === 0) return 0;
  const totalA = [...pa.values()].reduce((x, y) => x + y, 0);
  const totalB = [...pb.values()].reduce((x, y) => x + y, 0);
  let overlap = 0;
  for (const [fiber, pct] of pa) overlap += Math.min(pct / totalA, (pb.get(fiber) ?? 0) / totalB);
  return Math.max(0, Math.min(1, overlap));
}

const QUALITY_RANK: Record<'A' | 'B' | 'C', number> = { A: 3, B: 2, C: 1 };

export interface MatchOptions {
  buyerRestrictions?: BuyerRestriction[];
  topK?: number;
}

export interface MatchResult {
  candidates: CompatibilityCandidate[];
  rejected: RejectedCandidate[];
  appliedConstraints: string[];
}

/**
 * Material matching. Stage 1 removes every material that breaks a hard constraint; stage 2 ranks the
 * rest by weighted similarity. A score never replaces Production/QC approval.
 */
export function matchMaterials(query: MaterialSpecQuery, inventory: MaterialRecord[], opts: MatchOptions = {}): MatchResult {
  const rules = (opts.buyerRestrictions ?? []).filter(
    (r) => !query.buyerName || r.buyerName.toLowerCase() === query.buyerName.toLowerCase(),
  );
  let minRank = QUALITY_RANK[query.minQualityGrade ?? 'B'];
  let gsmTol = query.gsmTolerancePct ?? DEFAULT_GSM_TOLERANCE_PCT;
  const excludedFibers: string[] = [];
  // Materials a named buyer does not accept at all (a material-level rule).
  const excludedMaterialIds = new Set<number>();
  let exactColour = false;
  for (const r of rules) {
    if (r.ruleType === 'min_quality_grade' && (r.ruleValue === 'A' || r.ruleValue === 'B' || r.ruleValue === 'C')) {
      minRank = Math.max(minRank, QUALITY_RANK[r.ruleValue]);
    } else if (r.ruleType === 'max_gsm_tolerance_pct' && Number(r.ruleValue) >= 0) {
      gsmTol = Math.min(gsmTol, Number(r.ruleValue));
    } else if (r.ruleType === 'excluded_fiber') {
      excludedFibers.push(normalizeFiber(r.ruleValue));
    } else if (r.ruleType === 'excluded_material') {
      if (query.buyerName && r.materialId) excludedMaterialIds.add(r.materialId);
    } else if (r.ruleType === 'exact_colour_required') {
      exactColour = exactColour || r.ruleValue.toLowerCase() !== 'false';
    }
  }
  const minGrade = (Object.keys(QUALITY_RANK) as Array<'A' | 'B' | 'C'>).find((g) => QUALITY_RANK[g] === minRank)!;
  const requiredQty = Math.max(0, query.requiredQty ?? 0);
  const minSim = query.minSimilarityPct ?? 45;

  const appliedConstraints = [
    `Same category (${query.categoryName})`,
    requiredQty > 0 ? `Free stock of at least ${requiredQty.toLocaleString()}` : 'Free (unreserved) stock above zero',
    `Quality grade ${minGrade} or better`,
    ...(query.gsm > 0 ? [`GSM within ±${gsmTol}% of ${query.gsm}`] : []),
    ...(query.widthInches > 0 ? [`Width at least ${query.widthInches}"`] : []),
    ...(excludedFibers.length ? [`Buyer excludes: ${excludedFibers.join(', ')}`] : []),
    ...(exactColour ? ['Buyer requires the exact colour'] : []),
    ...(excludedMaterialIds.size ? [`${excludedMaterialIds.size} materials not accepted by ${query.buyerName}`] : []),
    ...(query.strictComposition ? ['Same fibre blend (95%+ overlap)'] : []),
  ];

  const candidates: CompatibilityCandidate[] = [];
  const rejected: RejectedCandidate[] = [];
  const reject = (mat: MaterialRecord, reason: string) => rejected.push({ materialId: mat.id, sku: mat.sku, reason });

  for (const mat of inventory) {
    // The target material is never its own substitute.
    if (query.targetMaterialId !== undefined && mat.id === query.targetMaterialId) continue;

    if (mat.categoryName.toLowerCase() !== query.categoryName.toLowerCase()) {
      reject(mat, `Different category (${mat.categoryName})`);
      continue;
    }
    const freeQty = Math.max(0, mat.availableQty - mat.reservedQty);
    if (freeQty <= 0) {
      reject(mat, 'No free stock');
      continue;
    }
    if (requiredQty > 0 && freeQty < requiredQty) {
      reject(mat, `Free stock ${freeQty.toLocaleString()} ${mat.uom} is below the ${requiredQty.toLocaleString()} required`);
      continue;
    }
    if (QUALITY_RANK[mat.qualityGrade] < minRank) {
      reject(mat, `Grade ${mat.qualityGrade} is below the Grade ${minGrade} floor`);
      continue;
    }
    if (query.gsm > 0) {
      if (mat.gsm <= 0) {
        reject(mat, 'GSM not recorded');
        continue;
      }
      const drift = (Math.abs(mat.gsm - query.gsm) / query.gsm) * 100;
      if (drift > gsmTol + 1e-9) {
        reject(mat, `GSM ${mat.gsm} is ${drift.toFixed(1)}% off target (limit ±${gsmTol}%)`);
        continue;
      }
    }
    if (query.widthInches > 0) {
      if (mat.widthInches <= 0) {
        reject(mat, 'Width not recorded');
        continue;
      }
      if (mat.widthInches < query.widthInches) {
        reject(mat, `Width ${mat.widthInches}" is narrower than the ${query.widthInches}" needed`);
        continue;
      }
    }
    if (excludedMaterialIds.has(mat.id)) {
      reject(mat, `Not accepted by ${query.buyerName} (material restriction)`);
      continue;
    }
    const matFibers = parseComposition(mat.composition);
    const banned = excludedFibers.find((f) => (matFibers.get(f) ?? 0) > 0);
    if (banned) {
      reject(mat, `Buyer${query.buyerName ? ` ${query.buyerName}` : ''} does not accept ${banned}`);
      continue;
    }
    const colorExact = mat.color.toLowerCase() === query.color.toLowerCase();
    if (exactColour && !colorExact) {
      reject(mat, `Buyer requires the exact colour (${query.color})`);
      continue;
    }
    const compSim = compositionSimilarity(query.composition, mat.composition);
    if (query.strictComposition && compSim < 0.95) {
      reject(mat, `Fibre blend overlaps only ${Math.round(compSim * 100)}%`);
      continue;
    }

    const gsmSim = query.gsm > 0 ? Math.max(0, 1 - Math.abs(mat.gsm - query.gsm) / Math.max(1, query.gsm * (gsmTol / 100))) * 0.5 + 0.5 : 1;
    const widthSim = query.widthInches > 0 ? Math.max(0.5, 1 - (mat.widthInches - query.widthInches) / 40) : 1;
    const qc = query.construction.toLowerCase().trim();
    const mc = mat.construction.toLowerCase().trim();
    const constructionSim = !qc ? 1 : mc === qc ? 1 : mc.includes(qc) || qc.includes(mc) ? 0.72 : 0.2;
    const colorFamilyMatch = !!query.colorFamily && mat.colorFamily.toLowerCase() === query.colorFamily.toLowerCase();
    const colorSim = !query.color ? 1 : colorExact ? 1 : colorFamilyMatch ? 0.65 : 0.25;

    const targetShrink = query.shrinkagePct ?? null;
    const matShrink = mat.shrinkagePct ?? null;
    const shrinkSim = targetShrink !== null && matShrink !== null ? Math.max(0, 1 - Math.abs(matShrink - targetShrink) / 3) : null;
    const targetFast = query.colorFastnessRating ?? null;
    const matFast = mat.colorFastnessRating ?? null;
    const fastSim = targetFast !== null && matFast !== null ? (matFast >= targetFast ? 1 : Math.max(0, 1 - (targetFast - matFast) / 2)) : null;

    const parts: Array<[number, number | null]> = [
      [0.28, compSim],
      [0.2, constructionSim],
      [0.16, gsmSim],
      [0.08, widthSim],
      [0.12, colorSim],
      [0.08, shrinkSim],
      [0.08, fastSim],
    ];
    let wSum = 0;
    let sSum = 0;
    let dSum = 0;
    for (const [w, s] of parts) {
      if (s === null) continue;
      wSum += w;
      sSum += w * s;
      dSum += w * (1 - s) ** 2;
    }
    const similarityScore = Math.round((sSum / wSum) * 100);
    if (similarityScore < minSim) {
      reject(mat, `Similarity ${similarityScore}% is below the ${minSim}% minimum`);
      continue;
    }
    const knnDistance = Number(Math.sqrt(dSum / wSum).toFixed(3));

    const matching: string[] = [];
    const differences: string[] = [];
    if (compSim >= 0.95) matching.push(`Composition: ${mat.composition}`);
    else differences.push(`Composition: ${mat.composition} vs ${query.composition} (${Math.round(compSim * 100)}% blend overlap)`);
    if (constructionSim >= 0.9) matching.push(`Construction: ${mat.construction}`);
    else differences.push(`Construction: ${mat.construction} vs ${query.construction}`);
    if (query.gsm > 0) {
      const d = mat.gsm - query.gsm;
      if (Math.abs(d) <= query.gsm * 0.02) matching.push(`GSM: ${mat.gsm}`);
      else differences.push(`GSM: ${mat.gsm} (${d >= 0 ? '+' : ''}${d} vs ${query.gsm})`);
    }
    if (query.widthInches > 0) {
      const d = mat.widthInches - query.widthInches;
      if (d <= 2) matching.push(`Width: ${mat.widthInches}"`);
      else differences.push(`Width: ${mat.widthInches}" (${d}" wider — marker waste)`);
    }
    if (query.color) {
      if (colorExact) matching.push(`Colour: ${mat.color}`);
      else if (colorFamilyMatch) differences.push(`Shade: ${mat.color} vs ${query.color} (same ${mat.colorFamily} family)`);
      else differences.push(`Colour: ${mat.color} vs ${query.color} (re-dye or trim use only)`);
    }
    if (shrinkSim === null) differences.push('Shrinkage: not recorded for both — QC must test');
    else if (shrinkSim >= 0.9) matching.push(`Shrinkage: ${matShrink}%`);
    else differences.push(`Shrinkage: ${matShrink}% vs ${targetShrink}%`);
    if (fastSim === null) differences.push('Colour fastness: not recorded for both — QC must test');
    else if (fastSim >= 1) matching.push(`Colour fastness: ${matFast}/5`);
    else differences.push(`Colour fastness: ${matFast}/5 vs ${targetFast}/5`);

    candidates.push({
      materialId: mat.id,
      sku: mat.sku,
      materialName: mat.name,
      warehouseCode: mat.warehouseCode,
      warehouseName: mat.warehouseName,
      availableQty: freeQty,
      uom: mat.uom,
      unitPrice: mat.purchasePrice,
      similarityScore,
      knnDistance,
      matchingAttributes: matching,
      attributeDifferences: differences,
      explanation: `${similarityScore}% weighted similarity after passing every hard constraint. ${matching.length} attributes match; ${differences.length} need review.`,
      potentialUseCase: colorExact
        ? 'Direct substitution, subject to QC on shrinkage and fastness.'
        : colorFamilyMatch
          ? 'Tonal or contrast panels, or over-dyeing after a lab dip.'
          : 'Hidden linings, sampling, or re-dye conversion.',
      requiresQcApproval: true,
      qcNote: 'Similarity does not guarantee technical compatibility. Production/QC approval is required before use.',
      compositionMatchPct: Math.round(compSim * 100),
      constraintsPassed: appliedConstraints,
    });
  }

  return {
    candidates: candidates
      .sort((a, b) => b.similarityScore - a.similarityScore || b.availableQty - a.availableQty)
      .slice(0, opts.topK ?? 10),
    rejected,
    appliedConstraints,
  };
}

export function findCompatibleMaterials(query: MaterialSpecQuery, inventory: MaterialRecord[], topK = 8): CompatibilityCandidate[] {
  return matchMaterials(query, inventory, { topK }).candidates;
}

export function specFromMaterial(m: MaterialRecord): MaterialSpecQuery {
  return {
    targetMaterialId: m.id,
    categoryName: m.categoryName,
    composition: m.composition,
    color: m.color,
    colorFamily: m.colorFamily,
    gsm: m.gsm,
    widthInches: m.widthInches,
    construction: m.construction,
    minQualityGrade: 'B',
    shrinkagePct: m.shrinkagePct ?? null,
    colorFastnessRating: m.colorFastnessRating ?? null,
  };
}
