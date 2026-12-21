import { formatDate } from '../utils';
import NumberInput from './NumberInput';
import SearchSelect from './SearchSelect';
import { documentTotals } from '../services/tax';
import { useEffect, useState } from 'react';
import api from '../services/api';
import { Empty, Field, Modal, Stat, errorText, money, today } from './ShopUI';
export default function ReturnExchange({
  invoice,
  products,
  onClose,
  onSaved,
}: {
  invoice: any;
  products: any[];
  onClose: () => void;
  onSaved: (message: string) => Promise<void>;
}) {
  const [history, setHistory] = useState<any[] | null>(null),
    [quantities, setQuantities] = useState<Record<number, string>>({}),
    [reason, setReason] = useState(''),
    [date, setDate] = useState(today()),
    [mode, setMode] = useState('Cash'),
    [exchange, setExchange] = useState(false),
    [replacement, setReplacement] = useState<any[]>([{ product_id: '', quantity: 1, rate: 0 }]),
    [received, setReceived] = useState('0'),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    api
      .get('/sales-returns')
      .then((r) => setHistory(r.data.filter((x: any) => x.invoice_id === invoice.id)))
      .catch((e) => setError(errorText(e)));
  }, [invoice.id]);
  const remaining = (i: number) =>
    Number(invoice.lines[i].quantity) -
    (history || []).reduce(
      (n, r) =>
        n + (r.lines || []).filter((l: any) => l.index === i).reduce((s: number, l: any) => s + Number(l.quantity), 0),
      0,
    );
  const gross = invoice.lines.reduce((n: number, l: any) => n + Number(l.line_total), 0);
  const credit = Math.min(
    Number(invoice.total) - Number(invoice.returned_total || 0),
    invoice.lines.reduce(
      (n: number, l: any, i: number) =>
        n +
        ((Number(quantities[i]) || 0) / Number(l.quantity)) *
          Number(l.line_total) *
          (gross ? Number(invoice.total) / gross : 0),
      0,
    ),
  );
  const refundable = Math.max(
    0,
    Number(invoice.paid_amount) - (Number(invoice.total) - Number(invoice.returned_total || 0) - credit),
  );
  const replacementTotal = replacement.reduce((n, l) => n + documentTotals([l]).total, 0);
  const applied = exchange ? Math.min(refundable, replacementTotal) : 0;
  return (
    <Modal title={`Return / exchange · ${invoice.number}`} wide onClose={onClose}>
      {history === null ? (
        <Empty>Loading return history…</Empty>
      ) : (
        <>
          <p className="mb-4 text-sm text-slate-600">
            Choose quantities received back. Return credit reduces the unpaid balance first; any remaining amount can be
            refunded or used for an exchange.
          </p>
          <table className="shop-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Available to return</th>
                <th>Return quantity</th>
              </tr>
            </thead>
            <tbody>
              {invoice.lines.map((l: any, i: number) => (
                <tr key={i}>
                  <td>{l.description}</td>
                  <td>{remaining(i)}</td>
                  <td>
                    <NumberInput
                      aria-label={`Return quantity ${i + 1}`}
                      type="number"
                      min="0"
                      max={remaining(i)}
                      step="0.01"
                      disabled={remaining(i) <= 0}
                      value={quantities[i] || ''}
                      onChange={(e) => setQuantities({ ...quantities, [i]: e.target.value })}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="shop-form-grid mt-4">
            <Field label="Return reason">
              <input value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <Field label="Date">
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <Field label="Refund / additional payment mode">
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                {['Cash', 'UPI', 'Card', 'Bank transfer'].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </Field>
            <Field label="Return type">
              <select
                value={exchange ? 'exchange' : 'refund'}
                onChange={(e) => setExchange(e.target.value === 'exchange')}
              >
                <option value="refund">Return & refund</option>
                <option value="exchange">Exchange for replacement items</option>
              </select>
            </Field>
          </div>
          {exchange && (
            <>
              <h3 className="mt-5 mb-3 font-semibold">Replacement items</h3>
              <table className="shop-table">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Qty</th>
                    <th>Rate</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {replacement.map((l, i) => (
                    <tr key={i}>
                      <td>
                        <SearchSelect
                          label={`Replacement product ${i + 1}`}
                          value={l.product_id}
                          onChange={(id) => {
                            const p = products.find((p) => p.id === id);
                            setReplacement(
                              replacement.map((x, j) =>
                                j === i
                                  ? {
                                      ...x,
                                      product_id: id,
                                      rate: p?.price || 0,
                                      gst_rate: p?.gst_rate || 0,
                                      price_includes_gst: p?.price_includes_gst !== false,
                                    }
                                  : x,
                              ),
                            );
                          }}
                          options={products.map((p) => ({
                            value: p.id,
                            label: p.name,
                            search: `${p.sku || ''} ${p.brand || ''} ${p.model_number || ''}`,
                          }))}
                        />
                      </td>
                      {['quantity', 'rate'].map((k) => (
                        <td key={k}>
                          <NumberInput
                            aria-label={`Replacement ${k} ${i + 1}`}
                            type="number"
                            step="0.01"
                            min={k === 'quantity' ? '0.01' : '0'}
                            value={l[k]}
                            onChange={(e) =>
                              setReplacement(
                                replacement.map((x, j) => (j === i ? { ...x, [k]: Number(e.target.value) } : x)),
                              )
                            }
                          />
                        </td>
                      ))}
                      <td>
                        <button
                          disabled={replacement.length === 1}
                          onClick={() => setReplacement(replacement.filter((_, j) => i !== j))}
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button
                className="shop-secondary mt-3"
                onClick={() => setReplacement([...replacement, { product_id: '', quantity: 1, rate: 0 }])}
              >
                + Replacement item
              </button>
              <Field label={`Additional amount received · maximum ${money(replacementTotal - applied)}`}>
                <NumberInput
                  type="number"
                  min="0"
                  max={replacementTotal - applied}
                  step="0.01"
                  value={received}
                  onChange={(e) => setReceived(e.target.value)}
                />
              </Field>
            </>
          )}
          <div className="shop-stats mt-4">
            <Stat label="Return credit" value={money(credit)} />
            <Stat label="Cash / electronic refund" value={money(refundable - applied)} />
            {exchange && (
              <>
                <Stat label="Exchange credit applied" value={money(applied)} />
                <Stat label="Replacement balance" value={money(replacementTotal - applied - Number(received || 0))} />
              </>
            )}
          </div>
          {history.length > 0 && (
            <details className="mt-3">
              <summary>Previous returns · {history.length}</summary>
              {history.map((r) => (
                <p key={r.id}>
                  {r.number} · {formatDate(r.date)} · {money(r.amount)} · {r.reason}
                </p>
              ))}
            </details>
          )}
          <p className="mt-4 text-sm text-slate-600">
            Save after receiving the selected goods and completing the shown refund or additional payment.
          </p>
          <footer className="shop-modal-footer">
            <button
              className="shop-primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setError('');
                try {
                  const lines = Object.entries(quantities)
                    .filter(([, q]) => Number(q) > 0)
                    .map(([index, quantity]) => ({ index: Number(index), quantity: Number(quantity) }));
                  const result = await api.post(`/business/invoices/${invoice.id}/partial-return`, {
                    lines,
                    reason,
                    date,
                    mode,
                    ...(exchange ? { exchange: { lines: replacement, amount_received: Number(received || 0) } } : {}),
                  });
                  await onSaved(
                    result.data.invoice
                      ? `Exchange saved. Replacement invoice ${result.data.invoice.number} created.`
                      : 'Return saved and stock restored.',
                  );
                  onClose();
                } catch (e) {
                  setError(errorText(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              Save {exchange ? 'exchange' : 'return'}
            </button>
          </footer>
        </>
      )}
      {error && (
        <p role="alert" className="text-red-700 mt-3">
          {error}
        </p>
      )}
    </Modal>
  );
}
