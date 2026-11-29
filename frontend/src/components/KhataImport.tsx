import { useRef, useState } from 'react';
import api from '../services/api';
import { readKhataWorkbook } from '../services/khataWorkbook';
import { Empty, Modal, money, errorText } from './ShopUI';

export default function KhataImport({ onClose, onSaved }: { onClose: () => void; onSaved: () => Promise<void> }) {
  const [rows, setRows] = useState<any[]>([]),
    [customers, setCustomers] = useState<any[]>([]),
    [file, setFile] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [result, setResult] = useState<any>(null);
  const [loaded, setLoaded] = useState(false);
  const locked = useRef(false);
  locked.current = busy;
  async function preview(file: File) {
    setBusy(true);
    setError('');
    setResult(null);
    setRows([]);
    setLoaded(false);
    try {
      const parsed = readKhataWorkbook(new Uint8Array(await file.arrayBuffer()));
      const r = await api.post('/invoices/khata-import/preview', { rows: parsed });
      setRows(
        r.data.rows.map((row: any) => ({
          ...row,
          selected: row.status === 'new' && !row.emi && row.matches.length === 1,
          customer_id: row.matches.length === 1 ? row.matches[0].id : '',
        })),
      );
      setCustomers(r.data.customers);
      setFile(file.name);
      setLoaded(true);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const patch = (index: number, value: any) =>
    setRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...value } : row)));
  const selected = rows.filter((r) => r.selected && r.status !== 'duplicate');
  const unmapped = selected.some((r) => !r.customer_id && !r.create_customer);
  return (
    <Modal
      title="Import Khatabook transactions"
      wide
      onClose={() => {
        if (!locked.current) onClose();
      }}
    >
      <p>
        Import the all-transactions XLSX report.{' '}
        <strong>Debit(-) increases what the customer owes; Credit(+) records money received.</strong> Entries are added
        to the khata ledger without replacing bills, changing stock, or creating sales.
      </p>
      <div className="campaign-notice">
        Re-imports and overlapping reports skip entries already imported here. This report has no transaction IDs:
        matching uses customer name, date, details, amount and repeated-row count. If two identical transactions are
        indistinguishable, review them before importing. Existing bill/payment matches and EMI names start unselected.
      </div>
      <label className="shop-field">
        <span>Khatabook report (.xlsx)</span>
        <input
          type="file"
          accept=".xlsx"
          disabled={busy}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void preview(f);
          }}
        />
      </label>
      {error && (
        <p role="alert" className="campaign-notice">
          {error}
        </p>
      )}
      {result && (
        <p role="status" className="campaign-notice">
          Imported {result.imported} transactions. Skipped {result.skipped} already imported entries. Created{' '}
          {result.customers_created} customers.
        </p>
      )}
      {busy && !loaded ? (
        <Empty>Reading and checking report…</Empty>
      ) : (
        loaded && (
          <>
            <div className="shop-stats">
              <div className="shop-stat">
                <p>Selected transactions</p>
                <strong>{selected.length}</strong>
              </div>
              <div className="shop-stat">
                <p>Selected debits</p>
                <strong>{money(selected.reduce((n, r) => n + r.debit, 0))}</strong>
              </div>
              <div className="shop-stat">
                <p>Selected credits</p>
                <strong>{money(selected.reduce((n, r) => n + r.credit, 0))}</strong>
              </div>
            </div>
            <small>
              {file} · {rows.filter((r) => r.status === 'duplicate').length} already imported. Map each selected row to
              the correct customer. Matching by name alone can be ambiguous.
            </small>
            <div className="campaign-selection">
              <button
                disabled={busy || !!result}
                onClick={() =>
                  setRows((prev) =>
                    prev.map((r) => ({ ...r, selected: r.status === 'new' && !r.emi && !!r.customer_id })),
                  )
                }
              >
                Select matched new khata rows
              </button>
              <button
                disabled={busy || !!result}
                onClick={() => setRows((prev) => prev.map((r) => ({ ...r, selected: false })))}
              >
                Clear selection
              </button>
            </div>
            <div className="campaign-recipient-list khata-import-list">
              <table className="shop-table">
                <thead>
                  <tr>
                    <th>Import</th>
                    <th>Date / source customer</th>
                    <th>Details</th>
                    <th>Debit / Credit</th>
                    <th>Match customer</th>
                    <th>Review</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, index) => (
                    <tr key={index}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Import report row ${r.source_row}`}
                          disabled={busy || !!result || ['duplicate', 'invalid'].includes(r.status)}
                          checked={!!r.selected}
                          onChange={(e) =>
                            patch(index, {
                              selected: e.target.checked,
                              confirm_possible: r.status === 'possible' && e.target.checked,
                            })
                          }
                        />
                      </td>
                      <td>
                        {r.date}
                        <strong>{r.name}</strong>
                        <small>Report row {r.source_row}</small>
                      </td>
                      <td>{r.details || '—'}</td>
                      <td>{r.debit > 0 ? `Debit ${money(r.debit)}` : `Credit ${money(r.credit)}`}</td>
                      <td>
                        {r.status === 'duplicate' ? (
                          'Already imported'
                        ) : (
                          <select
                            aria-label={`Customer for report row ${r.source_row}`}
                            disabled={busy || !!result}
                            value={r.create_customer ? '__new' : r.customer_id || ''}
                            onChange={(e) =>
                              patch(index, {
                                customer_id: e.target.value === '__new' ? '' : e.target.value,
                                create_customer: e.target.value === '__new',
                              })
                            }
                          >
                            <option value="">Choose customer…</option>
                            <option value="__new">Create / match “{r.name}”</option>
                            {customers.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                                {c.mobile ? ` · ${c.mobile}` : ''}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                      <td>
                        <span className={`shop-badge ${r.status === 'possible' || r.emi ? 'warning' : ''}`}>
                          {r.status === 'duplicate'
                            ? 'Duplicate skipped'
                            : r.status === 'possible'
                              ? 'Possible existing entry'
                              : r.status === 'invalid'
                                ? 'Invalid'
                                : 'New'}
                        </span>
                        {r.emi && <small>EMI name: review before importing as khata</small>}
                        {r.matches?.length > 1 && <small>Multiple customers share this name</small>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {unmapped && (
              <p role="alert" className="text-red-700">
                Choose or create a customer for every selected transaction.
              </p>
            )}
            <p className="campaign-limit">
              Credits without corresponding debit history are retained as an advance balance. Review possible matches
              against your existing bills to avoid counting old activity twice. Re-importing an indistinguishable
              same-day transaction may require manual review.
            </p>
          </>
        )
      )}
      <footer className="shop-modal-footer">
        <button className="shop-secondary" disabled={busy} onClick={onClose}>
          {result ? 'Done' : 'Close'}
        </button>
        {!result && (
          <button
            className="shop-primary"
            disabled={busy || !selected.length || unmapped}
            onClick={async () => {
              setBusy(true);
              setError('');
              try {
                const r = await api.post('/invoices/khata-import/commit', { rows: selected, file_name: file });
                setResult(r.data);
                await onSaved();
              } catch (e) {
                setError(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? 'Importing…' : `Import ${selected.length} selected entries`}
          </button>
        )}
      </footer>
    </Modal>
  );
}
