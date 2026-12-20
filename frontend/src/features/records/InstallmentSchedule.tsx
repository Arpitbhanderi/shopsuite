import { useState } from 'react';
import { CheckCircle2, Circle, Pencil } from 'lucide-react';
import type { Customer, EMI, Payment } from '../../types/index';
import ActionMenu from '../../components/ActionMenu';
import MarkPaid from '../../components/MarkPaid';
import PaymentDialog, { type PaymentDialogState } from '../../components/PaymentDialog';
import CollectDialog, { CollectInfo, CollectMenuItems, type CollectState } from '../../components/InstallmentCollect';
import { CustomerMessageActions } from '../../components/CustomerMessageActions';
import { Preview, money } from '../../components/ShopUI';
import { installmentMessage } from '../../services/customerMessages';
import { correctPayment, setPaymentStatus, type PaymentDetails } from '../../services/paymentActions';
import { LIVE_AUTOPAY } from '../../services/razorpay';
import { receivedOn } from '../../services/installmentHistory';
import { daysPastDue, planStatus } from '../../domain/installments';
import { formatDate } from '../../utils/index';
import { Badge, Figure, toast } from '../../ui';

/** True when the user agrees to record a manual payment on a plan Razorpay may still charge. */
export function confirmManualOnAutopay(plan: EMI | undefined, mode: string) {
  const autopay = plan?.razorpay;
  if (mode === 'Mandate' || !autopay?.subscription_id || !LIVE_AUTOPAY.includes(autopay.status || '')) return true;
  return confirm(
    'This plan is on Razorpay AutoPay. Razorpay will still charge the customer for its next installment unless you pause or cancel AutoPay. Record this payment anyway?',
  );
}

/**
 * A plan's summary and installments with every payment action: mark paid,
 * record with details, correct, undo, receipt, reminder, late fee and payment
 * link. Used inside an invoice, a plan drawer and the Collection Hub.
 */
export default function InstallmentSchedule({
  plan,
  payments,
  emis,
  customer,
  onChanged,
  compact = false,
}: {
  plan: EMI;
  payments: Payment[];
  emis: EMI[];
  customer?: Customer;
  onChanged: () => Promise<unknown> | void;
  /** Show only unpaid installments and the last two paid, with a "show all" switch. */
  compact?: boolean;
}) {
  const list = payments.filter((p) => p.emi_id === plan.id).sort((a, b) => a.payment_number - b.payment_number);
  const status = planStatus(plan, list);
  const [all, setAll] = useState(!compact);
  const [busy, setBusy] = useState('');
  const [dialog, setDialog] = useState<PaymentDialogState | null>(null);
  const [collect, setCollect] = useState<CollectState | null>(null);
  const [receipt, setReceipt] = useState<Payment | null>(null);

  async function record(payment: Payment, status: 'Done' | 'Remaining', mode: string, details: PaymentDetails = {}, fromDialog = false) {
    if (status === 'Done' && !confirmManualOnAutopay(plan, mode)) return;
    setBusy(payment.id);
    try {
      await setPaymentStatus(payment, status, mode, list, emis, details);
      await onChanged();
      if (status === 'Done') {
        toast(`EMI ${payment.payment_number} of ${money(payment.amount)} recorded · ${mode || 'Cash'}`, {
          action: { label: 'Receipt', run: () => setReceipt(payment) },
        });
      } else toast(`EMI ${payment.payment_number} payment undone`, { tone: 'warn' });
    } catch (error: any) {
      if (fromDialog) throw error;
      toast(error?.response?.data?.error || 'Could not update the payment', { tone: 'bad' });
    } finally {
      setBusy('');
    }
  }

  // Compact: the last two paid before the first unpaid one, overdue ones, and the next four.
  const firstUnpaid = list.findIndex((p) => p.status === 'Remaining');
  const shown = all
    ? list
    : firstUnpaid < 0
      ? list.slice(-2)
      : list.filter((p, i) => i >= firstUnpaid - 2 && (i < firstUnpaid + 4 || daysPastDue(p) > 0));

  return (
    <>
      {dialog && (
        <PaymentDialog
          state={dialog}
          plan={plan}
          onClose={() => setDialog(null)}
          onSubmit={async (mode, details) => {
            if (dialog.kind === 'edit') {
              await correctPayment(dialog.payment, mode, details);
              await onChanged();
              toast('Payment details corrected');
            } else await record(dialog.payment, dialog.kind === 'undo' ? 'Remaining' : 'Done', mode, details, true);
          }}
        />
      )}
      {collect && (
        <CollectDialog
          state={collect}
          payment={list.find((p) => p.id === collect.payment.id)}
          plan={plan}
          customer={customer}
          onClose={() => setCollect(null)}
          onChanged={async () => {
            await onChanged();
          }}
        />
      )}
      {receipt && (
        <Preview kind="payments" id={receipt.id} number={`EMI-${receipt.payment_number}-receipt`} onClose={() => setReceipt(null)} />
      )}
      <div className="ui-figures">
        <Figure label="Paid" value={money(status.paid)} tone="good" />
        <Figure label="Remaining" value={money(status.remaining)} />
        <Figure
          label="Next due"
          value={status.next ? `${formatDate(status.next.payment_date)} · ${money(status.next.amount)}` : 'All paid'}
        />
        <Figure
          label="Overdue"
          value={status.overdue.count ? `${money(status.overdue.amount)} · ${status.overdue.days}d` : 'None'}
          tone={status.overdue.count ? 'bad' : undefined}
        />
      </div>
      <div className="ui-progress" aria-label={`${status.paidCount} of ${status.count} installments paid`}>
        <span style={{ width: `${status.count ? (status.paidCount / status.count) * 100 : 0}%` }} />
      </div>
      <p className="text-xs text-gray-500">
        {status.paidCount} of {status.count} paid
        {status.lateFeesDue ? ` · late fees due ${money(status.lateFeesDue)}` : ''}
        {status.autopay ? ' · Razorpay AutoPay' : ''}
      </p>
      <div className="ui-rows">
        {shown.map((p) => {
          const late = daysPastDue(p);
          return (
            <div className="ui-row" key={p.id}>
              {p.status === 'Done' ? (
                <CheckCircle2 size={20} className="text-green-600 shrink-0" />
              ) : (
                <Circle size={20} className={late ? 'text-rose-500 shrink-0' : 'text-gray-300 shrink-0'} />
              )}
              <div className="ui-row-main">
                <strong>
                  EMI {p.payment_number} · {money(p.amount)}
                </strong>
                <small>
                  Due {formatDate(p.payment_date)}
                  {p.status === 'Done'
                    ? ` · paid ${formatDate(receivedOn(p))}${p.mode ? ' · ' + p.mode : ''}${p.received_by ? ' · ' + p.received_by : ''}`
                    : ''}
                </small>
                <CollectInfo payment={p} />
              </div>
              <div className="ui-row-end">
                {p.status === 'Done' ? (
                  <Badge tone="good">Paid</Badge>
                ) : late ? (
                  <Badge tone="bad">{late}d late</Badge>
                ) : (
                  <Badge tone="muted">Due</Badge>
                )}
              </div>
              <ActionMenu label={`EMI ${p.payment_number}`}>
                <CustomerMessageActions
                  message={installmentMessage(plan, list, p, customer)}
                  label={p.status === 'Done' ? 'SMS receipt' : 'SMS reminder'}
                  document={p.status === 'Done' ? { kind: 'payments', id: p.id, number: `EMI-${p.payment_number}-receipt` } : undefined}
                />
                {p.status === 'Done' ? (
                  <>
                    <button className="shop-secondary" onClick={() => setReceipt(p)}>
                      View / Print receipt
                    </button>
                    <button className="shop-secondary" disabled={busy === p.id} onClick={() => setDialog({ kind: 'edit', payment: p })}>
                      <Pencil size={16} /> Correct date / mode / reference
                    </button>
                    <button className="shop-secondary" disabled={busy === p.id} onClick={() => setDialog({ kind: 'undo', payment: p })}>
                      Undo payment…
                    </button>
                  </>
                ) : (
                  <MarkPaid
                    busy={busy === p.id}
                    onPick={(mode) => void record(p, 'Done', mode)}
                    onDetails={() => setDialog({ kind: 'pay', payment: p })}
                  />
                )}
                <CollectMenuItems payment={p} onOpen={setCollect} />
              </ActionMenu>
            </div>
          );
        })}
      </div>
      {compact && list.length > shown.length && (
        <button className="shop-secondary justify-self-start" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `Show all ${list.length} installments`}
        </button>
      )}
    </>
  );
}
