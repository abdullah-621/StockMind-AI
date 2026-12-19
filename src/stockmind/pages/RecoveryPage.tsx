import React, { useEffect, useState } from 'react';
import { Check, CheckCircle2, Plus, Recycle, X } from 'lucide-react';
import { apiFetch, formatCurrency, formatNumber } from '../lib/api';
import type { MaterialRecord, RecoveryOptionEvaluation, RecoveryPlanResult } from '../engine/types';
import { useAuth } from '../context/AuthContext';

interface RecommendationRow {
  id: number;
  material_id: number;
  sku: string;
  material_name: string;
  uom: string;
  warehouse_code: string;
  strategy: string;
  recoverable_qty: number;
  gross_estimated_value: number;
  estimated_costs: number;
  net_estimated_value: number;
  value_type: string;
  assumptions: string[];
  target_reference: string | null;
  approval_status: string;
  approved_by_name: string | null;
  notes: string;
  assumptionSettings: Record<string, number | string>;
}

interface ActionRow {
  id: number;
  recommendation_id: number;
  sku: string;
  material_name: string;
  strategy: string;
  action_type: string;
  actual_recovered_qty: number;
  realized_net_value: number;
  executed_by_name: string | null;
  outcome_notes: string;
  executed_at: string;
}

export function RecoveryPage() {
  const { user } = useAuth();
  const [materials, setMaterials] = useState<MaterialRecord[]>([]);
  const [selectedMatId, setSelectedMatId] = useState<number>(10);
  const [evaluation, setEvaluation] = useState<RecoveryPlanResult | null>(null);
  const [recommendations, setRecommendations] = useState<RecommendationRow[]>([]);
  const [actions, setActions] = useState<ActionRow[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Execute modal state
  const [execTarget, setExecTarget] = useState<RecommendationRow | null>(null);
  const [execQty, setExecQty] = useState('');
  const [execVal, setExecVal] = useState('');
  const [execNotes, setExecNotes] = useState('');
  const [modTarget, setModTarget] = useState<RecommendationRow | null>(null);
  const [modQty, setModQty] = useState('');
  const [loading, setLoading] = useState(true);
  const [evaluating, setEvaluating] = useState(false);
  const [openSettings, setOpenSettings] = useState<number | null>(null);

  const canApprove = ['Admin', 'Inventory Manager'].includes(user?.role || '');
  const canExecute = ['Admin', 'Inventory Manager', 'Warehouse Manager'].includes(user?.role || '');
  const canPropose = ['Admin', 'Inventory Manager', 'Production Planner'].includes(user?.role || '');

  const loadPipeline = async () => {
    try {
      await loadPipelineInner();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load the recovery pipeline.');
    } finally {
      setLoading(false);
    }
  };
  const loadPipelineInner = async () => {
    const [mRes, rRes] = await Promise.all([
      apiFetch<{ materials: MaterialRecord[] }>('/api/materials'),
      apiFetch<{ recommendations: RecommendationRow[]; actions: ActionRow[] }>(
        '/api/recovery/recommendations'
      ),
    ]);
    setMaterials(mRes.materials);
    setRecommendations(rRes.recommendations);
    setActions(rRes.actions);
    if (mRes.materials.length > 0 && !mRes.materials.some((m) => m.id === selectedMatId)) {
      setSelectedMatId(mRes.materials[0]!.id);
    }
  };

  const evaluateMaterial = async (id: number) => {
    // Clear the previous material's options straight away so they never show under a new selection.
    setEvaluation(null);
    setEvaluating(true);
    try {
      const res = await apiFetch<{ evaluation: RecoveryPlanResult }>(`/api/recovery/evaluate/${id}`);
      setEvaluation(res.evaluation);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to evaluate this material.');
    } finally {
      setEvaluating(false);
    }
  };

  useEffect(() => {
    loadPipeline();
  }, []);

  useEffect(() => {
    if (selectedMatId) evaluateMaterial(selectedMatId);
  }, [selectedMatId]);

  const handlePropose = async (opt: RecoveryOptionEvaluation) => {
    if (!evaluation) return;
    setFeedback(null);
    setError(null);
    try {
      const res = await apiFetch<{ recoverableQty: number; reduced: boolean }>('/api/recovery/recommendations', {
        method: 'POST',
        body: JSON.stringify({ materialId: evaluation.materialId, strategy: opt.strategy }),
      });
      setFeedback(
        `Queued "${opt.strategy}" for ${formatNumber(res.recoverableQty)} ${evaluation.sku}` +
          (res.reduced ? ' — reduced because part of the stock was already queued.' : '.') +
          ' That quantity is no longer offered to the other options.'
      );
      await loadPipeline();
      await evaluateMaterial(evaluation.materialId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Proposal failed.');
    }
  };

  const handleDecision = async (id: number, decision: 'Approved' | 'Rejected') => {
    setFeedback(null);
    setError(null);
    try {
      await apiFetch(`/api/recovery/recommendations/${id}/decision`, {
        method: 'PATCH',
        body: JSON.stringify({ decision }),
      });
      setFeedback(`Updated recommendation #${id} to ${decision}.`);
      await loadPipeline();
      if (selectedMatId) await evaluateMaterial(selectedMatId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Decision failed.');
    }
  };

  const handleModify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modTarget) return;
    setFeedback(null);
    setError(null);
    try {
      await apiFetch(`/api/recovery/recommendations/${modTarget.id}/decision`, {
        method: 'PATCH',
        body: JSON.stringify({ decision: 'Modified', modifiedQty: Number(modQty) }),
      });
      setFeedback(`Recommendation #${modTarget.id} approved with a modified quantity of ${modQty} ${modTarget.uom}.`);
      setModTarget(null);
      await loadPipeline();
      if (selectedMatId) await evaluateMaterial(selectedMatId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Modification failed.');
    }
  };

  const handleExecute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!execTarget) return;
    setFeedback(null);
    setError(null);
    try {
      await apiFetch(`/api/recovery/recommendations/${execTarget.id}/execute`, {
        method: 'POST',
        body: JSON.stringify({
          actualRecoveredQty: Number(execQty),
          realizedNetValue: Number(execVal),
          outcomeNotes: execNotes,
        }),
      });
      setFeedback(`Executed recovery for ${execTarget.sku}: ${execQty} ${execTarget.uom} removed from stock and the realized value recorded once.`);
      setExecTarget(null);
      await loadPipeline();
      if (selectedMatId) await evaluateMaterial(selectedMatId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Execution logging failed.');
    }
  };

  const openRecs = recommendations.filter((r) => ['Pending Review', 'Approved', 'Modified'].includes(r.approval_status));

  return (
    <div className="space-y-6">
      {feedback && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}
      {error && (
        <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Strategy Evaluator */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <h2 className="font-display text-base font-semibold">
              4-Strategy Dead Stock Recovery Evaluator
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Net Recovery Value = Expected Revenue or Avoided Procurement Cost − itemised costs.
              The four options are alternatives for the same true excess quantity; rates come from
              the recovery assumptions in Settings.
            </p>
          </div>
          <select
            aria-label="Select material to evaluate recovery"
            value={selectedMatId}
            onChange={(e) => setSelectedMatId(Number(e.target.value))}
            className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 w-full sm:w-auto max-w-full sm:max-w-sm min-w-0"
          >
            {materials.map((m) => (
              <option key={m.id} value={m.id}>
                {m.sku} — {m.name} ({formatNumber(Math.max(0, m.availableQty - m.reservedQty))} {m.uom} free)
              </option>
            ))}
          </select>
        </div>

        {evaluating && <p className="text-xs text-slate-500">Evaluating recovery options…</p>}
        {evaluation && (
          <div className="space-y-4">
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <span className="font-semibold">{evaluation.materialName}</span> · True excess:{' '}
                  <span className="font-mono font-semibold">{formatNumber(evaluation.excess.excessQty)}</span> · Book value of
                  excess: <span className="font-mono">{formatCurrency(evaluation.bookValue)}</span>
                </div>
                <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                  {evaluation.estimatedNetRecoveryValue > 0
                    ? `Best option: ${evaluation.bestStrategy} (${formatCurrency(evaluation.estimatedNetRecoveryValue)} est. net)`
                    : 'No feasible option'}
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 font-mono tabular-nums">
                <div><div className="text-slate-500 font-sans">Free stock</div>{formatNumber(evaluation.excess.freeQty)}</div>
                <div><div className="text-slate-500 font-sans">Kept for demand</div>{formatNumber(evaluation.excess.keepForDemandQty)}</div>
                <div><div className="text-slate-500 font-sans">Open BOM need</div>{formatNumber(evaluation.excess.bomNeedQty)}</div>
                <div><div className="text-slate-500 font-sans">Already queued</div>{formatNumber(evaluation.excess.queuedQty)}</div>
                <div><div className="text-slate-500 font-sans">True excess</div>{formatNumber(evaluation.excess.excessQty)}</div>
              </div>
              <p className="text-slate-500">{evaluation.excess.explanation}</p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {evaluation.options.map((opt) => (
                <div
                  key={opt.strategy}
                  className={`p-4 rounded-xl border space-y-3 ${
                    opt.feasible
                      ? 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950/40'
                      : 'border-slate-200/60 dark:border-slate-800/60 opacity-65'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold">{opt.strategy}</div>
                      <div className="text-[11px] text-slate-500">
                        {opt.valueType} {opt.targetReference ? `· Ref: ${opt.targetReference}` : ''}
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <div className="text-base font-bold text-slate-900 dark:text-slate-100">
                        {formatCurrency(opt.netRecoveryValue)}
                      </div>
                      <div className="text-[11px] text-slate-500">Est. Net</div>
                    </div>
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-300">{opt.feasibilityReason}</p>

                  <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums pt-1 border-t border-slate-200 dark:border-slate-800">
                    <div>
                      <div className="text-slate-500">Qty</div>
                      <div>{formatNumber(opt.recoverableQty)}</div>
                    </div>
                    <div>
                      <div className="text-slate-500">Gross</div>
                      <div>{formatCurrency(opt.grossEstimatedValue)}</div>
                    </div>
                    <div>
                      <div className="text-slate-500">Est. Cost</div>
                      <div>{formatCurrency(opt.estimatedCosts)}</div>
                    </div>
                  </div>

                  {opt.costItems.length > 0 && (
                    <ul className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300 space-y-0.5">
                      {opt.costItems.map((c) => (
                        <li key={c.label} className="flex justify-between gap-3">
                          <span className="font-sans">Cost: {c.label}</span>
                          <span>{formatCurrency(c.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <ul className="text-[11px] text-slate-500 dark:text-slate-400 space-y-0.5">
                    {opt.assumptions.map((a) => (
                      <li key={a}>· {a}</li>
                    ))}
                  </ul>

                  {opt.feasible && canPropose && (
                    <button
                      type="button"
                      onClick={() => handlePropose(opt)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Queue for Approval</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Recovery Approval Pipeline */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="font-display text-base font-semibold">
            Recovery Recommendation Approval Queue
          </h2>
          <p className="text-xs text-slate-500">
            Estimated values need Inventory Manager or Admin approval before execution. Estimated and realized values are
            always shown separately.
          </p>
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500">Estimated — open pipeline</div>
              <div className="font-mono tabular-nums text-base font-semibold text-blue-600 dark:text-blue-400">
                {formatCurrency(openRecs.reduce((s, r) => s + Number(r.net_estimated_value), 0))}
              </div>
              <div className="text-slate-500">{openRecs.length} recommendation(s), each on its own quantity</div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500">Realized — executed</div>
              <div className="font-mono tabular-nums text-base font-semibold text-emerald-600 dark:text-emerald-400">
                {formatCurrency(actions.reduce((s, a) => s + Number(a.realized_net_value), 0))}
              </div>
              <div className="text-slate-500">{actions.length} executed action(s)</div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500">Estimate of executed items (for comparison)</div>
              <div className="font-mono tabular-nums text-base font-semibold">
                {formatCurrency(recommendations.filter((r) => r.approval_status === 'Executed').reduce((s, r) => s + Number(r.net_estimated_value), 0))}
              </div>
              <div className="text-slate-500">Not part of the open pipeline</div>
            </div>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs font-medium text-slate-500">
                <th className="py-3 px-4">Material</th>
                <th className="py-3 px-4">Strategy · Ref</th>
                <th className="py-3 px-4 text-right">Qty</th>
                <th className="py-3 px-4 text-right">Est. Net Value</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Governance Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {loading && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">Loading the recovery queue…</td>
                </tr>
              )}
              {!loading && recommendations.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">No recovery has been queued yet.</td>
                </tr>
              )}
              {recommendations.map((rec) => (
                <tr key={rec.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 align-top">
                  <td className="py-3 px-4">
                    <div className="font-medium">{rec.material_name}</div>
                    <div className="font-mono text-xs text-slate-500">
                      {rec.sku} · {rec.warehouse_code}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-xs">
                    <div className="font-semibold">{rec.strategy}</div>
                    <div className="text-slate-500">
                      {rec.value_type} {rec.target_reference ? `· ${rec.target_reference}` : ''}
                    </div>
                    <button type="button" onClick={() => setOpenSettings(openSettings === rec.id ? null : rec.id)} className="text-blue-600 dark:text-blue-400 hover:underline">
                      {openSettings === rec.id ? 'Hide' : 'Show'} assumptions used
                    </button>
                    {openSettings === rec.id && (
                      <ul className="mt-1 text-[11px] text-slate-500 space-y-0.5 max-w-xs whitespace-normal">
                        {rec.assumptions.map((a) => (
                          <li key={a}>· {a}</li>
                        ))}
                        {Object.entries(rec.assumptionSettings ?? {}).map(([k, v]) => (
                          <li key={k} className="font-mono">{k} = {String(v)}</li>
                        ))}
                        {rec.assumptions.length === 0 && Object.keys(rec.assumptionSettings ?? {}).length === 0 && <li>Not recorded for this sample entry.</li>}
                      </ul>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {formatNumber(rec.recoverable_qty)} {rec.uom}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                    {formatCurrency(rec.net_estimated_value)}
                  </td>
                  <td className="py-3 px-4 text-xs font-semibold">
                    <span
                      className={
                        rec.approval_status === 'Executed' || rec.approval_status === 'Approved'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : rec.approval_status === 'Rejected'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }
                    >
                      {rec.approval_status}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                    {rec.approval_status === 'Pending Review' && canApprove && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setModTarget(rec);
                            setModQty(String(rec.recoverable_qty));
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          Modify
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDecision(rec.id, 'Approved')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium"
                        >
                          <Check className="w-3 h-3" />
                          <span>Approve</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDecision(rec.id, 'Rejected')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <X className="w-3 h-3" />
                          <span>Reject</span>
                        </button>
                      </>
                    )}
                    {(rec.approval_status === 'Approved' || rec.approval_status === 'Modified') && canExecute && (
                      <button
                        type="button"
                        onClick={() => {
                          setExecTarget(rec);
                          setExecQty(String(rec.recoverable_qty));
                          setExecVal(String(rec.net_estimated_value));
                          setExecNotes('');
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium"
                      >
                        <Recycle className="w-3 h-3" />
                        <span>Execute</span>
                      </button>
                    )}
                    {rec.approval_status === 'Executed' && (
                      <span className="text-xs text-slate-400">Realized</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Realized Outcomes Ledger */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
        <h3 className="font-display text-sm font-semibold">
          Realized Recovery Ledger (recorded at execution)
        </h3>
        {actions.length === 0 && <p className="text-xs text-slate-500">Nothing has been executed yet.</p>}
        <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
          {actions.map((act) => (
            <div key={act.id} className="py-2.5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <span className="font-mono font-semibold">{act.sku}</span> · {act.action_type} (
                {formatNumber(act.actual_recovered_qty)} units)
                <div className="text-slate-500">{act.outcome_notes}</div>
              </div>
              <div className="text-right font-mono tabular-nums">
                <div className="font-semibold text-emerald-600 dark:text-emerald-400">
                  +{formatCurrency(act.realized_net_value)} realized
                </div>
                <div className="text-[11px] text-slate-400">{new Date(act.executed_at).toLocaleString()}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Record Realized Outcome Modal */}
      {execTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h2 className="font-display text-base font-semibold">
                Execute Recovery ({execTarget.sku})
              </h2>
              <button
                type="button"
                onClick={() => setExecTarget(null)}
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Estimated net value: {formatCurrency(execTarget.net_estimated_value)} on {formatNumber(execTarget.recoverable_qty)} {execTarget.uom}.
              Executing removes the actual quantity from stock and records the realized value once.
            </p>
            <form onSubmit={handleExecute} className="space-y-3.5 text-sm">
              <div>
                <label className="block text-xs font-medium mb-1">
                  Actual Recovered Quantity ({execTarget.uom})
                </label>
                <input
                  type="number"
                  required
                  min="0.01"
                  step="any"
                  value={execQty}
                  onChange={(e) => setExecQty(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Realized Net Value ($)</label>
                <input
                  type="number"
                  required
                  step="0.01"
                  value={execVal}
                  onChange={(e) => setExecVal(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Execution Notes</label>
                <input
                  required
                  value={execNotes}
                  onChange={(e) => setExecNotes(e.target.value)}
                  placeholder="e.g. Issued to cutting floor batch #44 or buyer invoice settled"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setExecTarget(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium"
                >
                  Execute and record
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {modTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50">
          <form onSubmit={handleModify} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-6 space-y-4 text-sm">
            <h2 className="font-display text-base font-semibold">Modify and approve ({modTarget.sku})</h2>
            <p className="text-xs text-slate-500">Estimated values are scaled in proportion to the new quantity.</p>
            <div>
              <label htmlFor="mod-qty" className="block text-xs font-medium mb-1">Approved quantity ({modTarget.uom})</label>
              <input id="mod-qty" type="number" required min="0.01" step="any" value={modQty} onChange={(e) => setModQty(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setModTarget(null)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium">Cancel</button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium">Approve modified quantity</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
