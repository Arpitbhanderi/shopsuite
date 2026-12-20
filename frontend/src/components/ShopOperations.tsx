import { formatDate } from '../utils';
import ActionMenu from './ActionMenu';
import { useRefreshKey } from '../services/liveRefresh';
import GstProfitReports from './GstProfitReports';
import { smartFilter } from '../services/smartSearch';
import SendSmsOption from './SendSmsOption';
import { sendCustomerSms } from '../services/sendSms';
import { CustomerMessageActions } from './CustomerMessageActions';
import { repairMessage, documentMessage } from '../services/customerMessages';
import NumberInput from './NumberInput';
import api from '../services/api';
import { documentTotals } from '../services/tax';
import SearchSelect from './SearchSelect';
import { saveDownload } from '../services/download';
import BillScanner from './BillScanner';
import { useEffect, useMemo, useState } from 'react';
import { documentAPI, shopAPI } from '../services/api';
import { Empty, Field, Modal, Stat, errorText, money, today } from './ShopUI';
import { Notice } from './ShopUI';
import { useUIStore } from '../store/index';
import { useAccess, canOpen } from '../services/access';
import { ChevronRight, ScanLine } from 'lucide-react';
import { dayKey, planStatus } from '../domain/installments';
import { receivedOn } from '../services/installmentHistory';
import { useShopData } from '../data/shopData';
import { findSerialSale, saleWarrantyEnd } from '../domain/serials';
import { EntityLink, Skeleton } from '../ui';

/** Today: what needs the shopkeeper first, then how the day is going. */
export function ShopOverview() {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState('');
  const { setCurrentPage } = useUIStore();
  const { staff } = useAccess();
  const allowed = (page: string) => !staff || canOpen(staff.role, page);
  // Scanning saves a purchase, so it follows the Purchases page's access.
  const canScan = allowed('purchases');
  const scan = () => setCurrentPage('purchases', { scan: '1' });
  const refresh = useRefreshKey();
  const plans = useShopData(['emis', 'payments', 'visits']);
  const loadOverview = () => {
    setError('');
    shopAPI
      .overview()
      .then((r) => setData(r.data))
      .catch((e) => setError(errorText(e)));
  };
  useEffect(loadOverview, [refresh]);
  const now = new Date();
  const todayKey = dayKey(now);
  const installments = useMemo(() => {
    const byPlan = new Map<string, any[]>();
    for (const p of plans.payments) byPlan.set(p.emi_id, [...(byPlan.get(p.emi_id) || []), p]);
    let overdue = 0,
      overdueAmount = 0,
      dueToday = 0,
      dueTodayAmount = 0,
      collectedToday = 0;
    for (const plan of plans.emis) {
      const status = planStatus(plan, byPlan.get(plan.id) || [], now);
      if (status.overdue.count) {
        overdue++;
        overdueAmount += status.overdue.amount;
      } else if (status.dueToday.length) {
        dueToday++;
        dueTodayAmount += status.dueToday.reduce((n, p) => n + Number(p.amount || 0), 0);
      }
    }
    for (const p of plans.payments)
      if (p.status === 'Done' && receivedOn(p) === todayKey) collectedToday += Number(p.amount || 0);
    const visitsToday = plans.visits.filter((v) => v.status === 'Planned' && v.planned_date <= todayKey).length;
    return { overdue, overdueAmount, dueToday, dueTodayAmount, collectedToday, visitsToday };
  }, [plans.emis, plans.payments, plans.visits, todayKey]);

  const needs: Array<{ key: string; page: any; params?: Record<string, string>; count: number; title: string; detail: string; tone: 'bad' | 'warn' | 'muted' }> = [];
  if (allowed('collections') && installments.overdue)
    needs.push({ key: 'emi-overdue', page: 'collections', count: installments.overdue, title: `${installments.overdue} installment ${installments.overdue === 1 ? 'plan is' : 'plans are'} overdue`, detail: `${money(installments.overdueAmount)} late. Oldest first in Collect.`, tone: 'bad' });
  if (allowed('collections') && installments.dueToday)
    needs.push({ key: 'emi-today', page: 'collections', params: { tab: 'today' }, count: installments.dueToday, title: `${installments.dueToday} ${installments.dueToday === 1 ? 'installment is' : 'installments are'} due today`, detail: `${money(installments.dueTodayAmount)} to collect today.`, tone: 'warn' });
  if (allowed('visits') && installments.visitsToday)
    needs.push({ key: 'visits', page: 'visits', count: installments.visitsToday, title: `${installments.visitsToday} ${installments.visitsToday === 1 ? 'visit is' : 'visits are'} planned for today or earlier`, detail: 'Record how each one went.', tone: 'warn' });
  if (data && allowed('credit') && data.overdue.length)
    needs.push({ key: 'khata', page: 'credit', count: data.overdue.length, title: `${data.overdue.length} ${data.overdue.length === 1 ? 'bill is' : 'bills are'} past the due date`, detail: `${money(data.overdue.reduce((n: number, i: any) => n + Number(i.remaining_amount || 0), 0))} still owed on them.`, tone: 'bad' });
  if (data && allowed('inventory') && data.low_stock.length)
    needs.push({ key: 'stock', page: 'inventory', count: data.low_stock.length, title: `${data.low_stock.length} ${data.low_stock.length === 1 ? 'product is' : 'products are'} low on stock`, detail: data.low_stock.slice(0, 3).map((p: any) => p.name).join(', ') + (data.low_stock.length > 3 ? ', and more' : ''), tone: 'warn' });
  if (data && allowed('repairs') && data.repairs_open)
    needs.push({ key: 'repairs', page: 'repairs', count: data.repairs_open, title: `${data.repairs_open} repair ${data.repairs_open === 1 ? 'job is' : 'jobs are'} open`, detail: 'Waiting for parts, repair or pickup.', tone: 'muted' });

  return (
    <main className="shop-page today-page">
      <header className="shop-page-header">
        <div>
          <h1>{now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</h1>
          <p>What needs you first, then how the day is going.</p>
        </div>
        <div className="shop-actions">
          {canScan && (
            <button className="shop-secondary" onClick={scan}>
              <ScanLine size={17} /> Scan supplier bill
            </button>
          )}
        </div>
      </header>
      {(error || plans.error) && (
        <div role="alert" className="ui-alert">
          <span>
            {error ? `Today's figures could not load: ${error}` : `Installments could not load: ${plans.error}`}. Check the connection, then try again.
          </span>
          <button
            className="shop-secondary"
            onClick={() => {
              if (error) loadOverview();
              if (plans.error) void plans.reload();
            }}
          >
            Try again
          </button>
        </div>
      )}
      {!data || plans.loading ? (
        error ? null : <Skeleton rows={6} />
      ) : (
        <>
          <section className="today-needs" aria-label="Needs you">
            {needs.length ? (
              needs.map((n) => (
                <button key={n.key} className={`today-need ui-${n.tone}`} onClick={() => setCurrentPage(n.page, n.params || {})}>
                  <span className="today-need-count">{n.count}</span>
                  <span className="today-need-text">
                    <strong>{n.title}</strong>
                    <small>{n.detail}</small>
                  </span>
                  <ChevronRight size={18} aria-hidden="true" />
                </button>
              ))
            ) : plans.error ? (
              <p className="today-clear is-unknown">Installments did not load, so this list may be missing late or due installments.</p>
            ) : (
              <p className="today-clear">Nothing is waiting on you. No overdue installments or bills, no low stock, no open repairs.</p>
            )}
          </section>
          <div className="shop-stats">
            <Stat label="Sold today" value={money(data.sales_today)} hint={`${money(data.collected_today || 0)} paid on today's bills`} />
            {allowed('collections') && <Stat label="Installments collected today" value={money(installments.collectedToday)} />}
            <Stat label="Owed to the shop" value={money(data.outstanding)} hint="Bills and khata, not installments" />
            {allowed('inventory') && <Stat label="Stock at cost" value={money(data.stock_value)} />}
          </div>
          <section className="shop-card">
            <div className="shop-toolbar">
              <h2>Latest bills</h2>
              <button onClick={() => setCurrentPage('billing')}>All bills</button>
            </div>
            <table className="shop-table phone-recent">
              <thead>
                <tr>
                  <th>Bill</th>
                  <th>Customer</th>
                  <th className="num">Total</th>
                  <th className="num">Still due</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {data.recent_invoices.map((i: any) => (
                  <tr key={i.id}>
                    <td>
                      <EntityLink kind="invoice" id={i.id}>
                        {i.number}
                      </EntityLink>
                      <small>{formatDate(i.issue_date)}</small>
                    </td>
                    <td>{i.customer_name || 'Walk-in customer'}</td>
                    <td className="num">{money(i.total)}</td>
                    <td className={`num ${Number(i.remaining_amount) > 0 ? 'is-due' : 'is-paid'}`}>
                      {Number(i.remaining_amount) > 0 ? money(i.remaining_amount) : 'Paid'}
                    </td>
                    <td>
                      <ActionMenu label={i.number}>
                        <CustomerMessageActions
                          message={documentMessage(i)}
                          document={{ kind: 'invoices', id: i.id, number: i.number }}
                        />
                      </ActionMenu>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!data.recent_invoices.length && <Empty>No bills yet. Press New bill to make the first one.</Empty>}
          </section>
          <div className="shop-two-col">
            <section className="shop-card">
              <div className="shop-toolbar">
                <h2>Low on stock</h2>
                <button onClick={() => setCurrentPage('inventory')}>All products</button>
              </div>
              {data.low_stock.slice(0, 6).map((p: any) => (
                <div className="shop-history" key={p.id}>
                  <EntityLink kind="product" id={p.id}>
                    {p.name}
                  </EntityLink>
                  <span className="shop-badge warning">
                    {p.stock} {p.unit || 'Nos'} left
                  </span>
                </div>
              ))}
              {!data.low_stock.length && <Empty>Every product is above its low-stock level.</Empty>}
            </section>
            <section className="shop-card">
              <div className="shop-toolbar">
                <h2>Bills past due</h2>
                <button onClick={() => setCurrentPage('credit')}>Open khata</button>
              </div>
              {data.overdue.slice(0, 6).map((i: any) => (
                <div className="shop-history" key={i.id}>
                  <span>
                    <EntityLink kind="customer" id={i.customer_id}>
                      {i.customer_name}
                    </EntityLink>
                    <small>
                      <EntityLink kind="invoice" id={i.id}>
                        {i.number}
                      </EntityLink>
                      , due {formatDate(i.due_date)}
                    </small>
                  </span>
                  <strong>{money(i.remaining_amount)}</strong>
                </div>
              ))}
              {!data.overdue.length && <Empty>No bill is past its due date.</Empty>}
            </section>
          </div>
        </>
      )}
    </main>
  );
}
export function StockPurchases() {
  const [products, setProducts] = useState<any[]>([]),
    [purchases, setPurchases] = useState<any[]>([]),
    [moves, setMoves] = useState<any[]>([]),
    [draft, setDraft] = useState<any>(null),
    [adjust, setAdjust] = useState<any>(null),
    [scanning, setScanning] = useState(false),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false);
  // "Scan bill / challan" on the overview opens this page with the scanner already open.
  const { pageParams, setCurrentPage } = useUIStore();
  useEffect(() => {
    if (pageParams.scan !== '1') return;
    setScanning(true);
    setCurrentPage('purchases');
  }, [pageParams.scan, setCurrentPage]);
  const load = async () => {
    try {
      const [p, b, m] = await Promise.all([documentAPI.getProducts(), shopAPI.purchases(), shopAPI.movements()]);
      setProducts(p.data);
      setPurchases(b.data);
      setMoves(m.data);
    } catch (e) {
      setNotice(errorText(e));
    }
  };
  const refresh = useRefreshKey();
  useEffect(() => {
    void load();
  }, [refresh]);
  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
      await load();
    } catch (e) {
      setNotice(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const linePatch = (i: number, u: any) =>
    setDraft({ ...draft, lines: draft.lines.map((l: any, j: number) => (i === j ? { ...l, ...u } : l)) });
  return (
    <main className="shop-page">
      <header className="shop-page-header">
        <div>
          <p className="shop-eyebrow">ShopSuite / Stock</p>
          <h1>Purchases & stock in</h1>
          <p>Record supplier deliveries and stock corrections with a movement history.</p>
        </div>
        <div className="shop-actions">
          <button
            className="shop-secondary"
            onClick={() => setAdjust({ product_id: '', quantity: 0, reason: '', reference: '' })}
          >
            Adjust stock
          </button>
          <button className="shop-primary" onClick={() => setScanning(true)}>
            <ScanLine size={17} /> Scan bill / challan
          </button>
          <button
            className="shop-primary"
            onClick={() =>
              setDraft({
                supplier: '',
                reference: '',
                date: today(),
                lines: [{ product_id: '', quantity: 1, cost_price: 0, price_includes_gst: true }],
              })
            }
          >
            + New purchase
          </button>
        </div>
      </header>
      {notice && <Notice message={notice} onDismiss={() => setNotice('')} />}
      <div className="shop-stats">
        <Stat label="Purchases recorded" value={purchases.length} />
        <Stat label="Purchase value" value={money(purchases.reduce((n, p) => n + p.total, 0))} />
        <Stat label="Stock movements" value={moves.length} />
      </div>
      <section className="shop-card">
        <div className="shop-toolbar">
          <h2>Supplier purchases</h2>
          <button
            onClick={async () => {
              try {
                const response = await api.get('/reports/export?type=purchases', { responseType: 'blob' });
                await saveDownload(response.data, 'shopsuite-purchases-gst.csv');
              } catch (e) {
                setNotice(errorText(e));
              }
            }}
          >
            Export purchase CSV
          </button>
        </div>
        <table className="shop-table">
          <thead>
            <tr>
              <th>Date / reference</th>
              <th>Supplier</th>
              <th>Items</th>
              <th>Cost</th>
            </tr>
          </thead>
          <tbody>
            {purchases
              .slice()
              .reverse()
              .map((p) => (
                <tr key={p.id}>
                  <td>
                    {formatDate(p.date)}
                    <small>
                      {p.reference || 'No supplier bill number'}
                      {p.document_type === 'challan' ? ' · challan' : ''}
                      {p.scanned ? ' · scanned' : ''}
                    </small>
                  </td>
                  <td>{p.supplier}</td>
                  <td>
                    {p.lines
                      .map(
                        (l: any) => `${products.find((p) => p.id === l.product_id)?.name || 'Product'} × ${l.quantity}`,
                      )
                      .join(', ')}
                  </td>
                  <td>{money(p.total)}</td>
                </tr>
              ))}
          </tbody>
        </table>
        {!purchases.length && <Empty>No purchases yet. Add products first, then record a supplier delivery.</Empty>}
      </section>
      <section className="shop-card">
        <div className="shop-toolbar">
          <h2>Stock movement history</h2>
        </div>
        <table className="shop-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Product</th>
              <th>Change</th>
              <th>Reason / reference</th>
            </tr>
          </thead>
          <tbody>
            {moves
              .slice()
              .reverse()
              .map((m) => (
                <tr key={m.id}>
                  <td>{formatDate(m.date)}</td>
                  <td>{m.product_name}</td>
                  <td>
                    {m.quantity > 0 ? '+' : ''}
                    {m.quantity}
                  </td>
                  <td>
                    {m.reason}
                    <small>{m.reference}</small>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
        {!moves.length && <Empty>Purchases and stock adjustments appear here.</Empty>}
      </section>
      {draft && (
        <Modal title="Record supplier purchase" wide onClose={() => setDraft(null)}>
          <div className="shop-form-grid">
            <Field label="Supplier *">
              <input value={draft.supplier} onChange={(e) => setDraft({ ...draft, supplier: e.target.value })} />
            </Field>
            <Field label="Amount paid now">
              <NumberInput
                type="number"
                min="0"
                step="0.01"
                value={draft.amount_paid || 0}
                onChange={(e) => setDraft({ ...draft, amount_paid: Number(e.target.value) })}
              />
            </Field>
            <Field label="Payment mode">
              <select
                value={draft.payment_mode || 'Cash'}
                onChange={(e) => setDraft({ ...draft, payment_mode: e.target.value })}
              >
                {['Cash', 'UPI', 'Card', 'Bank transfer'].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </Field>
            <Field label="Supplier GSTIN">
              <input
                value={draft.supplier_gstin || ''}
                onChange={(e) => setDraft({ ...draft, supplier_gstin: e.target.value })}
              />
            </Field>
            <Field label="GST type">
              <select
                value={draft.gst_type || 'unspecified'}
                onChange={(e) => setDraft({ ...draft, gst_type: e.target.value })}
              >
                <option value="unspecified">GST - choose split if applicable</option>
                <option value="cgst_sgst">CGST + SGST</option>
                <option value="igst">IGST</option>
              </select>
            </Field>
            <Field label="Supplier bill / reference">
              <input value={draft.reference} onChange={(e) => setDraft({ ...draft, reference: e.target.value })} />
            </Field>
            <Field label="Date">
              <input type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />
            </Field>
          </div>
          <table className="shop-table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Quantity</th>
                <th>Unit purchase cost ₹</th>
                <th>GST</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {draft.lines.map((l: any, i: number) => (
                <tr key={i}>
                  <td>
                    <SearchSelect
                      label={`Purchase product ${i + 1}`}
                      value={l.product_id}
                      onChange={(id) =>
                        linePatch(i, {
                          product_id: id,
                          cost_price: products.find((p) => p.id === id)?.cost_price || 0,
                          gst_rate: products.find((p) => p.id === id)?.gst_rate || 0,
                          hsn_code: products.find((p) => p.id === id)?.hsn_code || '',
                        })
                      }
                      placeholder="Choose product"
                      options={products.map((p) => ({
                        value: p.id,
                        label: p.name,
                        search: `${p.sku || ''} ${p.brand || ''} ${p.model_number || ''}`,
                      }))}
                    />
                  </td>
                  <td>
                    <NumberInput
                      aria-label={`Purchase quantity ${i + 1}`}
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={l.quantity}
                      onChange={(e) => linePatch(i, { quantity: Number(e.target.value) })}
                    />
                  </td>
                  <td>
                    <NumberInput
                      aria-label={`Purchase cost ${i + 1}`}
                      type="number"
                      min="0"
                      step="0.01"
                      value={l.cost_price}
                      onChange={(e) => linePatch(i, { cost_price: Number(e.target.value) })}
                    />
                  </td>
                  <td>
                    <Field label="GST rate (%)">
                      <NumberInput
                        type="number"
                        min="0"
                        max="100"
                        value={l.gst_rate || 0}
                        onChange={(e) => linePatch(i, { gst_rate: Number(e.target.value) })}
                      />
                    </Field>
                    <label className="shop-checkbox">
                      <input
                        type="checkbox"
                        checked={l.price_includes_gst !== false}
                        onChange={(e) => linePatch(i, { price_includes_gst: e.target.checked })}
                      />
                      Cost includes GST
                    </label>
                    <Field label={`Serial numbers (one per line)`}>
                      <textarea
                        aria-label={`Purchase serial numbers ${i + 1}`}
                        rows={2}
                        value={l.serials_text || ''}
                        placeholder="Optional, for TVs, fridges, phones…"
                        onChange={(e) => linePatch(i, { serials_text: e.target.value })}
                      />
                    </Field>
                  </td>
                  <td>
                    <button
                      disabled={draft.lines.length === 1}
                      onClick={() => setDraft({ ...draft, lines: draft.lines.filter((_l: any, j: number) => i !== j) })}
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
            onClick={() =>
              setDraft({
                ...draft,
                lines: [...draft.lines, { product_id: '', quantity: 1, cost_price: 0, price_includes_gst: true }],
              })
            }
          >
            + Add item
          </button>
          <footer className="shop-modal-footer">
            <strong className="mr-auto">
              Total {money(documentTotals(draft.lines.map((l: any) => ({ ...l, rate: l.cost_price }))).total)}
            </strong>
            <button
              className="shop-primary"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await shopAPI.createPurchase({
                    ...draft,
                    lines: draft.lines.map(({ serials_text, ...line }: any) => ({
                      ...line,
                      serials: String(serials_text || '')
                        .split(/[\n,;]+/)
                        .map((x: string) => x.trim())
                        .filter(Boolean),
                    })),
                  });
                  setDraft(null);
                  setNotice('Purchase saved and stock increased.');
                })
              }
            >
              Save & receive stock
            </button>
          </footer>
        </Modal>
      )}
      {scanning && (
        <BillScanner
          products={products}
          purchases={purchases}
          onClose={() => setScanning(false)}
          onSaved={(message) => {
            setScanning(false);
            setNotice(message);
            void load();
          }}
        />
      )}
      {adjust && (
        <Modal title="Adjust stock" onClose={() => setAdjust(null)}>
          <div className="space-y-4">
            <SearchSelect
              label="Product"
              value={adjust.product_id}
              onChange={(id) => setAdjust({ ...adjust, product_id: id })}
              options={products.map((p) => ({
                value: p.id,
                label: `${p.name} - Stock ${p.stock}`,
                search: `${p.sku || ''} ${p.model_number || ''}`,
              }))}
            />
            <Field
              label="Quantity change"
              hint="Positive adds stock; negative removes stock for damage, loss or correction."
            >
              <NumberInput
                type="number"
                step="0.01"
                value={adjust.quantity}
                onChange={(e) => setAdjust({ ...adjust, quantity: Number(e.target.value) })}
              />
            </Field>
            <Field label="Reason *">
              <input value={adjust.reason} onChange={(e) => setAdjust({ ...adjust, reason: e.target.value })} />
            </Field>
            <Field label="Reference">
              <input value={adjust.reference} onChange={(e) => setAdjust({ ...adjust, reference: e.target.value })} />
            </Field>
          </div>
          <footer className="shop-modal-footer">
            <button
              className="shop-primary"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await shopAPI.adjustStock(adjust);
                  setAdjust(null);
                  setNotice('Stock adjustment recorded.');
                })
              }
            >
              Save adjustment
            </button>
          </footer>
        </Modal>
      )}
    </main>
  );
}
export function RepairJobs() {
  const [sendAfterSave, setSendAfterSave] = useState(true);
  const [jobs, setJobs] = useState<any[]>([]),
    [draft, setDraft] = useState<any>(null),
    [notice, setNotice] = useState(''),
    [busy, setBusy] = useState(false),
    [search, setSearch] = useState('');
  const load = () =>
    shopAPI
      .repairs()
      .then((r) => setJobs(r.data))
      .catch((e) => setNotice(errorText(e)));
  const refresh = useRefreshKey();
  useEffect(() => {
    void load();
  }, [refresh]);
  const { customers, invoices } = useShopData(['customers', 'invoices']);
  const { pageParams, setCurrentPage } = useUIStore();
  const blank = (extra: Record<string, unknown> = {}) => ({
    customer_id: '',
    customer_name: '',
    mobile: '',
    device: '',
    serial_number: '',
    issue: '',
    accessories: '',
    warranty: false,
    estimate: 0,
    promised_date: '',
    notes: '',
    status: 'Received',
    ...extra,
  });
  // Opened from a customer or a serial with "new repair job": start the job with what is known.
  useEffect(() => {
    if (pageParams.new !== 'repair') return;
    const c = customers.find((x) => x.id === pageParams.customer);
    if (pageParams.customer && !c && !customers.length) return; // wait for customers to load
    setSendAfterSave(true);
    setDraft(
      blank({
        customer_id: c?.id || '',
        customer_name: c?.name || '',
        mobile: c?.mobile || '',
        serial_number: pageParams.serial || '',
        device: pageParams.device || '',
        warranty: pageParams.warranty === '1',
      }),
    );
    setCurrentPage('repairs');
  }, [pageParams.new, customers.length]);
  // What the serial number says about the sale and warranty, for a new job.
  const sale = draft && !draft.id ? findSerialSale(invoices, String(draft.serial_number || '')) : null;
  const ends = saleWarrantyEnd(sale);
  useEffect(() => {
    if (!sale || draft?.id) return;
    setDraft((d: any) =>
      d && {
        ...d,
        warranty: !!ends && ends >= today(),
        customer_id: d.customer_id || sale.invoice.customer_id || '',
        customer_name: d.customer_name || sale.invoice.customer_name || '',
        mobile: d.mobile || sale.invoice.customer_mobile || '',
        device: d.device || sale.line.description || '',
      },
    );
  }, [sale?.invoice.id, sale?.line.id, ends]);
  return (
    <main className="shop-page">
      <header className="shop-page-header">
        <div>
          <p className="shop-eyebrow">ShopSuite / After-sales</p>
          <h1>Repairs & service jobs</h1>
          <p>Track received devices, serial numbers, warranty jobs and promised delivery dates.</p>
        </div>
        <button
          className="shop-primary"
          onClick={() => {
            setSendAfterSave(true);
            setDraft(blank());
          }}
        >
          + Receive device
        </button>
      </header>
      {notice && <Notice message={notice} onDismiss={() => setNotice('')} />}
      <div className="shop-stats">
        <Stat label="Open jobs" value={jobs.filter((j) => !['Delivered', 'Cancelled'].includes(j.status)).length} />
        <Stat label="Ready to collect" value={jobs.filter((j) => j.status === 'Ready').length} />
        <Stat label="Warranty jobs" value={jobs.filter((j) => j.warranty).length} />
      </div>
      <section className="shop-card">
        <div className="shop-toolbar">
          <input
            className="repair-search"
            aria-label="Search repair jobs"
            placeholder="Search customer, device or serial"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <table className="shop-table">
          <thead>
            <tr>
              <th>Job / customer</th>
              <th>Device / issue</th>
              <th>Status / due</th>
              <th>Estimate</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {smartFilter(
              jobs,
              search,
              (j) =>
                `${j.number || ''} ${j.customer_name} ${j.mobile} ${j.device} ${j.serial_number} ${j.problem || ''}`,
            )
              .slice()
              .reverse()
              .map((j) => (
                <tr key={j.id}>
                  <td>
                    <strong>{j.number}</strong>
                    <small>
                      {j.customer_id ? (
                        <EntityLink kind="customer" id={j.customer_id}>
                          {j.customer_name}
                        </EntityLink>
                      ) : (
                        j.customer_name
                      )}{' '}
                      · {j.mobile}
                    </small>
                  </td>
                  <td>
                    <strong>{j.device}</strong>
                    <small>
                      {j.serial_number ? (
                        <EntityLink kind="serial" id={j.serial_number}>
                          {j.serial_number}
                        </EntityLink>
                      ) : null}{' '}
                      · {j.issue}
                      {j.warranty ? ' · Warranty' : ''}
                    </small>
                  </td>
                  <td>
                    <span className="shop-badge">{j.status}</span>
                    <small>{j.promised_date ? formatDate(j.promised_date) : 'No promised date'}</small>
                  </td>
                  <td>{money(j.estimate)}</td>
                  <td>
                    <ActionMenu label={j.number}>
                      <button
                        onClick={() => {
                          setSendAfterSave(true);
                          setDraft({ ...j });
                        }}
                      >
                        Open / update
                      </button>
                      <CustomerMessageActions
                        message={repairMessage(j)}
                        label={j.status === 'Ready' ? 'SMS ready for collection' : 'SMS job update'}
                      />
                    </ActionMenu>
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
        {!jobs.length && <Empty>No repair jobs yet. Receive a device to create a service job.</Empty>}
      </section>
      {draft && (
        <Modal title={draft.id ? `Service job ${draft.number}` : 'Receive device'} onClose={() => setDraft(null)}>
          <div className="shop-form-grid">
            {[
              ['customer_name', 'Customer name *'],
              ['mobile', 'Mobile'],
              ['device', 'Device / model *'],
              ['serial_number', 'Serial / IMEI'],
              ['issue', 'Reported problem *'],
              ['accessories', 'Accessories received'],
            ].map(([k, l]) => (
              <Field key={k} label={l}>
                <input
                  readOnly={!!draft.id}
                  value={draft[k]}
                  onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
                />
              </Field>
            ))}
            <Field label="Repair estimate (₹)">
              <NumberInput
                type="number"
                min="0"
                value={draft.estimate}
                onChange={(e) => setDraft({ ...draft, estimate: Number(e.target.value) })}
              />
            </Field>
            <Field label="Promised date">
              <input
                type="date"
                value={draft.promised_date}
                onChange={(e) => setDraft({ ...draft, promised_date: e.target.value })}
              />
            </Field>
            <Field label="Status">
              <select
                disabled={!draft.id}
                value={draft.status}
                onChange={(e) => setDraft({ ...draft, status: e.target.value })}
              >
                {['Received', 'Diagnosing', 'Awaiting parts', 'Ready', 'Delivered', 'Cancelled'].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </Field>
            <Field
              label="Warranty job"
              hint={
                sale
                  ? `Sold on ${sale.invoice.number} (${formatDate(sale.invoice.issue_date)}) · ${ends ? (ends >= today() ? 'warranty till ' : 'warranty ended ') + formatDate(ends) : 'no warranty on the bill'}`
                  : !draft.id && String(draft.serial_number || '').trim().length > 3
                    ? 'This serial is not on any bill'
                    : undefined
              }
            >
              <select
                disabled={!!draft.id}
                value={String(draft.warranty)}
                onChange={(e) => setDraft({ ...draft, warranty: e.target.value === 'true' })}
              >
                <option value="false">Paid repair</option>
                <option value="true">Manufacturer warranty</option>
              </select>
            </Field>
          </div>
          <Field label="Technician notes">
            <textarea value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
          </Field>
          <SendSmsOption checked={sendAfterSave} onChange={setSendAfterSave} phone={draft.mobile} busy={busy} />
          <footer className="shop-modal-footer">
            <button
              className="shop-primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const result = draft.id
                    ? await shopAPI.updateRepair(draft.id, draft)
                    : await shopAPI.createRepair(draft);
                  if (sendAfterSave && draft.mobile) void sendCustomerSms(repairMessage(result.data));
                  setDraft(null);
                  await load();
                  setNotice('Service job saved.');
                } catch (e) {
                  setNotice(errorText(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              Save job
            </button>
          </footer>
        </Modal>
      )}
    </main>
  );
}
export function SalesReports() {
  const [returns, setReturns] = useState<any[]>([]);
  const [invoices, setInvoices] = useState<any[]>([]),
    [from, setFrom] = useState(''),
    [to, setTo] = useState(today()),
    [notice, setNotice] = useState('');
  const refresh = useRefreshKey();
  useEffect(() => {
    documentAPI
      .getInvoices()
      .then((r) => setInvoices(r.data.filter((i: any) => !i.emi_id && !i.returned_at)))
      .catch((e) => setNotice(errorText(e)));
  }, [refresh]);
  useEffect(() => {
    documentAPI
      .salesReturns()
      .then((r) => setReturns(r.data))
      .catch((e) => setNotice(errorText(e)));
  }, [refresh]);
  const returnRows = returns.filter((r) => (!from || r.date >= from) && (!to || r.date <= to));
  const rows = invoices.filter((i) => (!from || i.issue_date >= from) && (!to || i.issue_date <= to));
  const sums = rows.reduce(
    (s, i) => ({
      sales: s.sales + Number(i.total) - Number(i.returned_total || 0),
      paid: s.paid + Number(i.paid_amount || 0),
      due: s.due + Number(i.remaining_amount || 0),
      tax: s.tax + Number(i.tax_total || 0) - Number(i.returned_tax || 0),
    }),
    { sales: 0, paid: 0, due: 0, tax: 0 },
  );
  const exportCSV = async () => {
    try {
      const response = await api.get(`/reports/export?type=invoices&from=${from}&to=${to}`, { responseType: 'blob' });
      await saveDownload(response.data, 'shopsuite-sales-gst.csv');
    } catch (e) {
      setNotice(errorText(e));
    }
  };
  return (
    <main className="shop-page">
      <header className="shop-page-header">
        <div>
          <p className="shop-eyebrow">ShopSuite / Reports</p>
          <h1>Sales reports</h1>
          <p>
            Invoice balances and net sales after recorded return credits for the selected invoice dates. CSV exports
            contain one row per item; document totals repeat for each item.
          </p>
        </div>
        <button className="shop-primary" onClick={exportCSV}>
          Export CSV
        </button>
      </header>
      {notice && <Notice message={notice} onDismiss={() => setNotice('')} />}
      <section className="shop-card shop-toolbar shop-filters">
        <Field label="From">
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="To">
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <span className="shop-filters-count">{rows.length} invoices</span>
      </section>
      <div className="shop-stats">
        <Stat label="Sales billed" value={money(sums.sales)} />
        <Stat label="Received against these bills" value={money(sums.paid)} />
        <Stat label="Balance due" value={money(sums.due)} />
      </div>
      <GstProfitReports from={from} to={to} returns={returnRows} />
      <section className="shop-card">
        <table className="shop-table">
          <thead>
            <tr>
              <th>Invoice</th>
              <th>Customer</th>
              <th>Total</th>
              <th>Received</th>
              <th>Balance</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((i) => (
              <tr key={i.id}>
                <td>
                  {i.number}
                  <small>{formatDate(i.issue_date)}</small>
                </td>
                <td>{i.customer_name || 'Walk-in'}</td>
                <td>{money(Number(i.total) - Number(i.returned_total || 0))}</td>
                <td>{money(i.paid_amount)}</td>
                <td>{money(i.remaining_amount)}</td>
                <td>
                  <ActionMenu label={i.number}>
                    <CustomerMessageActions
                      message={documentMessage(i)}
                      document={{ kind: 'invoices', id: i.id, number: i.number }}
                    />
                  </ActionMenu>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <Empty>No invoices in this period.</Empty>}
      </section>
      <section className="shop-card">
        <div className="shop-toolbar">
          <h2>Returns, exchanges & recorded refunds</h2>
          <button
            onClick={async () => {
              try {
                const response = await api.get(`/reports/export?type=returns&from=${from}&to=${to}`, {
                  responseType: 'blob',
                });
                await saveDownload(response.data, 'shopsuite-return-credits.csv');
              } catch (e) {
                setNotice(errorText(e));
              }
            }}
          >
            Export return CSV
          </button>
          <span>Refunds {money(returnRows.reduce((n, r) => n + r.refund_amount, 0))}</span>
        </div>
        <table className="shop-table">
          <thead>
            <tr>
              <th>Return / date</th>
              <th>Original invoice</th>
              <th>Customer / reason</th>
              <th>Return credit / exchange</th>
              <th>Refund recorded</th>
              <th>Mode</th>
            </tr>
          </thead>
          <tbody>
            {returnRows.map((r) => (
              <tr key={r.id}>
                <td>
                  {r.number}
                  <small>{formatDate(r.date)}</small>
                </td>
                <td>
                  <EntityLink kind="invoice" id={r.invoice_id}>
                    {r.invoice_number}
                  </EntityLink>
                </td>
                <td>
                  {r.customer_name}
                  <small>{r.reason}</small>
                </td>
                <td>
                  {money(r.amount)}
                  {r.exchange_invoice_id && <small>Exchange credit {money(r.exchange_credit)}</small>}
                </td>
                <td>{money(r.refund_amount)}</td>
                <td>{r.mode}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!returnRows.length && <Empty>No recorded returns in this period.</Empty>}
      </section>
    </main>
  );
}
