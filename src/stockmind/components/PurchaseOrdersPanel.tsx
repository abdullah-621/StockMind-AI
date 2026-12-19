import { useEffect, useState } from 'react';
import { apiFetch, formatCurrency, formatNumber } from '../lib/api';
import { useAuth } from '../context/AuthContext';

interface PoRow {
  id: number;
  po_number: string;
  status: string;
  supplier_name: string;
  warehouse_code: string;
  expected_delivery_date: string;
  total_amount: number;
  notes: string;
  items: Array<{ id: number; sku: string; uom: string; ordered_qty: number; received_qty: number }>;
}

/** Purchase orders with the human approval and goods-receipt steps. Nothing is approved automatically. */
export function PurchaseOrdersPanel({ refreshKey, onChanged }: { refreshKey: number; onChanged: () => void }) {
  const { user } = useAuth();
  const [orders, setOrders] = useState<PoRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | null>(null);

  const canApprove = ['Admin', 'Procurement Officer'].includes(user?.role ?? '');
  const canReceive = ['Admin', 'Warehouse Manager', 'Inventory Manager'].includes(user?.role ?? '');

  const load = () =>
    apiFetch<{ purchaseOrders: PoRow[] }>('/api/purchase-orders')
      .then((res) => setOrders(res.purchaseOrders))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load purchase orders.'));

  useEffect(() => {
    void load();
  }, [refreshKey]);

  const act = async (po: PoRow, label: string, run: () => Promise<unknown>) => {
    setBusy(po.id);
    setError(null);
    setMessage(null);
    try {
      await run();
      setMessage(`${po.po_number}: ${label}.`);
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(null);
    }
  };
  const setStatus = (po: PoRow, status: string) =>
    act(po, `set to ${status}`, () => apiFetch(`/api/purchase-orders/${po.id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }));
  const receive = (po: PoRow) =>
    act(po, 'goods received into stock', () => apiFetch(`/api/purchase-orders/${po.id}/receive`, { method: 'POST', body: JSON.stringify({}) }));

  const btn = 'px-2.5 py-1 rounded-lg text-xs font-medium disabled:opacity-50';

  // Orders that still need action come first; the list shows the first 100 so a long history stays readable.
  const OPEN = ['Draft', 'Pending Approval', 'Approved', 'Ordered', 'Partially Received'];
  const sorted = orders ? [...orders].sort((x, y) => Number(OPEN.includes(y.status)) - Number(OPEN.includes(x.status))) : null;
  const shown = sorted ? sorted.slice(0, 100) : null;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
        <h2 className="font-display text-base font-semibold">Purchase Orders</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Draft orders wait as Pending Approval until a Procurement Officer approves them. Receiving an approved order adds
          the open quantity to stock and records the movement.
        </p>
      </div>
      {message && <div className="px-5 py-2 text-xs text-emerald-700 dark:text-emerald-300">{message}</div>}
      {error && <div className="px-5 py-2 text-xs text-rose-600 dark:text-rose-400">{error}</div>}
      {orders && orders.length > 100 && (
        <div className="px-5 py-2 text-xs text-slate-500">
          Showing 100 of {orders.length.toLocaleString()} purchase orders: the {orders.filter((o) => OPEN.includes(o.status)).length} still open first, then the most recent.
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs font-medium text-slate-500">
              <th className="py-3 px-4">PO</th>
              <th className="py-3 px-4">Lines (received / ordered)</th>
              <th className="py-3 px-4 text-right">Amount</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {orders === null ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-slate-500">
                  Loading purchase orders…
                </td>
              </tr>
            ) : orders.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-slate-500">
                  No purchase orders yet.
                </td>
              </tr>
            ) : (
              (shown ?? []).map((po) => (
                <tr key={po.id}>
                  <td className="py-3 px-4">
                    <div className="font-mono font-medium">{po.po_number}</div>
                    <div className="text-xs text-slate-500">
                      {po.supplier_name} · {po.warehouse_code} · due {po.expected_delivery_date}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-xs font-mono">
                    {po.items.map((it) => (
                      <div key={it.id}>
                        {it.sku}: {formatNumber(it.received_qty)} / {formatNumber(it.ordered_qty)} {it.uom}
                      </div>
                    ))}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{formatCurrency(po.total_amount)}</td>
                  <td className="py-3 px-4 text-xs font-semibold">{po.status}</td>
                  <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                    {canApprove && po.status === 'Pending Approval' && (
                      <button type="button" disabled={busy === po.id} onClick={() => setStatus(po, 'Approved')} className={`${btn} bg-emerald-600 text-white`}>
                        Approve
                      </button>
                    )}
                    {canApprove && po.status === 'Approved' && (
                      <button type="button" disabled={busy === po.id} onClick={() => setStatus(po, 'Ordered')} className={`${btn} border border-slate-300 dark:border-slate-700`}>
                        Mark ordered
                      </button>
                    )}
                    {canReceive && ['Approved', 'Ordered', 'Partially Received'].includes(po.status) && (
                      <button type="button" disabled={busy === po.id} onClick={() => receive(po)} className={`${btn} bg-slate-900 dark:bg-blue-600 text-white`}>
                        Receive goods
                      </button>
                    )}
                    {canApprove && ['Pending Approval', 'Approved', 'Ordered'].includes(po.status) && (
                      <button type="button" disabled={busy === po.id} onClick={() => setStatus(po, 'Cancelled')} className={`${btn} border border-slate-300 dark:border-slate-700`}>
                        Cancel
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
