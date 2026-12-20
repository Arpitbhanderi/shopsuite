import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Phone, Printer, Receipt, Wrench } from 'lucide-react';
import type { Customer, EMI, Invoice, Payment } from '../../types/index';
import { useUIStore } from '../../store/index';
import { useShopData, reloadShopData, type SerialUnit } from '../../data/shopData';
import { documentAPI } from '../../services/api';
import { documentMessage } from '../../services/customerMessages';
import { warrantyEnd } from '../../services/schedules';
import { buildInstallmentEvents } from '../../services/installmentHistory';
import { planStatus, BUCKET_LABEL, type CollectionBucket } from '../../domain/installments';
import { CustomerMessageActions } from '../../components/CustomerMessageActions';
import InstallmentTimeline from '../../components/InstallmentTimeline';
import RazorpayPanel from '../../components/RazorpayPanel';
import { Preview, money, today } from '../../components/ShopUI';
import { formatDate } from '../../utils/index';
import { Badge, Drawer, EmptyState, EntityLink, Figure, Skeleton, type Tone } from '../../ui';
import InstallmentSchedule from './InstallmentSchedule';
import { findSerialSale, saleWarrantyEnd } from '../../domain/serials';
import { AutoPayBadge } from '../billing/InstallmentBrief';
import VisitList from '../visits/VisitList';

// The drawer that opens any record from anywhere in the app, so a customer,
// invoice, plan, serial or product never dead-ends.

const digits = (v: unknown) =>
  String(v || '')
    .replace(/\D/g, '')
    .slice(-10);
export const BUCKET_TONE: Record<CollectionBucket, Tone> = {
  overdue: 'bad',
  today: 'warn',
  upcoming: 'muted',
  completed: 'good',
  defaulted: 'bad',
};
const reloadAll = async () => {
  await reloadShopData();
};

export function invoiceStatus(d: Invoice): { label: string; tone: Tone } {
  if (d.deleted_at) return { label: 'Deleted', tone: 'muted' };
  if (d.returned_at) return { label: 'Returned', tone: 'muted' };
  if (d.sale_type === 'bajaj') return { label: 'Finance', tone: 'info' };
  if (d.installment_plan_id) return { label: 'Installments', tone: 'info' };
  if (Number(d.remaining_amount) > 0) return { label: `Due ${money(d.remaining_amount)}`, tone: 'warn' };
  return { label: 'Paid', tone: 'good' };
}

function ContactActions({ name, mobile, customerId }: { name: string; mobile?: string; customerId?: string }) {
  const phone = digits(mobile);
  if (!phone) return null;
  return (
    <div className="ui-actions">
      <a className="shop-secondary" href={`tel:+91${phone}`}>
        <Phone size={15} /> Call {phone}
      </a>
      {customerId && (
        <CustomerMessageActions
          label="SMS"
          message={{ phone, customer_id: customerId, customer_name: name, source: 'customer' }}
        />
      )}
    </div>
  );
}

export default function RecordDrawer() {
  const entity = useUIStore((s) => s.entity);
  const close = useUIStore((s) => s.closeEntity);
  if (!entity) return null;
  const Panel = {
    invoice: InvoicePanel,
    customer: CustomerPanel,
    plan: PlanPanel,
    serial: SerialPanel,
    product: ProductPanel,
  }[entity.kind];
  return <Panel key={entity.kind + entity.id} id={entity.id} onClose={close} />;
}

function NotFound({ what, onClose, loading }: { what: string; onClose: () => void; loading: boolean }) {
  return (
    <Drawer title={loading ? 'Loading…' : `${what} not found`} onClose={onClose}>
      {loading ? <Skeleton rows={6} /> : <EmptyState title={`This ${what.toLowerCase()} may have been deleted.`} />}
    </Drawer>
  );
}

// ---------------------------------------------------------------- Invoice
function InvoicePanel({ id, onClose }: { id: string; onClose: () => void }) {
  const { invoices, customers, emis, payments, serials, loading } = useShopData([
    'invoices',
    'customers',
    'emis',
    'payments',
    'serials',
  ]);
  const invoice = invoices.find((i) => i.id === id || i.number === id);
  const [receipts, setReceipts] = useState<any[]>([]);
  const [preview, setPreview] = useState(false);
  useEffect(() => {
    if (!invoice?.id) return;
    let live = true;
    documentAPI
      .getInvoicePayments(invoice.id)
      .then((r) => live && setReceipts(r.data || []))
      .catch(() => live && setReceipts([]));
    return () => {
      live = false;
    };
  }, [invoice?.id, invoice?.paid_amount]);
  if (!invoice) return <NotFound what="Invoice" onClose={onClose} loading={loading} />;
  const customer = customers.find((c) => c.id === invoice.customer_id);
  const plan = emis.find((e) => e.id === invoice.installment_plan_id);
  const status = invoiceStatus(invoice);
  const serialOf = (s: string) => serials.find((u) => u.serial.toLowerCase() === s.toLowerCase());
  return (
    <Drawer
      title={
        <>
          {invoice.number} <Badge tone={status.tone}>{status.label}</Badge> {plan && <AutoPayBadge plan={plan} />}
        </>
      }
      subtitle={`${formatDate(invoice.issue_date)} · ${invoice.sale_type === 'installment' ? 'Installment sale' : invoice.sale_type === 'credit' ? 'Credit sale' : invoice.sale_type === 'bajaj' ? 'Bajaj Finance' : 'Sale'}`}
      onClose={onClose}
    >
      {preview && <Preview kind="invoices" id={invoice.id} number={invoice.number} onClose={() => setPreview(false)} />}
      <section className="ui-section">
        <div className="ui-kv">
          <div>
            <span>Customer</span>
            <strong>
              <EntityLink kind="customer" id={invoice.customer_id}>
                {invoice.customer_name || 'Walk-in customer'}
              </EntityLink>
            </strong>
          </div>
          <div>
            <span>Mobile</span>
            <strong>{invoice.customer_mobile || customer?.mobile || '—'}</strong>
          </div>
          {invoice.salesperson && (
            <div>
              <span>Salesperson</span>
              <strong>{invoice.salesperson}</strong>
            </div>
          )}
        </div>
        <div className="ui-figures mt-3">
          <Figure label="Total" value={money(invoice.total)} />
          <Figure label="Received" value={money(invoice.paid_amount)} tone="good" />
          <Figure
            label="Balance"
            value={money(invoice.remaining_amount)}
            tone={Number(invoice.remaining_amount) > 0 ? 'warn' : undefined}
          />
        </div>
        <div className="ui-actions mt-3">
          <button className="shop-secondary" onClick={() => setPreview(true)}>
            <Printer size={15} /> View / Print
          </button>
          <CustomerMessageActions
            message={documentMessage(invoice, customers)}
            document={{ kind: 'invoices', id: invoice.id, number: invoice.number }}
          />
        </div>
      </section>

      {plan && <RazorpayPanel plan={plan} customer={customer} onChanged={reloadAll} />}
      {plan && (
        <section className="ui-section">
          <h3>
            Installments
            <span className="ui-section-action">
              <EntityLink kind="plan" id={plan.id}>
                Open plan
              </EntityLink>
            </span>
          </h3>
          <InstallmentSchedule
            plan={plan}
            payments={payments}
            emis={emis}
            customer={customer}
            onChanged={reloadAll}
            compact
          />
        </section>
      )}

      <section className="ui-section">
        <h3>Items</h3>
        <div className="ui-rows">
          {(invoice.lines || []).map((line, i) => {
            const months = Number(line.warranty_months) || 0;
            const ends = warrantyEnd(invoice.issue_date, months);
            const list = [
              ...(line.serials || []),
              ...(line.serial_number
                ? String(line.serial_number)
                    .split(/[,\s]+/)
                    .filter(Boolean)
                : []),
            ];
            return (
              <div className="ui-row" key={line.id || i}>
                <div className="ui-row-main">
                  <strong>
                    <EntityLink kind="product" id={line.product_id}>
                      {line.description}
                    </EntityLink>
                  </strong>
                  <small>
                    {line.quantity} × {money(line.rate)}
                    {line.model_number ? ` · Model ${line.model_number}` : ''}
                  </small>
                  {list.length > 0 && (
                    <small>
                      Serial{list.length > 1 ? 's' : ''}:{' '}
                      {[...new Set(list)].map((s, k) => (
                        <span key={s}>
                          {k > 0 && ', '}
                          <EntityLink kind="serial" id={serialOf(s)?.serial || s}>
                            {s}
                          </EntityLink>
                        </span>
                      ))}
                    </small>
                  )}
                </div>
                <div className="ui-row-end">
                  <strong>{money(line.line_total)}</strong>
                  {ends && (
                    <Badge tone={ends < today() ? 'muted' : 'good'}>
                      Warranty {ends < today() ? 'ended' : 'till'} {formatDate(ends)}
                    </Badge>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {receipts.length > 0 && (
        <section className="ui-section">
          <h3>Money received</h3>
          <div className="ui-rows">
            {receipts.map((r) => (
              <div className="ui-row" key={r.id}>
                <Receipt size={16} className="text-gray-400 shrink-0" />
                <div className="ui-row-main">
                  <strong>{money(r.amount)}</strong>
                  <small>
                    {formatDate(r.payment_date)} · {r.mode || 'Cash'}
                    {r.notes ? ` · ${r.notes}` : ''}
                  </small>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
      {invoice.notes && (
        <section className="ui-section">
          <h3>Notes</h3>
          <p className="whitespace-pre-wrap text-sm">{invoice.notes}</p>
        </section>
      )}
    </Drawer>
  );
}

// ---------------------------------------------------------------- Customer 360
function CustomerPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const { customers, invoices, emis, payments, repairs, loading } = useShopData([
    'customers',
    'invoices',
    'emis',
    'payments',
    'repairs',
  ]);
  const setCurrentPage = useUIStore((s) => s.setCurrentPage);
  const customer = customers.find((c) => c.id === id);
  const phone = digits(customer?.mobile);
  const data = useMemo(() => {
    if (!customer) return null;
    const bills = invoices
      .filter((i) => i.customer_id === customer.id && !i.deleted_at)
      .sort((a, b) => String(b.issue_date).localeCompare(String(a.issue_date)));
    const plans = emis.filter((e) => e.customer_id === customer.id);
    const statuses = plans.map((p) => ({ plan: p, status: planStatus(p, payments) }));
    const khata = bills
      .filter((b) => !b.returned_at && !b.installment_plan_id && b.sale_type !== 'bajaj')
      .reduce((n, b) => n + Number(b.remaining_amount || 0), 0);
    const warranty = bills.flatMap((b) =>
      (b.lines || [])
        .filter((l) => Number(l.warranty_months) > 0)
        .map((l) => ({ bill: b, line: l, ends: warrantyEnd(b.issue_date, Number(l.warranty_months)) }))
        .filter((w) => w.ends >= today()),
    );
    const jobs = repairs.filter((r) => r.customer_id === customer.id || (phone && digits(r.mobile) === phone));
    return {
      bills,
      statuses,
      khata,
      warranty,
      jobs,
      spent: bills
        .filter((b) => !b.returned_at)
        .reduce((n, b) => n + Number(b.total || 0) - Number(b.returned_total || 0), 0),
      emiDue: statuses.reduce((n, s) => n + s.status.remaining, 0),
      overdue: statuses.reduce((n, s) => n + s.status.overdue.amount, 0),
    };
  }, [customer, invoices, emis, payments, repairs, phone]);
  if (!customer || !data) return <NotFound what="Customer" onClose={onClose} loading={loading} />;
  return (
    <Drawer
      title={customer.name}
      subtitle={[customer.mobile, customer.city || customer.address].filter(Boolean).join(' · ')}
      onClose={onClose}
    >
      <section className="ui-section">
        <div className="ui-figures">
          <Figure label="Bought" value={money(data.spent)} />
          <Figure label="Khata due" value={money(data.khata)} tone={data.khata > 0 ? 'warn' : undefined} />
          <Figure label="EMI remaining" value={money(data.emiDue)} />
          <Figure label="Overdue EMI" value={money(data.overdue)} tone={data.overdue > 0 ? 'bad' : undefined} />
        </div>
        <p className="mt-2 text-sm text-gray-600">
          Total owed: <strong>{money(data.khata + data.emiDue)}</strong>
          {customer.address ? ` · ${customer.address}` : ''}
        </p>
        <div className="mt-3 grid gap-2">
          <ContactActions name={customer.name} mobile={customer.mobile} customerId={customer.id} />
          <div className="ui-actions">
            <button
              className="shop-primary"
              onClick={() => setCurrentPage('billing', { new: 'invoice', customer: customer.id })}
            >
              <Receipt size={15} /> New bill
            </button>
            <button
              className="shop-secondary"
              onClick={() => setCurrentPage('repairs', { new: 'repair', customer: customer.id })}
            >
              <Wrench size={15} /> New repair job
            </button>
          </div>
        </div>
      </section>

      {data.statuses.length > 0 && (
        <section className="ui-section">
          <h3>Installment plans</h3>
          <div className="ui-rows">
            {data.statuses.map(({ plan, status }) => (
              <div className="ui-row" key={plan.id}>
                <div className="ui-row-main">
                  <strong>
                    <EntityLink kind="plan" id={plan.id}>
                      {plan.product_name}
                    </EntityLink>
                  </strong>
                  <small>
                    {status.paidCount}/{status.count} paid · {money(status.remaining)} left
                    {status.next ? ` · next ${formatDate(status.next.payment_date)}` : ''}
                    {plan.invoice_id && (
                      <>
                        {' · '}
                        <EntityLink kind="invoice" id={plan.invoice_id}>
                          invoice
                        </EntityLink>
                      </>
                    )}
                  </small>
                </div>
                <Badge tone={BUCKET_TONE[status.bucket]}>
                  {status.bucket === 'overdue' ? `${status.overdue.days}d overdue` : BUCKET_LABEL[status.bucket]}
                </Badge>
              </div>
            ))}
          </div>
        </section>
      )}

      <VisitList customerId={customer.id} />

      <section className="ui-section">
        <h3>Bills ({data.bills.length})</h3>
        {data.bills.length ? (
          <div className="ui-rows">
            {data.bills.slice(0, 30).map((b) => {
              const s = invoiceStatus(b);
              return (
                <div className="ui-row" key={b.id}>
                  <div className="ui-row-main">
                    <strong>
                      <EntityLink kind="invoice" id={b.id}>
                        {b.number}
                      </EntityLink>
                    </strong>
                    <small>
                      {formatDate(b.issue_date)} ·{' '}
                      {(b.lines || [])
                        .map((l) => l.description)
                        .join(', ')
                        .slice(0, 80)}
                    </small>
                  </div>
                  <div className="ui-row-end">
                    <strong>{money(b.total)}</strong>
                    <Badge tone={s.tone}>{s.label}</Badge>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <EmptyState title="No bills yet" />
        )}
      </section>

      {data.warranty.length > 0 && (
        <section className="ui-section">
          <h3>Under warranty</h3>
          <div className="ui-rows">
            {data.warranty.map((w, i) => (
              <div className="ui-row" key={i}>
                <div className="ui-row-main">
                  <strong>{w.line.description}</strong>
                  <small>
                    <EntityLink kind="invoice" id={w.bill.id}>
                      {w.bill.number}
                    </EntityLink>
                    {(w.line.serials || []).length || w.line.serial_number ? ' · ' : ''}
                    {[...(w.line.serials || []), ...(w.line.serial_number ? [w.line.serial_number] : [])].map(
                      (s, k) => (
                        <span key={s}>
                          {k > 0 && ', '}
                          <EntityLink kind="serial" id={s}>
                            {s}
                          </EntityLink>
                        </span>
                      ),
                    )}
                  </small>
                </div>
                <Badge tone="good">till {formatDate(w.ends)}</Badge>
              </div>
            ))}
          </div>
        </section>
      )}

      {data.jobs.length > 0 && (
        <section className="ui-section">
          <h3>Repairs</h3>
          <div className="ui-rows">
            {data.jobs.map((r) => (
              <div className="ui-row" key={r.id}>
                <div className="ui-row-main">
                  <strong>
                    {r.device} · {r.number}
                  </strong>
                  <small>
                    {formatDate(r.date)} · {r.issue}
                    {r.serial_number && (
                      <>
                        {' · '}
                        <EntityLink kind="serial" id={r.serial_number}>
                          {r.serial_number}
                        </EntityLink>
                      </>
                    )}
                  </small>
                </div>
                <Badge
                  tone={
                    r.status === 'Delivered'
                      ? 'good'
                      : r.status === 'Cancelled'
                        ? 'muted'
                        : r.status === 'Ready'
                          ? 'info'
                          : 'warn'
                  }
                >
                  {r.status}
                </Badge>
              </div>
            ))}
          </div>
        </section>
      )}
    </Drawer>
  );
}

// ---------------------------------------------------------------- Plan
function PlanPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const { emis, payments, customers, loading } = useShopData(['emis', 'payments', 'customers']);
  const plan = emis.find((e) => e.id === id);
  if (!plan) return <NotFound what="Installment plan" onClose={onClose} loading={loading} />;
  return (
    <PlanBody
      plan={plan}
      emis={emis}
      payments={payments}
      customer={customers.find((c) => c.id === plan.customer_id)}
      onClose={onClose}
    />
  );
}

function PlanBody({
  plan,
  emis,
  payments,
  customer,
  onClose,
}: {
  plan: EMI;
  emis: EMI[];
  payments: Payment[];
  customer?: Customer;
  onClose: () => void;
}) {
  const status = planStatus(plan, payments);
  const events = useMemo(() => buildInstallmentEvents([plan], payments).slice(0, 40), [plan, payments]);
  return (
    <Drawer
      title={
        <>
          {plan.product_name} <Badge tone={BUCKET_TONE[status.bucket]}>{BUCKET_LABEL[status.bucket]}</Badge>
        </>
      }
      subtitle={`${money(plan.emi_amount)} × ${plan.total_emis} · started ${formatDate(plan.emi_start_date)}`}
      onClose={onClose}
    >
      <section className="ui-section">
        <div className="ui-kv">
          <div>
            <span>Customer</span>
            <strong>
              <EntityLink kind="customer" id={plan.customer_id}>
                {plan.customer_name}
              </EntityLink>
            </strong>
          </div>
          <div>
            <span>Invoice</span>
            <strong>
              {plan.invoice_id ? (
                <EntityLink kind="invoice" id={plan.invoice_id}>
                  Open invoice
                </EntityLink>
              ) : (
                'Plan without invoice'
              )}
            </strong>
          </div>
          <div>
            <span>Financed</span>
            <strong>{money(plan.amount)}</strong>
          </div>
        </div>
        <div className="mt-3">
          <ContactActions name={plan.customer_name} mobile={customer?.mobile} customerId={plan.customer_id} />
        </div>
        {plan.notes && <p className="mt-3 whitespace-pre-wrap rounded bg-amber-50 p-2 text-sm">{plan.notes}</p>}
      </section>
      <section className="ui-section">
        <h3>Installments</h3>
        <InstallmentSchedule plan={plan} payments={payments} emis={emis} customer={customer} onChanged={reloadAll} />
      </section>
      <RazorpayPanel plan={plan} customer={customer} onChanged={reloadAll} />
      <VisitList customerId={plan.customer_id} emiId={plan.id} />
      <section className="ui-section">
        <h3>History</h3>
        <InstallmentTimeline events={events} empty="No history for this plan yet." />
      </section>
    </Drawer>
  );
}

// ---------------------------------------------------------------- Serial
function SerialPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const { serials, invoices, repairs, suppliers, products, loading } = useShopData([
    'serials',
    'invoices',
    'repairs',
    'suppliers',
    'products',
  ]);
  const setCurrentPage = useUIStore((s) => s.setCurrentPage);
  const key = id.trim().toLowerCase();
  const unit: SerialUnit | undefined = serials.find((u) => u.serial.toLowerCase() === key);
  const sale = useMemo(() => findSerialSale(invoices, key), [invoices, key]);
  const jobs = repairs.filter((r) => String(r.serial_number || '').toLowerCase() === key);
  const returns = suppliers.flatMap((s: any) =>
    (s.returns || [])
      .filter((r: any) => String(r.serial || '').toLowerCase() === key)
      .map((r: any) => ({ ...r, supplier: s.name })),
  );
  const product = products.find((p) => p.id === (unit?.product_id || sale?.line.product_id));
  if (loading && !unit && !sale) return <NotFound what="Serial" onClose={onClose} loading />;
  const ends = saleWarrantyEnd(sale);
  const steps: Array<{ when?: string; title: ReactNode; detail?: ReactNode; tone: Tone }> = [];
  if (unit?.received_date || unit?.purchase_reference || unit?.supplier)
    steps.push({
      when: unit.received_date,
      title: `Received from ${unit.supplier || 'supplier'}`,
      detail: unit.purchase_reference ? `Purchase bill ${unit.purchase_reference}` : undefined,
      tone: 'muted',
    });
  if (sale)
    steps.push({
      when: sale.invoice.issue_date,
      title: (
        <>
          Sold on{' '}
          <EntityLink kind="invoice" id={sale.invoice.id}>
            {sale.invoice.number}
          </EntityLink>{' '}
          to{' '}
          <EntityLink kind="customer" id={sale.invoice.customer_id}>
            {sale.invoice.customer_name || 'walk-in customer'}
          </EntityLink>
        </>
      ),
      detail: sale.invoice.returned_at ? 'Bill returned' : undefined,
      tone: 'info',
    });
  if (ends)
    steps.push({
      when: ends,
      title: ends < today() ? 'Warranty ended' : 'Warranty ends',
      tone: ends < today() ? 'muted' : 'good',
    });
  for (const r of jobs)
    steps.push({
      when: r.date,
      title: `Repair ${r.number}: ${r.issue}`,
      detail: `${r.status}${r.warranty ? ' · under warranty' : ''}`,
      tone: 'warn',
    });
  for (const r of returns)
    steps.push({ when: r.date, title: `Sent to ${r.supplier} (${r.reason})`, detail: r.status, tone: 'warn' });
  steps.sort((a, b) => String(a.when || '').localeCompare(String(b.when || '')));
  return (
    <Drawer
      title={`Serial ${unit?.serial || id}`}
      subtitle={product?.name || sale?.line.description || unit?.product_name || ''}
      onClose={onClose}
    >
      <section className="ui-section">
        <div className="ui-kv">
          <div>
            <span>Status</span>
            <strong>
              {unit ? (unit.status === 'sold' ? 'Sold' : 'In stock') : sale ? 'Sold' : 'Not in stock records'}
            </strong>
          </div>
          <div>
            <span>Product</span>
            <strong>
              <EntityLink kind="product" id={product?.id}>
                {product?.name || sale?.line.description || '—'}
              </EntityLink>
            </strong>
          </div>
          <div>
            <span>Warranty</span>
            <strong>
              {ends ? `${ends < today() ? 'Ended' : 'Till'} ${formatDate(ends)}` : sale ? 'None on the bill' : '—'}
            </strong>
          </div>
        </div>
        <div className="ui-actions mt-3">
          <button
            className="shop-secondary"
            onClick={() =>
              setCurrentPage('repairs', {
                new: 'repair',
                serial: unit?.serial || id,
                ...(sale?.invoice.customer_id ? { customer: sale.invoice.customer_id } : {}),
                device: product?.name || sale?.line.description || '',
                warranty: ends && ends >= today() ? '1' : '0',
              })
            }
          >
            <Wrench size={15} /> Start repair job
          </button>
        </div>
      </section>
      <section className="ui-section">
        <h3>Story</h3>
        {steps.length ? (
          <div className="ui-rows">
            {steps.map((s, i) => (
              <div className="ui-row" key={i}>
                <Badge tone={s.tone}>{s.when ? formatDate(s.when) : '—'}</Badge>
                <div className="ui-row-main">
                  <strong>{s.title}</strong>
                  {s.detail && <small>{s.detail}</small>}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState title="No records mention this serial yet." />
        )}
      </section>
    </Drawer>
  );
}

// ---------------------------------------------------------------- Product
function ProductPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const { products, serials, invoices, loading } = useShopData(['products', 'serials', 'invoices']);
  const product = products.find((p) => p.id === id);
  const sales = useMemo(
    () =>
      invoices
        .filter((i) => !i.deleted_at)
        .flatMap((i) => (i.lines || []).filter((l) => l.product_id === id).map((l) => ({ invoice: i, line: l })))
        .sort((a, b) => String(b.invoice.issue_date).localeCompare(String(a.invoice.issue_date))),
    [invoices, id],
  );
  if (!product) return <NotFound what="Product" onClose={onClose} loading={loading} />;
  const inStock = serials.filter((u) => u.product_id === id && u.status === 'in_stock');
  const stock = Number(product.stock || 0);
  return (
    <Drawer
      title={product.name}
      subtitle={[product.brand, product.category, product.model_number].filter(Boolean).join(' · ')}
      onClose={onClose}
    >
      <section className="ui-section">
        <div className="ui-figures">
          <Figure label="Price" value={money(product.price)} />
          <Figure label="In stock" value={stock} tone={stock <= 0 ? 'bad' : stock <= 2 ? 'warn' : 'good'} />
          <Figure label="Sold (bills)" value={sales.reduce((n, s) => n + Number(s.line.quantity || 0), 0)} />
        </div>
      </section>
      {inStock.length > 0 && (
        <section className="ui-section">
          <h3>Serials in stock ({inStock.length})</h3>
          <div className="flex flex-wrap gap-2">
            {inStock.map((u) => (
              <EntityLink key={u.id} kind="serial" id={u.serial}>
                {u.serial}
              </EntityLink>
            ))}
          </div>
        </section>
      )}
      <section className="ui-section">
        <h3>Recent sales</h3>
        {sales.length ? (
          <div className="ui-rows">
            {sales.slice(0, 20).map(({ invoice, line }, i) => (
              <div className="ui-row" key={invoice.id + i}>
                <div className="ui-row-main">
                  <strong>
                    <EntityLink kind="invoice" id={invoice.id}>
                      {invoice.number}
                    </EntityLink>{' '}
                    ·{' '}
                    <EntityLink kind="customer" id={invoice.customer_id}>
                      {invoice.customer_name || 'Walk-in'}
                    </EntityLink>
                  </strong>
                  <small>
                    {formatDate(invoice.issue_date)} · {line.quantity} × {money(line.rate)}
                  </small>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState title="Not sold yet" />
        )}
      </section>
    </Drawer>
  );
}
