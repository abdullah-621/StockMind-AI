import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';

interface RunRow {
  id: number;
  engine_name: string;
  engine_version: string;
  material_count: number;
  created_at: string;
  created_by_name: string | null;
  params: Record<string, unknown>;
  metrics: Record<string, unknown>;
}

/** History of saved engine runs (risk assessments or forecasts). */
export function SavedRuns({ kind, refreshKey }: { kind: 'risk' | 'forecast'; refreshKey: number }) {
  const [runs, setRuns] = useState<RunRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    apiFetch<{ runs: RunRow[] }>(`/api/engine-runs?kind=${kind}`)
      .then((res) => setRuns(res.runs))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load saved runs.'));
  }, [kind, refreshKey]);

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
      <h3 className="font-display text-sm font-semibold">Saved {kind === 'risk' ? 'assessment' : 'forecast'} runs</h3>
      {error ? (
        <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>
      ) : runs === null ? (
        <p className="text-xs text-slate-500">Loading saved runs…</p>
      ) : runs.length === 0 ? (
        <p className="text-xs text-slate-500">No run has been saved yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 pr-3">Run</th>
                <th className="py-2 pr-3">Saved</th>
                <th className="py-2 pr-3">Engine · version</th>
                <th className="py-2 pr-3">Details</th>
                <th className="py-2">By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {runs.map((r) => {
                const detail =
                  kind === 'risk'
                    ? Object.entries((r.metrics['byCategory'] as Record<string, number> | undefined) ?? {})
                        .map(([k, v]) => `${k}: ${v}`)
                        .join(' · ')
                    : `${String(r.params['sku'] ?? '')} · ${String(r.params['model'] ?? '')} · ${String(r.params['horizonMonths'] ?? '')} mo · validated ${String(
                        (r.params['validation'] as { firstPeriod?: string } | undefined)?.firstPeriod ?? '—',
                      )} to ${String((r.params['validation'] as { lastPeriod?: string } | undefined)?.lastPeriod ?? '—')}`;
                return (
                  <tr key={r.id}>
                    <td className="py-2 pr-3 font-mono">#{r.id}</td>
                    <td className="py-2 pr-3 font-mono whitespace-nowrap">{new Date(r.created_at).toLocaleString()}</td>
                    <td className="py-2 pr-3">
                      {r.engine_name} · <span className="font-mono">{r.engine_version}</span>
                    </td>
                    <td className="py-2 pr-3 text-slate-600 dark:text-slate-300">{detail}</td>
                    <td className="py-2">{r.created_by_name ?? '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
