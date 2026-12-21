import { formatDate } from '../utils';
import type { ReactNode } from 'react';
import { CustomerMessageActions } from './CustomerMessageActions';
import { accountMessage } from '../services/customerMessages';
import { Empty, Modal, Stat, money, today } from './ShopUI';
import KhataLedgerHistory from './KhataLedgerHistory';

export default function KhataAccount({
  account,
  onClose,
  onReceive,
  actions,
}: {
  account: any;
  onClose: () => void;
  onReceive: () => void;
  actions: (bill: any) => ReactNode;
}) {
  const receipts = new Map<string, any>();
  for (const p of account.payments.filter((p: any) => !p.imported_ledger)) {
    const key = p.payment_group_id || p.id,
      previous = receipts.get(key);
    if (previous) {
      previous.amount = Math.round((previous.amount + Number(p.amount)) * 100) / 100;
      previous.bills++;
    } else receipts.set(key, { ...p, amount: Number(p.amount), bills: 1 });
  }
  return (
    <Modal title={`${account.name} · Khata`} wide onClose={onClose}>
      <div className="shop-actions mb-3">
        <button className="shop-primary" disabled={Number(account.balance) <= 0} onClick={onReceive}>
          Receive payment
        </button>
        <CustomerMessageActions message={accountMessage(account)} label="SMS balance" />
      </div>
      <p className="mb-4 text-slate-500">
        {account.mobile} · {account.city || account.address}
      </p>
      <div className="shop-stats">
        <Stat label="Total debits / bills" value={money(account.total)} />
        <Stat label="Received" value={money(account.paid)} />
        <Stat label={account.balance < 0 ? 'Advance credit' : 'Balance due'} value={money(Math.abs(account.balance))} />
      </div>
      <h3 className="font-semibold mb-3">Bills & imported debits</h3>
      {account.invoices.length ? (
        account.invoices.map((d: any) => (
          <div className="shop-history" key={d.id}>
            <span>
              <strong>{d.number}</strong>
              <small>
                {formatDate(d.issue_date)} · Due {money(d.remaining_amount)}
                {d.due_date ? ` · Pay by ${formatDate(d.due_date)}` : ''}
              </small>
              {d.imported_ledger && <small>{d.notes}</small>}
              {d.ledger_credit_applied > 0 && <small>Includes ledger credit {money(d.ledger_credit_applied)}</small>}
              {Number(d.remaining_amount) > 0 && d.due_date && d.due_date < today() && (
                <small className="khata-overdue">Overdue</small>
              )}
            </span>
            {actions(d)}
          </div>
        ))
      ) : (
        <Empty>No bills or imported debits yet.</Empty>
      )}
      <h3 className="mt-6 mb-3 font-semibold">Payment receipts</h3>
      {[...receipts.values()]
        .sort((a, b) => String(b.payment_date).localeCompare(String(a.payment_date)))
        .map((p) => (
          <div className="shop-history" key={p.id}>
            <span>
              {formatDate(p.payment_date)} · {p.mode}
              <small>
                {p.payment_group_id
                  ? `Account payment · ${p.bills} bill${p.bills === 1 ? '' : 's'} · ${p.payment_group_id.slice(0, 8)}`
                  : account.invoices.find((d: any) => d.id === p.invoice_id)?.number || 'Bill payment'}
              </small>
              {p.notes && <small>{p.notes}</small>}
            </span>
            <strong>{money(p.amount)}</strong>
          </div>
        ))}
      {!receipts.size && <p className="text-sm text-slate-500">No payments recorded in this app yet.</p>}
      <KhataLedgerHistory entries={account.ledger_entries} />
    </Modal>
  );
}
