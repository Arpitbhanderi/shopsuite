import { formatDate } from '../utils';
import { money } from './ShopUI';

export default function KhataLedgerHistory({ entries }: { entries: any[] }) {
  if (!entries?.length) return null;
  return (
    <section className="mt-6">
      <h3 className="font-semibold mb-3">Imported ledger & account credits</h3>
      <p className="text-sm text-slate-500 mb-3">
        Debits add to the account balance. Credits reduce it; unused credits remain as an advance.
      </p>
      <div className="shop-table-wrap">
        <table className="shop-table">
          <thead>
            <tr>
              <th>Date / details</th>
              <th>Debit</th>
              <th>Credit</th>
              <th>Source</th>
            </tr>
          </thead>
          <tbody>
            {[...entries]
              .sort((a, b) => a.date.localeCompare(b.date) || String(a.created_at).localeCompare(String(b.created_at)))
              .map((e) => (
                <tr key={e.id}>
                  <td>
                    <strong>{formatDate(e.date)}</strong>
                    <small>{e.details || 'No details'}</small>
                  </td>
                  <td>{e.direction === 'debit' ? money(e.amount) : '—'}</td>
                  <td>{e.direction === 'credit' ? money(e.amount) : '—'}</td>
                  <td>
                    <small>
                      {e.source === 'account_payment' ? 'Account payment' : e.source_file || 'Khatabook import'}
                      {e.source_row ? ` · Row ${e.source_row}` : ''}
                    </small>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
