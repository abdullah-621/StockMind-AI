import React, { useEffect, useState } from 'react';
import { Download, FileSpreadsheet, Shield, UserPlus } from 'lucide-react';
import { apiFetch, exportRowsToCsv, exportRowsToExcel, exportSheetsToExcel } from '../lib/api';
import {
  buildInventoryRiskReport,
  buildMovementsReport,
  buildRecoveryLedgerReport,
  buildRecoveryPipelineReport,
  buildReorderReport,
} from '../lib/reports';
import { useAuth } from '../context/AuthContext';
import type { MaterialRecord, ReorderRecommendationResult, RiskAssessmentResult, UserRole } from '../engine/types';

export function ReportsPage() {
  const [downloading, setDownloading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dataset, setDataset] = useState<DatasetSummary | null>(null);

  useEffect(() => {
    apiFetch<{ dataset: DatasetSummary }>('/api/settings/dataset')
      .then((res) => setDataset(res.dataset))
      .catch(() => setDataset(null));
  }, []);

  const run = async (key: string, job: () => Promise<void>) => {
    setDownloading(key);
    setError(null);
    try {
      await job();
    } catch (err) {
      // A failed request is reported instead of producing an empty or partial file.
      setError(err instanceof Error ? `Export failed: ${err.message}` : 'Export failed.');
    } finally {
      setDownloading(null);
    }
  };

  const exportInventory = (fmt: 'xlsx' | 'csv') =>
    run('inventory', async () => {
      const res = await apiFetch<{ materials: Array<MaterialRecord & { risk: RiskAssessmentResult | null }> }>('/api/materials');
      const rows = buildInventoryRiskReport(res.materials);
      if (fmt === 'xlsx') exportRowsToExcel(rows, 'stockmind-inventory-risk.xlsx', 'Inventory & Risk');
      else exportRowsToCsv(rows, 'stockmind-inventory-risk.csv');
    });

  const exportReorder = (fmt: 'xlsx' | 'csv') =>
    run('reorder', async () => {
      const res = await apiFetch<{ reorders: ReorderRecommendationResult[] }>('/api/inventory-risk/reorders');
      const rows = buildReorderReport(res.reorders);
      if (fmt === 'xlsx') exportRowsToExcel(rows, 'stockmind-reorder-schedule.xlsx', 'Reorder Schedule');
      else exportRowsToCsv(rows, 'stockmind-reorder-schedule.csv');
    });

  const exportRecovery = (fmt: 'xlsx' | 'csv') =>
    run('recovery', async () => {
      const res = await apiFetch<{
        recommendations: Parameters<typeof buildRecoveryPipelineReport>[0];
        actions: Parameters<typeof buildRecoveryLedgerReport>[0];
      }>('/api/recovery/recommendations');
      const pipeline = buildRecoveryPipelineReport(res.recommendations);
      const ledger = buildRecoveryLedgerReport(res.actions);
      if (fmt === 'xlsx') {
        exportSheetsToExcel(
          [
            { name: 'Pipeline (estimates)', rows: pipeline },
            { name: 'Ledger (realized)', rows: ledger },
          ],
          'stockmind-recovery.xlsx',
        );
      } else {
        exportRowsToCsv(pipeline, 'stockmind-recovery-pipeline.csv');
        exportRowsToCsv(ledger, 'stockmind-recovery-ledger.csv');
      }
    });

  const exportMovements = (fmt: 'xlsx' | 'csv') =>
    run('movements', async () => {
      const res = await apiFetch<{ movements: Parameters<typeof buildMovementsReport>[0] }>('/api/stock-movements?all=1');
      const rows = buildMovementsReport(res.movements);
      if (fmt === 'xlsx') exportRowsToExcel(rows, 'stockmind-stock-movements.xlsx', 'Movements');
      else exportRowsToCsv(rows, 'stockmind-stock-movements.csv');
    });

  const cards: Array<{ key: string; title: string; text: string; go: (fmt: 'xlsx' | 'csv') => void }> = [
    { key: 'inventory', title: 'Inventory & Risk', text: 'Every material with book value, risk category, score and explanation. The total row equals the dashboard Total Inventory Value.', go: exportInventory },
    { key: 'reorder', title: 'Reorder Schedule', text: 'Daily demand, lead time, safety stock, reorder point, net effective stock, coverage and suggested order quantity and date.', go: exportReorder },
    { key: 'recovery', title: 'Recovery Pipeline & Ledger', text: 'Estimated pipeline and realized ledger in separate sheets, each with its own total.', go: exportRecovery },
    { key: 'movements', title: 'Stock Movements', text: 'Every stock movement with date, type, quantity, reference and who recorded it.', go: exportMovements },
  ];

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">{error}</div>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {cards.map((c) => (
          <div key={c.key} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4">
            <div className="space-y-1.5">
              <FileSpreadsheet className="w-5 h-5 text-blue-600 dark:text-blue-400" />
              <h2 className="font-display text-base font-semibold">{c.title}</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">{c.text}</p>
            </div>
            <div className="flex gap-2">
              <button type="button" disabled={downloading !== null} onClick={() => c.go('xlsx')}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-medium disabled:opacity-50">
                <Download className="w-3.5 h-3.5" />
                <span>{downloading === c.key ? 'Preparing…' : 'Excel'}</span>
              </button>
              <button type="button" disabled={downloading !== null} onClick={() => c.go('csv')}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium disabled:opacity-50">
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5 text-xs leading-relaxed">
        <div>
          <h2 className="font-display text-base font-semibold">Methodology</h2>
          <p className="text-slate-500 dark:text-slate-400 mt-0.5">How each figure is produced, where the data comes from and what it cannot tell you.</p>
        </div>

        <section className="space-y-1.5">
          <h3 className="font-semibold text-sm">Data provenance</h3>
          {dataset ? (
            <p className="text-slate-600 dark:text-slate-300">
              <span className="font-semibold">{dataset.label}.</span>{' '}
              Materials: {dataset.materials.synthetic} synthetic sample, {dataset.materials.factory} entered or imported by the factory.
              Stock movements: {dataset.stockMovements.synthetic} synthetic, {dataset.stockMovements.factory} recorded in the app.
              Monthly history rows: {dataset.monthlySnapshots.synthetic} synthetic, {dataset.monthlySnapshots.factory} from the factory.
              Calculations use {dataset.referenceDate} as today&apos;s date.
            </p>
          ) : (
            <p className="text-slate-500">Dataset summary unavailable.</p>
          )}
          <p className="text-slate-600 dark:text-slate-300">
            Synthetic records are a generated knitwear and textile sample, flagged as such in every export. They illustrate the
            workflow and say nothing about a real factory. Monthly consumption comes from the monthly history plus every stock-out
            recorded in the app.
          </p>
        </section>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {METHODS.map((m) => (
            <section key={m.title} className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5">
              <h3 className="font-semibold text-sm">{m.title}</h3>
              <p className="text-slate-600 dark:text-slate-300">{m.method}</p>
              <p className="text-amber-700 dark:text-amber-400">
                <span className="font-medium">Limitations:</span> {m.limits}
              </p>
            </section>
          ))}
        </div>

        <section className="space-y-1.5">
          <h3 className="font-semibold text-sm">What is not here yet</h3>
          <p className="text-slate-600 dark:text-slate-300">
            No machine-learning model has been trained. Training one is a later phase and needs a factory&apos;s own labelled
            history (for example 12+ months of real disposal and stockout outcomes). No accuracy rate, savings percentage or
            return figure is claimed anywhere in StockMind: validation errors are measured on the data shown, estimates are
            labelled as estimates, and only executed recoveries count as realized value.
          </p>
        </section>
      </div>
    </div>
  );
}

interface DatasetSummary {
  materials: { synthetic: number; factory: number };
  stockMovements: { synthetic: number; factory: number };
  monthlySnapshots: { synthetic: number; factory: number };
  warehouses: number;
  productionOrders: number;
  purchaseOrders: number;
  referenceDate: string;
  label: string;
}

const METHODS: Array<{ title: string; method: string; limits: string }> = [
  {
    title: 'Dead Stock Risk — rule-based + statistical',
    method:
      'Every material starts at 20 points. Points are added or removed for days since last movement, months of supply and turnover, a drop in recent consumption (z-score and trend), open BOM demand, reserved share, an approaching peak season, quality grade and remaining shelf life. Potential Dead Stock requires a high score and no open BOM demand and no approaching peak season, so idle days alone never produce it.',
    limits:
      'Thresholds and point values are fixed rules chosen by judgement, not learned from outcomes. Short or synthetic history makes the z-score unreliable. It is not a trained ML classifier.',
  },
  {
    title: 'Demand Forecast',
    method:
      'Moving Average (3 months), Holt exponential smoothing with a damped trend, and Seasonal Naive are compared by walk-forward validation: each validation month is predicted using only earlier months. MAE, RMSE and WAPE are reported per model and the lowest WAPE is used unless you choose a model. Bands are 1.65 × validation RMSE × √(months ahead), so they widen over time. Three or more months with no consumption give a zero forecast with an explanation.',
    limits:
      'With about a year of monthly data there are only a handful of validation points, so the error figures are rough. Seasonality cannot be confirmed from under two years of history. The bands assume errors behave as they did in validation.',
  },
  {
    title: 'Reorder Planner',
    method:
      'Average daily demand is the last six months of consumption ÷ 30. Safety stock = z × daily demand variation × √lead time (never below half the minimum stock level), with z set by the chosen service level. Reorder point = daily demand × lead time + safety stock. Net effective stock = free stock + incoming approved POs − unreserved open BOM need. Draft POs are created as Pending Approval.',
    limits:
      'Lead time is a single number per material; supplier delay variation is only modelled through the what-if slider. Demand is assumed steady within a month.',
  },
  {
    title: 'Material Matching',
    method:
      'Hard constraints first: same category, enough free stock, quality floor, GSM within tolerance, sufficient width and the buyer\'s restrictions; the target is never its own substitute. Survivors are ranked by weighted similarity: composition by fibre percentage 28%, construction 20%, GSM 16%, colour 12%, width 8%, shrinkage 8%, colour fastness 8%. Unrecorded shrinkage or fastness is left out of the score and flagged.',
    limits:
      'Similarity does not guarantee technical compatibility. Hand feel, shade under different light, shrinkage after wash and marker efficiency need Production/QC testing, which is why only QC-approved pairs are usable.',
  },
  {
    title: 'Recovery Engine',
    method:
      'True excess = free stock − the larger of (target months of demand or minimum stock) and unreserved open BOM need − quantity already queued. Reuse, transfer, resale and recycling are valued as alternatives for that same quantity using the rates in Settings; each queued recommendation stores the assumptions used. Stock and realized value change only when an approved recommendation is executed, once.',
    limits:
      'Resale yields, recycler payouts and handling costs are assumptions until a real quote exists. Avoided procurement is only real if the material would otherwise have been bought.',
  },
  {
    title: 'Financial Simulator & Copilot',
    method:
      'Inventory value is on-hand quantity × purchase price, the same figure on the dashboard, here and in exports. Holding cost is value × the chosen annual rate. Pipeline is the estimated net value of open recommendations; realized is the sum of executed recoveries. The Copilot answers from database records passed to it, cites their codes and cannot change any record.',
    limits:
      'Purchase price is used as book value; no depreciation or market repricing. The Copilot depends on an external AI model for wording; codes it mentions are checked against the database and unknown codes are refused.',
  },
];

export function SettingsPage() {
  const { user } = useAuth();
  const [users, setUsers] = useState<
    Array<{ id: number; full_name: string; email: string; role: UserRole; department: string }>
  >([]);
  const [roles, setRoles] = useState<Array<{ id: number; name: UserRole; description: string }>>([]);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('Inventory Manager');
  const [newDepartment, setNewDepartment] = useState('');
  const [adding, setAdding] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [assumptions, setAssumptions] = useState<Array<{ key: string; label: string; value: number; unit: string; updated_at: string }>>([]);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [dataset, setDataset] = useState<DatasetSummary | null>(null);
  const canEditAssumptions = user?.role === 'Admin' || user?.role === 'Inventory Manager';

  const loadAssumptions = () =>
    apiFetch<{ assumptions: Array<{ key: string; label: string; value: number; unit: string; updated_at: string }> }>('/api/settings/recovery-assumptions')
      .then((res) => {
        setAssumptions(res.assumptions);
        setDraft(Object.fromEntries(res.assumptions.map((a) => [a.key, String(a.value)])));
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load recovery assumptions.'));

  const loadDataset = () =>
    apiFetch<{ dataset: DatasetSummary }>('/api/settings/dataset')
      .then((res) => setDataset(res.dataset))
      .catch(() => setDataset(null));

  useEffect(() => {
    void loadAssumptions();
    void loadDataset();
  }, []);

  const [resetMode, setResetMode] = useState<'restore_sample' | 'clear_all' | null>(null);
  const [resetConfirm, setResetConfirm] = useState('');
  const [resetting, setResetting] = useState(false);
  const runReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetMode) return;
    setFeedback(null);
    setError(null);
    setResetting(true);
    try {
      const res = await apiFetch<{ restoredRows: number }>('/api/settings/dataset/reset', {
        method: 'POST',
        body: JSON.stringify({ mode: resetMode, confirm: resetConfirm }),
      });
      setFeedback(
        resetMode === 'restore_sample'
          ? `Sample data restored (${res.restoredRows} rows). Everything entered since was removed.`
          : 'All materials, movements, orders and recoveries were cleared. Import factory data from Smart Inventory.',
      );
      setResetMode(null);
      setResetConfirm('');
      await loadDataset();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed.');
    } finally {
      setResetting(false);
    }
  };

  const saveAssumptions = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setError(null);
    const values: Record<string, number> = {};
    for (const a of assumptions) {
      const n = Number(draft[a.key]);
      if (!Number.isFinite(n) || n < 0) {
        setError(`"${a.label}" must be a number of zero or more.`);
        return;
      }
      values[a.key] = n;
    }
    try {
      const res = await apiFetch<{ updated: number }>('/api/settings/recovery-assumptions', { method: 'PUT', body: JSON.stringify({ values }) });
      setFeedback(`Saved recovery assumptions (${res.updated} changed). New evaluations use them; queued recommendations keep the values they were created with.`);
      await loadAssumptions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save recovery assumptions.');
    }
  };

  const loadUsers = () => {
    apiFetch<{
      users: Array<{ id: number; full_name: string; email: string; role: UserRole; department: string }>;
      roles: Array<{ id: number; name: UserRole; description: string }>;
    }>('/api/users')
      .then((res) => {
        setUsers(res.users);
        setRoles(res.roles);
      })
      .catch(() => {
        // Only Admins may list accounts; other roles still see their own session and the permission matrix.
      });
  };

  useEffect(() => {
    loadUsers();
  }, []);

  const updateRole = async (userId: number, roleName: UserRole) => {
    setFeedback(null);
    setError(null);
    try {
      await apiFetch(`/api/users/${userId}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ roleName }),
      });
      setFeedback(`Updated user #${userId} role to ${roleName}.`);
      loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update role.');
    }
  };

  const addMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setError(null);
    setAdding(true);
    try {
      await apiFetch('/api/users', {
        method: 'POST',
        body: JSON.stringify({ fullName: newName, email: newEmail, roleName: newRole, department: newDepartment || 'Operations' }),
      });
      setFeedback(`${newEmail} added to the team list as ${newRole}. They can now activate their account.`);
      setNewName('');
      setNewEmail('');
      setNewDepartment('');
      loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add team member.');
    } finally {
      setAdding(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2">
        <div className="flex items-center gap-2 font-display text-base font-semibold">
          <Shield className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <span>Active Session &amp; Permissions</span>
        </div>
        <div className="text-xs text-slate-600 dark:text-slate-300">
          Signed in as <span className="font-semibold">{user?.fullName}</span> ({user?.email}) · Role:{' '}
          <span className="font-semibold text-blue-600 dark:text-blue-400">{user?.role}</span>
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

      {user?.role === 'Admin' && (
        <form
          onSubmit={addMember}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center gap-2 font-display text-base font-semibold">
            <UserPlus className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <span>Add to Team List</span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Only emails on this list can activate an account. After being added, the person opens Activate Account on the sign-in page, verifies their email and chooses a password.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label htmlFor="new-member-name" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Full name</label>
              <input id="new-member-name" required value={newName} onChange={(e) => setNewName(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
            <div>
              <label htmlFor="new-member-email" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Email</label>
              <input id="new-member-email" type="email" required value={newEmail} onChange={(e) => setNewEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
            <div>
              <label htmlFor="new-member-role" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Role</label>
              <select id="new-member-role" value={newRole} onChange={(e) => setNewRole(e.target.value as UserRole)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
                {roles.map((r) => (
                  <option key={r.id} value={r.name}>{r.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="new-member-department" className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">Department</label>
              <input id="new-member-department" value={newDepartment} onChange={(e) => setNewDepartment(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950" />
            </div>
          </div>
          <button type="submit" disabled={adding}
            className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium dark:bg-blue-600 disabled:opacity-50">
            {adding ? 'Adding…' : 'Add team member'}
          </button>
        </form>
      )}

      {user?.role === 'Admin' && (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="font-display text-base font-semibold">Factory User Accounts &amp; RBAC</h2>
          <p className="text-xs text-slate-500">
            Only Admin accounts can reassign operational roles.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-500">
                <th className="py-3 px-4">Name</th>
                <th className="py-3 px-4">Email</th>
                <th className="py-3 px-4">Department</th>
                <th className="py-3 px-4">Assigned Role</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="py-3 px-4 font-medium">{u.full_name}</td>
                  <td className="py-3 px-4 font-mono text-xs">{u.email}</td>
                  <td className="py-3 px-4 text-xs text-slate-500">{u.department}</td>
                  <td className="py-3 px-4">
                    {user?.role === 'Admin' ? (
                      <select
                        aria-label={`Role for ${u.email}`}
                        value={u.role}
                        onChange={(e) => updateRole(u.id, e.target.value as UserRole)}
                        className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        {roles.map((r) => (
                          <option key={r.id} value={r.name}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="text-xs font-medium">{u.role}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      )}

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
        <h3 className="font-display text-sm font-semibold">Role Permission Matrix</h3>
        <p className="text-xs text-slate-500">These are the checks the database applies to every action. Everyone on the team list can view all screens.</p>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="py-2 pr-3">Action</th>
                {ROLE_ORDER.map((r) => (
                  <th key={r} className="py-2 px-2 text-center">{r}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {PERMISSIONS.map((p) => (
                <tr key={p.action}>
                  <td className="py-2 pr-3">{p.action}</td>
                  {ROLE_ORDER.map((r) => (
                    <td key={r} className="py-2 px-2 text-center">
                      {r === 'Admin' || p.roles.includes(r) ? <span aria-label="Allowed">✓</span> : <span aria-label="Not allowed" className="text-slate-300 dark:text-slate-600">—</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <form onSubmit={saveAssumptions} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div>
          <h3 className="font-display text-sm font-semibold">Recovery Assumptions</h3>
          <p className="text-xs text-slate-500">Rates and costs the Recovery Engine uses. {canEditAssumptions ? '' : 'Only Inventory Managers and Admins can change them.'}</p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {assumptions.map((a) => (
            <div key={a.key}>
              <label htmlFor={`assumption-${a.key}`} className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                {a.label} <span className="text-slate-400">({a.unit})</span>
              </label>
              <input id={`assumption-${a.key}`} type="number" min="0" step="any" disabled={!canEditAssumptions} value={draft[a.key] ?? ''}
                onChange={(e) => setDraft({ ...draft, [a.key]: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 disabled:opacity-60" />
            </div>
          ))}
        </div>
        {canEditAssumptions && (
          <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium dark:bg-blue-600">Save recovery assumptions</button>
        )}
      </form>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs">
        <h3 className="font-display text-sm font-semibold">Dataset Source</h3>
        {dataset && <p className="font-medium text-slate-700 dark:text-slate-200">{dataset.label} · calculations use {dataset.referenceDate} as today&apos;s date</p>}
        {dataset ? (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[
              ['Materials', dataset.materials],
              ['Stock movements', dataset.stockMovements],
              ['Monthly history rows', dataset.monthlySnapshots],
            ].map(([label, v]) => {
              const c = v as { synthetic: number; factory: number };
              return (
                <div key={label as string} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-slate-500">{label as string}</div>
                  <div className="font-mono">{c.synthetic} synthetic sample</div>
                  <div className="font-mono">{c.factory} factory</div>
                </div>
              );
            })}
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="text-slate-500">Other records</div>
              <div className="font-mono">{dataset.warehouses} warehouses</div>
              <div className="font-mono">{dataset.productionOrders} production orders</div>
              <div className="font-mono">{dataset.purchaseOrders} purchase orders</div>
            </div>
          </div>
        ) : (
          <p className="text-slate-500">Loading dataset summary…</p>
        )}
        <p className="text-slate-500">
          Factory data is added through Smart Inventory (single entry or spreadsheet import). Warehouses, suppliers, categories,
          team members, recovery assumptions, the activity log and Copilot history are kept by both actions below.
        </p>
        {user?.role === 'Admin' ? (
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => { setResetMode('restore_sample'); setResetConfirm(''); }} className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-medium">
                Restore sample data
              </button>
              <button type="button" onClick={() => { setResetMode('clear_all'); setResetConfirm(''); }} className="px-3 py-2 rounded-lg border border-red-300 text-red-700 dark:border-red-800 dark:text-red-300 font-medium">
                Clear all data for factory import
              </button>
            </div>
            {resetMode && (
              <form onSubmit={runReset} className="p-3 rounded-lg border border-red-200 bg-red-50 dark:bg-red-950/30 dark:border-red-900 space-y-2">
                <p className="text-red-800 dark:text-red-200">
                  {resetMode === 'restore_sample'
                    ? 'This removes every material, movement, purchase order, QC decision, saved run and recovery entered since the workspace was created, and puts the original synthetic sample back.'
                    : 'This removes every material, movement, order, QC decision, saved run and recovery, including the synthetic sample, leaving an empty workspace for factory data.'}{' '}
                  It cannot be undone.
                </p>
                <label htmlFor="reset-confirm" className="block font-medium">Type RESET to confirm</label>
                <div className="flex flex-wrap gap-2">
                  <input id="reset-confirm" value={resetConfirm} onChange={(e) => setResetConfirm(e.target.value)} autoComplete="off" className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono" />
                  <button type="submit" disabled={resetConfirm !== 'RESET' || resetting} className="px-3 py-2 rounded-lg bg-red-600 text-white font-medium disabled:opacity-50">
                    {resetting ? 'Working…' : resetMode === 'restore_sample' ? 'Restore sample now' : 'Clear everything now'}
                  </button>
                  <button type="button" onClick={() => setResetMode(null)} className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 font-medium">Cancel</button>
                </div>
              </form>
            )}
          </div>
        ) : (
          <p className="text-slate-500">Only an Admin can restore the sample data or clear the workspace.</p>
        )}
      </div>
    </div>
  );
}

const ROLE_ORDER: UserRole[] = ['Admin', 'Inventory Manager', 'Procurement Officer', 'Warehouse Manager', 'Production Planner'];

const PERMISSIONS: Array<{ action: string; roles: UserRole[] }> = [
  { action: 'View every screen, run and save risk and forecast runs', roles: ['Inventory Manager', 'Procurement Officer', 'Warehouse Manager', 'Production Planner'] },
  { action: 'Create, edit or import materials', roles: ['Inventory Manager', 'Warehouse Manager'] },
  { action: 'Delete a material', roles: ['Inventory Manager'] },
  { action: 'Record stock movements', roles: ['Inventory Manager', 'Warehouse Manager'] },
  { action: 'Create a draft purchase order (Pending Approval)', roles: ['Inventory Manager', 'Procurement Officer'] },
  { action: 'Approve, order or cancel a purchase order', roles: ['Procurement Officer'] },
  { action: 'Receive goods against a purchase order', roles: ['Inventory Manager', 'Warehouse Manager'] },
  { action: 'Submit a substitute for QC, approve or reject it, edit buyer restrictions', roles: ['Inventory Manager', 'Production Planner'] },
  { action: 'Queue a recovery recommendation', roles: ['Inventory Manager', 'Production Planner'] },
  { action: 'Approve, reject or modify a recovery', roles: ['Inventory Manager'] },
  { action: 'Execute an approved recovery', roles: ['Inventory Manager', 'Warehouse Manager'] },
  { action: 'Change recovery assumptions', roles: ['Inventory Manager'] },
  { action: 'See inventory values in Copilot answers', roles: ['Inventory Manager', 'Procurement Officer'] },
  { action: 'Manage the team list, roles and audit log', roles: [] },
];
