import { useEffect, useMemo, useState } from 'react';
import { useRefreshKey } from '../services/liveRefresh';
import { strToU8, zipSync } from 'fflate';
import { documentAPI, shopAPI } from '../services/api';
import { saveDownload } from '../services/download';
import { gstReport, gstCsvFiles, invoicesInPeriod, profitReport } from '../services/gstReports';
import { Download } from 'lucide-react';
import { Empty, Stat, errorText, money } from './ShopUI';

/** GST return working files and profit for the selected invoice dates. */
export default function GstProfitReports({ from, to, returns }: { from: string; to: string; returns: any[] }) {
  const [invoices, setInvoices] = useState<any[]>([]),
    [products, setProducts] = useState<any[]>([]),
    [gstin, setGstin] = useState('');
  const [error, setError] = useState(''),
    [tab, setTab] = useState<'gst' | 'profit'>('gst');
  const refresh = useRefreshKey();
  useEffect(() => {
    Promise.all([documentAPI.getInvoices(), documentAPI.getProducts(), shopAPI.settings()])
      .then(([i, p, s]) => {
        setInvoices(i.data);
        setProducts(p.data);
        setGstin(String(s.data.gstin || ''));
      })
      .catch((e) => setError(errorText(e)));
  }, [refresh]);
  const period = useMemo(() => invoicesInPeriod(invoices, from, to), [invoices, from, to]);
  const gst = useMemo(() => gstReport(period, returns, gstin), [period, returns, gstin]);
  const profit = useMemo(() => profitReport(period, products), [period, products]);
  const label = `${from || 'start'}_to_${to || 'today'}`;
  async function downloadGst() {
    try {
      const files = Object.fromEntries(Object.entries(gstCsvFiles(gst)).map(([name, text]) => [name, strToU8(text)]));
      await saveDownload(new Blob([zipSync(files)], { type: 'application/zip' }), `shopsuite-gst-${label}.zip`);
    } catch (e) {
      setError(errorText(e));
    }
  }
  const pct = (value: number) => `${value.toFixed(1)}%`;
  return (
    <section className="shop-card">
      <div className="shop-toolbar">
        <h2>{tab === 'gst' ? 'GST returns (GSTR-1 / GSTR-3B)' : 'Profit & margin'}</h2>
        <div className="flex items-center gap-3 ml-auto">
          <div className="ui-segment" role="tablist" aria-label="Report">
            <button role="tab" aria-selected={tab === 'gst'} onClick={() => setTab('gst')}>
              GST
            </button>
            <button role="tab" aria-selected={tab === 'profit'} onClick={() => setTab('profit')}>
              Profit
            </button>
          </div>
          {tab === 'gst' && (
            <button onClick={() => void downloadGst()} disabled={!period.length}>
              <Download size={15} /> Download GST files (ZIP)
            </button>
          )}
        </div>
      </div>
      {error && (
        <p role="alert" className="text-red-700 px-6 pt-4">
          {error}
        </p>
      )}
      {tab === 'gst' ? (
        <>
          <div className="shop-card-body">
            <p className="text-sm text-slate-500">
              Working files for your accountant: B2B, B2CS and HSN summary for GSTR-1, and the 3.1 table for GSTR-3B.
              Returns and credit notes are listed separately so they can be adjusted when filing.
            </p>
            <div className="shop-stats">
              <Stat
                label="Taxable value"
                value={money(gst.summary.taxable)}
                hint={`${gst.summary.invoices} invoices`}
              />
              <Stat label="CGST + SGST" value={money(gst.summary.cgst + gst.summary.sgst)} />
              <Stat label="IGST" value={money(gst.summary.igst)} />
              <Stat label="Returns / credit notes" value={money(gst.credit.amount)} hint="adjust when filing" />
            </div>
            {gst.warnings.length > 0 && (
              <ul className="text-sm text-amber-700 list-disc pl-5">
                {gst.warnings.slice(0, 8).map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
          </div>
          <table className="shop-table">
            <thead>
              <tr>
                <th>Section</th>
                <th>Rows</th>
                <th>Taxable value</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>B2B (customers with GSTIN)</td>
                <td>{gst.b2b.length}</td>
                <td>{money(gst.b2b.reduce((n, r) => n + r.taxable, 0))}</td>
              </tr>
              <tr>
                <td>B2CS (unregistered customers)</td>
                <td>{gst.b2cs.length}</td>
                <td>{money(gst.b2cs.reduce((n, r) => n + r.taxable, 0))}</td>
              </tr>
              <tr>
                <td>HSN summary</td>
                <td>{gst.hsn.length}</td>
                <td>{money(gst.hsn.reduce((n, r) => n + r.taxable, 0))}</td>
              </tr>
            </tbody>
          </table>
        </>
      ) : (
        <>
          <div className="shop-card-body">
            <p className="text-sm text-slate-500">
              Revenue is the taxable value (before GST). Cost is the product cost saved on each bill line when it was
              created.
            </p>
            <div className="shop-stats">
              <Stat label="Revenue (ex GST)" value={money(profit.total.revenue)} />
              <Stat label="Cost of goods" value={money(profit.total.cost)} />
              <Stat
                label="Gross profit"
                value={money(profit.total.profit)}
                hint={profit.total.revenue ? pct((profit.total.profit / profit.total.revenue) * 100) : ''}
              />
            </div>
            {profit.missingCost > 0 && (
              <p className="text-sm text-amber-700">
                {profit.missingCost} bill lines have no cost price, so their profit is overstated. Set cost prices in
                Products & stock.
              </p>
            )}
          </div>
          {!period.length ? (
            <Empty>No invoices in this period.</Empty>
          ) : (
            <>
              <h3 className="shop-card-heading">By category</h3>
              <table className="shop-table">
                <thead>
                  <tr>
                    <th>Category</th>
                    <th>Qty</th>
                    <th>Revenue</th>
                    <th>Cost</th>
                    <th>Profit</th>
                    <th>Margin</th>
                  </tr>
                </thead>
                <tbody>
                  {profit.categories.map((r) => (
                    <tr key={r.key}>
                      <td>{r.key}</td>
                      <td>{r.quantity}</td>
                      <td>{money(r.revenue)}</td>
                      <td>{money(r.cost)}</td>
                      <td>{money(r.profit)}</td>
                      <td>{pct(r.margin)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <h3 className="shop-card-heading">By month</h3>
              <table className="shop-table">
                <thead>
                  <tr>
                    <th>Month</th>
                    <th>Revenue</th>
                    <th>Cost</th>
                    <th>Profit</th>
                    <th>Margin</th>
                  </tr>
                </thead>
                <tbody>
                  {profit.months.map((r) => (
                    <tr key={r.key}>
                      <td>{r.key}</td>
                      <td>{money(r.revenue)}</td>
                      <td>{money(r.cost)}</td>
                      <td>{money(r.profit)}</td>
                      <td>{pct(r.margin)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <h3 className="shop-card-heading">Top products by profit</h3>
              <table className="shop-table">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Qty</th>
                    <th>Revenue</th>
                    <th>Profit</th>
                    <th>Margin</th>
                  </tr>
                </thead>
                <tbody>
                  {profit.products.slice(0, 25).map((r) => (
                    <tr key={r.key}>
                      <td>{r.key}</td>
                      <td>{r.quantity}</td>
                      <td>{money(r.revenue)}</td>
                      <td>{money(r.profit)}</td>
                      <td>{pct(r.margin)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </>
      )}
    </section>
  );
}
