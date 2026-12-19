import React, { useEffect, useState } from 'react';
import { AlertTriangle, Check, GitCompare, X } from 'lucide-react';
import { apiFetch, formatCurrency, formatNumber } from '../lib/api';
import type { CompatibilityCandidate, RejectedCandidate } from '../engine/types';
import { useAuth } from '../context/AuthContext';

interface BomItem {
  id: number;
  material_id: number;
  sku: string;
  material_name: string;
  category_name: string;
  composition: string;
  color: string;
  color_family: string;
  gsm: number;
  width_inches: number;
  construction: string;
  required_qty: number;
  allocated_qty: number;
  uom: string;
}

interface ProductionOrder {
  id: number;
  order_code: string;
  style_name: string;
  buyer_name: string;
  status: string;
  due_date: string;
  bomItems: BomItem[];
}

interface ApprovalRow {
  id: number;
  source_sku: string;
  candidate_sku: string;
  similarity_score: number;
  qc_status: 'Pending QC' | 'Approved' | 'Rejected';
  reviewer_name: string | null;
  submitted_by_name: string | null;
  production_order_code: string | null;
  required_qty: number | null;
  decision_reason: string;
  decided_at: string | null;
  notes: string;
  created_at: string;
}

interface Restriction {
  id: number;
  buyerName: string;
  ruleType: string;
  ruleValue: string;
  notes: string;
}

interface SearchResult {
  candidates: CompatibilityCandidate[];
  rejected: RejectedCandidate[];
  appliedConstraints: string[];
}

const RULE_LABELS: Record<string, string> = {
  excluded_material: 'Material not accepted',
  approved_buyers_only: 'Approved buyers only',
  shade_approval_required: 'Shade approval required',
  min_quality_grade: 'Minimum quality grade',
  max_gsm_tolerance_pct: 'Maximum GSM tolerance %',
  excluded_fiber: 'Excluded fibre',
  exact_colour_required: 'Exact colour required',
};

const input = 'w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950';

const EMPTY_QUERY = {
  targetMaterialId: undefined as number | undefined,
  targetSku: '',
  productionOrderCode: '',
  buyerName: '',
  categoryName: 'Knitted Fabrics',
  composition: '100% Combed Cotton',
  color: 'Navy Blue',
  colorFamily: 'Blue',
  gsm: 180,
  widthInches: 72,
  construction: 'Single Jersey',
  minQualityGrade: 'B' as 'A' | 'B' | 'C',
  strictComposition: false,
  requiredQty: 0,
  gsmTolerancePct: 10,
  shrinkagePct: '' as number | '',
  colorFastnessRating: '' as number | '',
};

export function MatchingPage() {
  const { user } = useAuth();
  const [orders, setOrders] = useState<ProductionOrder[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRow[]>([]);
  const [restrictions, setRestrictions] = useState<Restriction[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [searching, setSearching] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showRejected, setShowRejected] = useState(false);
  const [decision, setDecision] = useState<{ row: ApprovalRow; kind: 'Approved' | 'Rejected' } | null>(null);
  const [reason, setReason] = useState('');
  const [query, setQuery] = useState(EMPTY_QUERY);
  const [newRule, setNewRule] = useState({ buyerName: '', ruleType: 'min_quality_grade', ruleValue: '' });

  const canSubmitQc = ['Admin', 'Production Planner', 'Inventory Manager'].includes(user?.role || '');

  const loadMeta = async () => {
    try {
      const [pRes, aRes, rRes, cRes] = await Promise.all([
        apiFetch<{ productionOrders: ProductionOrder[] }>('/api/production-orders'),
        apiFetch<{ approvals: ApprovalRow[] }>('/api/material-matching/approvals'),
        apiFetch<{ restrictions: Restriction[] }>('/api/buyer-restrictions'),
        apiFetch<{ categories: Array<{ name: string }> }>('/api/categories'),
      ]);
      setOrders(pRes.productionOrders.filter((o) => o.status === 'Planned' || o.status === 'In Progress'));
      setApprovals(aRes.approvals);
      setRestrictions(rRes.restrictions);
      setCategories(cRes.categories.map((c) => c.name));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load matching data.');
    }
  };

  const runSearch = async (spec = query) => {
    setSearching(true);
    setError(null);
    setFeedback(null);
    // A new search always replaces the previous candidates, so no stale result stays on screen.
    setResult(null);
    try {
      setResult(await apiFetch<SearchResult>('/api/material-matching/search', { method: 'POST', body: JSON.stringify(spec) }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Matching failed.');
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    void loadMeta();
  }, []);

  const loadBomSpec = (ord: ProductionOrder, bom: BomItem) => {
    const next = {
      ...EMPTY_QUERY,
      targetMaterialId: bom.material_id,
      targetSku: bom.sku,
      productionOrderCode: ord.order_code,
      buyerName: ord.buyer_name,
      categoryName: bom.category_name,
      composition: bom.composition,
      color: bom.color,
      colorFamily: bom.color_family,
      gsm: bom.gsm,
      widthInches: bom.width_inches,
      construction: bom.construction,
      requiredQty: Math.max(0, bom.required_qty - bom.allocated_qty),
    };
    setQuery(next);
    void runSearch(next);
  };

  const submitQcRequest = async (cand: CompatibilityCandidate) => {
    setFeedback(null);
    setError(null);
    if (!query.targetMaterialId) {
      setError('Load a production order BOM item first: a QC request must name the material being substituted.');
      return;
    }
    try {
      await apiFetch('/api/material-matching/approvals', {
        method: 'POST',
        body: JSON.stringify({
          sourceMaterialId: query.targetMaterialId,
          candidateMaterialId: cand.materialId,
          similarityScore: cand.similarityScore,
          requiredQty: query.requiredQty || undefined,
          productionOrderCode: query.productionOrderCode || undefined,
          notes: `${cand.similarityScore}% match — ${cand.potentialUseCase}`,
        }),
      });
      setFeedback(`Submitted ${cand.sku} as a substitute for ${query.targetSku}. It is waiting for QC.`);
      await loadMeta();
      await runSearch(query);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit for QC.');
    }
  };

  const decide = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decision) return;
    setError(null);
    try {
      await apiFetch(`/api/material-matching/approvals/${decision.row.id}/decision`, {
        method: 'PATCH',
        body: JSON.stringify({ decision: decision.kind, reason }),
      });
      setFeedback(`QC ${decision.kind.toLowerCase()} ${decision.row.source_sku} → ${decision.row.candidate_sku}.`);
      setDecision(null);
      setReason('');
      await loadMeta();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record the QC decision.');
    }
  };

  const addRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/buyer-restrictions', { method: 'POST', body: JSON.stringify(newRule) });
      setNewRule({ buyerName: '', ruleType: 'min_quality_grade', ruleValue: '' });
      await loadMeta();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add the restriction.');
    }
  };
  const removeRule = async (id: number) => {
    try {
      await apiFetch(`/api/buyer-restrictions/${id}`, { method: 'DELETE' });
      await loadMeta();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove the restriction.');
    }
  };

  const pending = approvals.filter((a) => a.qc_status === 'Pending QC');
  const history = approvals.filter((a) => a.qc_status !== 'Pending QC');
  const buyers = [...new Set([...orders.map((o) => o.buyer_name), ...restrictions.map((r) => r.buyerName)])].sort();
  const candidates = result?.candidates ?? [];

  return (
    <div className="space-y-6">
      <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
        <div>
          <span className="font-semibold">Similarity does not guarantee technical compatibility.</span> Production/QC
          approval is required. Hard constraints remove unsuitable materials first; a match percentage only ranks what is
          left. Only pairs with an Approved QC decision are usable substitutes.
        </div>
      </div>

      {feedback && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200">
          {feedback}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 space-y-5">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <h2 className="font-display text-base font-semibold">Start from an open production BOM item</h2>
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {orders.length === 0 && <p className="text-xs text-slate-500">No open production orders.</p>}
              {orders.map((ord) =>
                ord.bomItems.map((bom) => (
                  <button
                    key={bom.id}
                    type="button"
                    onClick={() => loadBomSpec(ord, bom)}
                    className={`w-full text-left p-3 rounded-lg border transition-colors ${
                      query.targetMaterialId === bom.material_id && query.productionOrderCode === ord.order_code
                        ? 'border-blue-500 bg-blue-50/60 dark:bg-blue-950/30'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="flex justify-between gap-2 text-xs font-semibold">
                      <span>
                        {ord.order_code} · {ord.buyer_name}
                      </span>
                      <span className="font-mono text-blue-600 dark:text-blue-400 whitespace-nowrap">
                        Need {formatNumber(Math.max(0, bom.required_qty - bom.allocated_qty))} {bom.uom}
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-300 truncate mt-0.5">
                      <span className="font-mono">{bom.sku}</span> — {bom.material_name}
                    </div>
                  </button>
                )),
              )}
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runSearch(query);
            }}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-sm"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold">Or enter a specification</h2>
              {query.targetMaterialId && (
                <button type="button" onClick={() => { setQuery(EMPTY_QUERY); setResult(null); }} className="text-xs text-blue-600 dark:text-blue-400 hover:underline">
                  Clear BOM link
                </button>
              )}
            </div>
            {query.targetMaterialId && (
              <p className="text-xs text-slate-500">
                Substituting <span className="font-mono">{query.targetSku}</span> for {query.productionOrderCode}. It is excluded from its own results.
              </p>
            )}
            <div>
              <label className="block text-xs font-medium mb-1">Category</label>
              <select value={query.categoryName} onChange={(e) => setQuery({ ...query, categoryName: e.target.value })} className={input}>
                {[...new Set([query.categoryName, ...categories])].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Composition (with percentages)</label>
              <input value={query.composition} onChange={(e) => setQuery({ ...query, composition: e.target.value })} className={input} />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Construction</label>
              <input value={query.construction} onChange={(e) => setQuery({ ...query, construction: e.target.value })} className={input} />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-medium mb-1">Colour</label>
                <input value={query.color} onChange={(e) => setQuery({ ...query, color: e.target.value })} className={input} />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Colour family</label>
                <input value={query.colorFamily} onChange={(e) => setQuery({ ...query, colorFamily: e.target.value })} className={input} />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Target GSM</label>
                <input type="number" min="0" value={query.gsm} onChange={(e) => setQuery({ ...query, gsm: Number(e.target.value) })} className={input} />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">GSM tolerance ±%</label>
                <input type="number" min="0" max="50" value={query.gsmTolerancePct} onChange={(e) => setQuery({ ...query, gsmTolerancePct: Number(e.target.value) })} className={input} />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Minimum width (in)</label>
                <input type="number" min="0" value={query.widthInches} onChange={(e) => setQuery({ ...query, widthInches: Number(e.target.value) })} className={input} />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Required quantity</label>
                <input type="number" min="0" value={query.requiredQty} onChange={(e) => setQuery({ ...query, requiredQty: Number(e.target.value) })} className={input} />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Minimum grade</label>
                <select value={query.minQualityGrade} onChange={(e) => setQuery({ ...query, minQualityGrade: e.target.value as 'A' | 'B' | 'C' })} className={input}>
                  <option value="A">A</option>
                  <option value="B">B</option>
                  <option value="C">C</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Buyer</label>
                <select value={query.buyerName} onChange={(e) => setQuery({ ...query, buyerName: e.target.value })} className={input}>
                  <option value="">No buyer rules</option>
                  {buyers.map((b) => (
                    <option key={b} value={b}>
                      {b}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Shrinkage % (optional)</label>
                <input type="number" min="0" step="0.1" value={query.shrinkagePct} onChange={(e) => setQuery({ ...query, shrinkagePct: e.target.value === '' ? '' : Number(e.target.value) })} className={input} />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Colour fastness 1–5 (optional)</label>
                <input type="number" min="1" max="5" step="0.5" value={query.colorFastnessRating} onChange={(e) => setQuery({ ...query, colorFastnessRating: e.target.value === '' ? '' : Number(e.target.value) })} className={input} />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs pt-1">
              <input type="checkbox" checked={query.strictComposition} onChange={(e) => setQuery({ ...query, strictComposition: e.target.checked })} />
              <span>Require the same fibre blend</span>
            </label>
            <button
              type="submit"
              disabled={searching}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white text-xs font-medium disabled:opacity-50"
            >
              <GitCompare className="w-4 h-4" />
              <span>{searching ? 'Matching inventory…' : 'Find compatible materials'}</span>
            </button>
          </form>
        </div>

        <div className="lg:col-span-8 space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 space-y-2">
              <h2 className="font-display text-base font-semibold">Candidates that pass every hard constraint ({candidates.length})</h2>
              {result && (
                <>
                  <p className="text-xs text-slate-500">Hard constraints applied: {result.appliedConstraints.join(' · ')}</p>
                  {result.rejected.length > 0 && (
                    <button type="button" onClick={() => setShowRejected((v) => !v)} className="text-xs text-blue-600 dark:text-blue-400 hover:underline">
                      {showRejected ? 'Hide' : 'Show'} {result.rejected.length} excluded materials and why
                    </button>
                  )}
                  {showRejected && (
                    <ul className="text-xs text-slate-600 dark:text-slate-300 max-h-40 overflow-y-auto space-y-0.5">
                      {result.rejected.map((r) => (
                        <li key={r.materialId}>
                          <span className="font-mono">{r.sku}</span> — {r.reason}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </div>

            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {searching ? (
                <div className="p-8 text-center text-sm text-slate-500">Matching inventory…</div>
              ) : !result ? (
                <div className="p-8 text-center text-sm text-slate-500">Pick a BOM item or enter a specification to find substitutes.</div>
              ) : candidates.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">No material passes the hard constraints for this specification.</div>
              ) : (
                candidates.map((c) => (
                  <div key={c.materialId} className="p-5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{c.materialName}</div>
                        <div className="text-xs text-slate-500 font-mono mt-0.5">
                          {c.sku} · {c.warehouseCode} ({c.warehouseName}) · Free: {formatNumber(c.availableQty)} {c.uom} · {formatCurrency(c.unitPrice)}/{c.uom}
                        </div>
                        <div className="flex flex-wrap gap-1.5 mt-1.5">
                          {c.stockRiskNote && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 text-[11px] font-medium">
                              {c.stockRiskCategory}
                            </span>
                          )}
                          {c.qcStatus && (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                                c.qcStatus === 'Approved'
                                  ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200'
                                  : c.qcStatus === 'Rejected'
                                    ? 'bg-rose-100 dark:bg-rose-950/50 text-rose-800 dark:text-rose-200'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              QC: {c.qcStatus}
                              {c.qcStatus === 'Approved' ? ' — usable substitute' : ''}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-mono tabular-nums text-lg font-bold text-blue-600 dark:text-blue-400">{c.similarityScore}% match</div>
                        <div className="text-[11px] font-mono text-slate-500">Blend overlap {c.compositionMatchPct}%</div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                        <div className="font-semibold text-emerald-700 dark:text-emerald-400 mb-1">Matching attributes</div>
                        <ul className="space-y-0.5 text-slate-600 dark:text-slate-300">
                          {c.matchingAttributes.length > 0 ? c.matchingAttributes.map((a) => <li key={a}>· {a}</li>) : <li>· None exact</li>}
                        </ul>
                      </div>
                      <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                        <div className="font-semibold text-amber-700 dark:text-amber-400 mb-1">Differences</div>
                        <ul className="space-y-0.5 text-slate-600 dark:text-slate-300">
                          {c.attributeDifferences.length > 0 ? c.attributeDifferences.map((d) => <li key={d}>· {d}</li>) : <li>· None recorded</li>}
                        </ul>
                      </div>
                    </div>

                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      {c.explanation} {c.potentialUseCase} {c.stockRiskNote ?? ''}
                    </p>
                    {canSubmitQc && c.qcStatus !== 'Pending QC' && c.qcStatus !== 'Approved' && (
                      <button
                        type="button"
                        onClick={() => submitQcRequest(c)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Submit for QC</span>
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h3 className="font-display text-sm font-semibold">QC queue ({pending.length} waiting)</h3>
            {pending.length === 0 ? (
              <p className="text-xs text-slate-500">Nothing is waiting for QC.</p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {pending.map((a) => (
                  <div key={a.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <span className="font-mono font-medium">{a.source_sku}</span> → <span className="font-mono font-medium">{a.candidate_sku}</span> ({a.similarity_score}%)
                      {a.production_order_code ? ` · ${a.production_order_code}` : ''}
                      {a.required_qty ? ` · ${formatNumber(a.required_qty)} needed` : ''}
                      <div className="text-slate-500">
                        {a.notes} · submitted by {a.submitted_by_name ?? '—'} on {new Date(a.created_at).toLocaleDateString()}
                      </div>
                    </div>
                    {canSubmitQc && (
                      <div className="flex gap-2">
                        <button type="button" onClick={() => { setDecision({ row: a, kind: 'Approved' }); setReason(''); }} className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-medium">
                          Approve
                        </button>
                        <button type="button" onClick={() => { setDecision({ row: a, kind: 'Rejected' }); setReason(''); }} className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 font-medium">
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h3 className="font-display text-sm font-semibold">QC history</h3>
            {history.length === 0 ? (
              <p className="text-xs text-slate-500">No QC decision has been recorded yet.</p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {history.map((a) => (
                  <div key={a.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <span className="font-mono font-medium">{a.source_sku}</span> → <span className="font-mono font-medium">{a.candidate_sku}</span> ({a.similarity_score}%)
                      <div className="text-slate-500">
                        {a.decision_reason || a.notes} · {a.reviewer_name ?? '—'}
                        {a.decided_at ? ` on ${new Date(a.decided_at).toLocaleDateString()}` : ''}
                      </div>
                    </div>
                    <span className={`font-semibold ${a.qc_status === 'Approved' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      {a.qc_status}
                      {a.qc_status === 'Approved' ? ' — usable' : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h3 className="font-display text-sm font-semibold">Buyer restrictions</h3>
            <p className="text-xs text-slate-500">Applied as hard constraints whenever a search names the buyer.</p>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
              {restrictions.map((r) => (
                <div key={r.id} className="py-2 flex items-center justify-between gap-3">
                  <div>
                    <span className="font-medium">{r.buyerName}</span> · {RULE_LABELS[r.ruleType] ?? r.ruleType}: <span className="font-mono">{r.ruleValue}</span>
                    {r.notes ? <span className="text-slate-500"> — {r.notes}</span> : null}
                  </div>
                  {canSubmitQc && (
                    <button type="button" onClick={() => removeRule(r.id)} aria-label={`Remove restriction for ${r.buyerName}`} className="p-1 text-slate-500 hover:text-rose-600">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
            {canSubmitQc && (
              <form onSubmit={addRule} className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
                <input required placeholder="Buyer name" value={newRule.buyerName} onChange={(e) => setNewRule({ ...newRule, buyerName: e.target.value })} className={input} />
                <select value={newRule.ruleType} onChange={(e) => setNewRule({ ...newRule, ruleType: e.target.value })} className={input}>
                  {Object.entries(RULE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
                <input required placeholder="Value (e.g. A, 5, viscose, true)" value={newRule.ruleValue} onChange={(e) => setNewRule({ ...newRule, ruleValue: e.target.value })} className={input} />
                <button type="submit" className="px-3 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white font-medium">
                  Add restriction
                </button>
              </form>
            )}
          </div>
        </div>
      </div>

      {decision && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50">
          <form onSubmit={decide} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-6 space-y-4 text-sm">
            <h2 className="font-display text-base font-semibold">
              {decision.kind === 'Approved' ? 'Approve' : 'Reject'} {decision.row.source_sku} → {decision.row.candidate_sku}
            </h2>
            <div>
              <label htmlFor="qc-reason" className="block text-xs font-medium mb-1">
                Reason (required)
              </label>
              <textarea id="qc-reason" required rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className={input} placeholder="e.g. Lab dip and shrinkage test passed" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDecision(null)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium">
                Confirm {decision.kind === 'Approved' ? 'approval' : 'rejection'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
