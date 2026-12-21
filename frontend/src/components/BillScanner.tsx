import { formatDate } from '../utils';
// Scan a supplier bill, delivery challan or payment receipt: take photos, let
// Gemini read them, then review every value before anything is saved.
// Bills and challans become a normal purchase (stock in, cost prices, serial
// units). Receipts become supplier payments spread over the oldest unpaid bills.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, ImagePlus, RotateCcw, Trash2, AlertTriangle } from 'lucide-react';
import api, { documentAPI, shopAPI } from '../services/api';
import { preparePhoto, scanDocument, type ScanResult } from '../services/billScan';
import { documentTotals } from '../services/tax';
import { smartRank } from '../services/smartSearch';
import { matchScannedProduct, missingProductCodes, newProductKey } from '../services/scanStock';
import NumberInput from './NumberInput';
import SearchSelect from './SearchSelect';
import { Field, Modal, errorText, money, today } from './ShopUI';
import './BillScanner.css';

type Photo = { base64: string; mimeType: string; preview: string; name: string };
type Kind = 'bill' | 'challan' | 'receipt';
interface ReviewLine {
  scanned: string;
  product_id: string; // existing id, or 'new'
  suggestion: string; // likely existing product when not matched by model number
  name: string;
  brand: string;
  /** Item / product code from the bill; saved as the product's item code. */
  sku: string;
  model_number: string;
  hsn_code: string;
  unit: string;
  price: number; // selling price for a new product
  quantity: number;
  cost_price: number;
  /** Supplier discount on the line, in rupees, and the percent it came from. */
  discount: number;
  discount_percent: number;
  gst_rate: number;
  serials: string;
}
type SupplierRow = { name: string; balance: number; profile: boolean; details: boolean };
const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const MODES = ['Cash', 'UPI', 'Card', 'Bank transfer', 'Mandate'];
const MAX_PAGES = 4;
const CODE_LABELS: Record<string, string> = { sku: 'item code', model_number: 'model', brand: 'brand', hsn_code: 'HSN' };
const code = (value: unknown) =>
  String(value || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
const serialList = (text: string) =>
  Array.from(
    new Set(
      text
        .split(/[\n,;]+/)
        .map((s) => s.replace(/\s+/g, '').toUpperCase())
        .filter(Boolean),
    ),
  );
const paymentMode = (value: string) => {
  const v = value.toLowerCase();
  if (v.includes('upi') || v.includes('gpay') || v.includes('phonepe')) return 'UPI';
  if (v.includes('cheque') || v.includes('check') || v.includes('neft') || v.includes('rtgs') || v.includes('bank'))
    return 'Bank transfer';
  if (v.includes('card')) return 'Card';
  return 'Cash';
};

/** Full-screen camera inside the page (the Android app's picker cannot open the camera). */
function CameraCapture({ onPhoto, onCancel }: { onPhoto: (file: File) => void; onCancel: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera is not available here. Use “Choose photo”.');
        const media = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } },
          audio: false,
        });
        if (!active) return media.getTracks().forEach((t) => t.stop());
        stream.current = media;
        if (video.current) {
          video.current.srcObject = media;
          await video.current.play().catch(() => {});
        }
      } catch (e: any) {
        setError(e?.message?.includes('Permission') ? 'Camera permission was not given.' : errorText(e));
      }
    })();
    return () => {
      active = false;
      stream.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  async function shoot() {
    const track = stream.current?.getVideoTracks()[0];
    let blob: Blob | null = null;
    try {
      // Full-resolution still where the browser supports it; serial numbers are small print.
      const Capture = (window as any).ImageCapture;
      if (Capture && track) blob = await new Capture(track).takePhoto();
    } catch {
      blob = null;
    }
    if (!blob && video.current) {
      const canvas = document.createElement('canvas');
      canvas.width = video.current.videoWidth;
      canvas.height = video.current.videoHeight;
      canvas.getContext('2d')!.drawImage(video.current, 0, 0);
      blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    }
    if (blob) onPhoto(new File([blob], `bill-${Date.now()}.jpg`, { type: blob.type || 'image/jpeg' }));
  }
  return (
    <div className="scan-camera" role="dialog" aria-label="Take a photo of the bill">
      {error ? <p className="scan-camera-error">{error}</p> : <video ref={video} playsInline muted />}
      <div className="scan-camera-guide" aria-hidden="true" />
      <p className="scan-camera-tip">Fit the whole page, flat, in good light. Hold steady.</p>
      <div className="scan-camera-bar">
        <button type="button" className="shop-secondary" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="scan-shutter"
          aria-label="Take photo"
          disabled={!!error}
          onClick={() => void shoot()}
        />
        <span />
      </div>
    </div>
  );
}

export default function BillScanner({
  products,
  purchases,
  onClose,
  onSaved,
}: {
  products: any[];
  purchases: any[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [camera, setCamera] = useState(false);
  const [reading, setReading] = useState(false);
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [kind, setKind] = useState<Kind>('bill');
  const [head, setHead] = useState({
    supplier: '',
    supplier_gstin: '',
    reference: '',
    date: today(),
    prices_include_gst: true,
    gst_type: 'unspecified',
    amount_paid: 0,
    payment_mode: 'Cash',
    round_off: 0,
  });
  const [lines, setLines] = useState<ReviewLine[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  // Details of a supplier seen for the first time, taken from the bill.
  const [profile, setProfile] = useState({ save: true, address: '', mobile: '', email: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  useEffect(() => {
    // All suppliers, including ones saved with details but no bills yet.
    api
      .get('/suppliers')
      .then((r) =>
        setSuppliers(
          (r.data || []).map((s: any) => ({
            name: s.name,
            balance: Number(s.balance) || 0,
            profile: !!s.id,
            details: !!(s.gstin || s.address || s.mobile),
          })),
        ),
      )
      .catch(() => setSuppliers([]));
  }, []);

  async function addFiles(files: File[]) {
    setError('');
    try {
      const prepared: Photo[] = [];
      for (const file of files.slice(0, MAX_PAGES - photos.length))
        prepared.push({ ...(await preparePhoto(file)), name: file.name });
      setPhotos((current) => [...current, ...prepared].slice(0, MAX_PAGES));
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function read(careful = false) {
    if (!photos.length) return;
    setReading(true);
    setError('');
    try {
      const result = await scanDocument(photos, careful);
      setScan(result);
      setKind(
        result.document_type === 'payment_receipt'
          ? 'receipt'
          : result.document_type === 'delivery_challan'
            ? 'challan'
            : 'bill',
      );
      // Prefer the spelling of a supplier already in the books, so balances stay on one account.
      const known = result.supplier_name ? smartRank(suppliers, result.supplier_name, (s) => s.name)[0]?.name : '';
      setHead({
        supplier: known || result.supplier_name,
        supplier_gstin: result.supplier_gstin,
        reference: result.document_number,
        date: result.date || today(),
        prices_include_gst: result.prices_include_gst,
        gst_type: 'unspecified',
        amount_paid:
          result.document_type === 'payment_receipt' ? result.bill_total || result.amount_paid : result.amount_paid,
        payment_mode: result.payment_mode ? paymentMode(result.payment_mode) : 'Cash',
        round_off: matchPaper(result),
      });
      setProfile({
        save: true,
        address: result.supplier_address,
        mobile: result.supplier_phone,
        email: result.supplier_email,
      });
      setLines(
        result.items.map((item) => {
          const match = matchScannedProduct(item, products);
          return {
            scanned: [item.description, item.item_code, item.model_number].filter(Boolean).join(' · '),
            ...match,
            name: [item.brand, item.description].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim(),
            brand: item.brand,
            sku: item.item_code,
            model_number: item.model_number,
            hsn_code: item.hsn_code,
            unit: item.unit || 'Nos',
            price: 0,
            quantity: item.quantity,
            cost_price: item.rate,
            discount: item.discount,
            discount_percent: item.discount_percent,
            gst_rate: item.gst_rate,
            serials: item.serial_numbers.join('\n'),
          };
        }),
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setReading(false);
    }
  }

  /**
   * Round off that makes our total equal the paper's: the printed round off plus
   * the paise the supplier's software rounds differently on GST. Only small gaps
   * (up to ₹2) are treated as rounding; bigger ones are shown as a warning.
   */
  function matchPaper(result: ScanResult): number {
    if (!result.bill_total || result.document_type === 'payment_receipt') return 0;
    const itemsTotal = documentTotals(
      result.items.map((item) => ({
        quantity: item.quantity,
        rate: item.rate,
        discount: item.discount,
        gst_rate: item.gst_rate,
        price_includes_gst: result.prices_include_gst,
      })),
    ).total;
    const gap = round2(result.bill_total - itemsTotal);
    return Math.abs(gap) <= 2 ? gap : result.round_off;
  }

  const patchLine = (index: number, change: Partial<ReviewLine>) =>
    setLines((current) =>
      current.map((line, i) => {
        if (i !== index) return line;
        const next = { ...line, ...change };
        // Quantity or rate changed: keep the same discount percent.
        if (('quantity' in change || 'cost_price' in change) && !('discount' in change) && next.discount_percent)
          next.discount = round2((next.quantity * next.cost_price * next.discount_percent) / 100);
        return next;
      }),
    );

  const computed = documentTotals(
    lines.map((l) => ({
      quantity: l.quantity,
      rate: l.cost_price,
      discount: l.discount,
      gst_rate: l.gst_rate,
      price_includes_gst: head.prices_include_gst,
    })),
  );
  const grandTotal = round2(computed.total + (kind === 'receipt' ? 0 : head.round_off));
  const paperGap = scan && kind !== 'receipt' && scan.bill_total ? round2(scan.bill_total - computed.total) : 0;
  const totalGap = scan && kind !== 'receipt' && scan.bill_total ? Math.abs(grandTotal - scan.bill_total) : 0;
  const duplicate =
    head.reference &&
    purchases.find(
      (p) =>
        code(p.reference).endsWith(code(head.reference)) &&
        String(p.supplier).trim().toLowerCase() === head.supplier.trim().toLowerCase(),
    );
  const supplierBalance = suppliers.find((s) => s.name.trim().toLowerCase() === head.supplier.trim().toLowerCase());
  // First bill from this supplier (or a supplier with no saved details yet): offer to save their details.
  const offerProfile = kind !== 'receipt' && !!head.supplier.trim() && !supplierBalance?.profile;

  function problems(): string[] {
    const list: string[] = [];
    if (!head.supplier.trim()) list.push('Enter the supplier name.');
    if (kind === 'receipt') {
      if (!(head.amount_paid > 0)) list.push('Enter the amount paid.');
      return list;
    }
    if (!lines.length) list.push('Add at least one item.');
    lines.forEach((l, i) => {
      const label = `Item ${i + 1}`;
      if (!l.product_id) list.push(`${label}: choose a product or “New product”.`);
      if (l.product_id === 'new' && !l.name.trim()) list.push(`${label}: enter the new product name.`);
      if (l.product_id === 'new' && !(l.price > 0)) list.push(`${label}: enter the selling price for the new product.`);
      if (!(l.quantity > 0)) list.push(`${label}: quantity must be more than 0.`);
      if (!(l.cost_price >= 0)) list.push(`${label}: enter the cost.`);
      if (l.discount < 0 || l.discount > l.quantity * l.cost_price)
        list.push(`${label}: discount is more than the item amount.`);
      if (serialList(l.serials).length > l.quantity)
        list.push(`${label}: ${serialList(l.serials).length} serial numbers but quantity ${l.quantity}.`);
    });
    if (Math.abs(head.round_off) > 10) list.push('Round off must be between -₹10 and ₹10.');
    if (head.amount_paid > grandTotal) list.push('Amount paid is more than the total.');
    return list;
  }

  async function save() {
    const issues = problems();
    if (issues.length) return setError(issues.join(' '));
    setSaving(true);
    setError('');
    try {
      if (kind === 'receipt') {
        const result = (
          await api.post('/business/supplier-payments/allocate', {
            supplier: head.supplier.trim(),
            amount: head.amount_paid,
            mode: head.payment_mode,
            date: head.date,
            reference: [head.reference, scan?.payment_reference].filter(Boolean).join(' · '),
            notes: 'Scanned receipt',
          })
        ).data;
        onSaved(
          `Payment of ${money(head.amount_paid)} to ${head.supplier} recorded against ${result.receipts.length} bill(s). Still owed: ${money(result.owed_after)}.`,
        );
        return;
      }
      // Create new products first, remembering their ids so a retry never creates them twice.
      // Two lines with the same item code or model on one bill become one product, not two.
      const resolved = [...lines];
      const createdByCode = new Map<string, string>();
      for (let i = 0; i < resolved.length; i++) {
        const l = resolved[i];
        if (l.product_id !== 'new') continue;
        const key = newProductKey(l);
        if (key && createdByCode.has(key)) {
          resolved[i] = { ...l, product_id: createdByCode.get(key)! };
          continue;
        }
        const created = (
          await documentAPI.createProduct({
            name: l.name.trim(),
            brand: l.brand.trim(),
            sku: l.sku.trim(),
            model_number: l.model_number.trim(),
            hsn_code: l.hsn_code.trim(),
            unit: l.unit || 'Nos',
            price: l.price,
            cost_price: round2((l.quantity * l.cost_price - l.discount) / l.quantity),
            gst_rate: l.gst_rate,
            stock: 0,
          } as any)
        ).data;
        resolved[i] = { ...l, product_id: created.id };
        if (key) createdByCode.set(key, created.id);
        setLines([...resolved]);
      }
      // Products already in stock get the item code, model, brand and HSN from the bill when they had none.
      // A code the shop typed itself is never replaced.
      const filled = new Set<string>();
      for (const l of resolved) {
        const product = products.find((p) => p.id === l.product_id);
        if (!product || filled.has(product.id)) continue;
        const patch = missingProductCodes(product, l);
        if (!Object.keys(patch).length) continue;
        filled.add(product.id);
        try {
          await documentAPI.updateProduct(product.id, patch as any);
        } catch {
          // The purchase matters more than the codes; it is saved below either way.
        }
      }
      await shopAPI.createPurchase({
        supplier: head.supplier.trim(),
        supplier_gstin: head.supplier_gstin.trim(),
        gst_type: head.gst_type,
        reference: kind === 'challan' && head.reference ? `Challan ${head.reference}` : head.reference,
        date: head.date,
        document_type: kind,
        scanned: true,
        amount_paid: head.amount_paid,
        payment_mode: head.payment_mode,
        round_off: head.round_off,
        lines: resolved.map((l) => ({
          product_id: l.product_id,
          quantity: l.quantity,
          cost_price: l.cost_price,
          discount: l.discount,
          gst_rate: l.gst_rate,
          hsn_code: l.hsn_code,
          price_includes_gst: head.prices_include_gst,
          serials: serialList(l.serials),
        })),
      });
      const units = resolved.reduce((n, l) => n + serialList(l.serials).length, 0);
      // Supplier details are a convenience: a failure here must not hide that the bill was saved.
      let profileNote = '';
      if (offerProfile && profile.save) {
        try {
          await api.post('/suppliers/profile', {
            name: head.supplier.trim(),
            gstin: head.supplier_gstin.trim(),
            address: profile.address.trim(),
            mobile: profile.mobile.trim(),
            contact: '',
            visit_day: '',
            next_visit: '',
            notes: profile.email.trim() ? `Email: ${profile.email.trim()}` : '',
          });
          profileNote = ` Supplier details saved.`;
        } catch (e) {
          profileNote = ` (Supplier details were not saved: ${errorText(e)})`;
        }
      }
      onSaved(
        `${kind === 'challan' ? 'Challan' : 'Bill'} from ${head.supplier} saved: ${resolved.length} item(s) added to stock` +
          (units ? `, ${units} serial number(s) recorded` : '') +
          (grandTotal - head.amount_paid > 0 ? `. Owed to supplier: ${money(grandTotal - head.amount_paid)}.` : '.') +
          profileNote,
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  if (camera)
    return (
      <CameraCapture
        onCancel={() => setCamera(false)}
        onPhoto={(file) => {
          setCamera(false);
          void addFiles([file]);
        }}
      />
    );

  return (
    <Modal title={scan ? 'Check scanned details' : 'Scan bill, challan or receipt'} wide onClose={onClose}>
      <div className="scan-pages">
        {photos.map((photo, i) => (
          <figure key={i}>
            {photo.preview ? (
              <a href={photo.preview} target="_blank" rel="noreferrer" title="Open full size">
                <img src={photo.preview} alt={`Page ${i + 1}`} />
              </a>
            ) : (
              <span className="scan-pdf">PDF</span>
            )}
            <figcaption>
              Page {i + 1}
              {!scan && (
                <button
                  type="button"
                  aria-label={`Remove page ${i + 1}`}
                  onClick={() => setPhotos((all) => all.filter((_p, j) => j !== i))}
                >
                  <Trash2 size={14} />
                </button>
              )}
            </figcaption>
          </figure>
        ))}
        {!scan && photos.length < MAX_PAGES && (
          <div className="scan-add">
            <button type="button" className="shop-primary" onClick={() => setCamera(true)}>
              <Camera size={18} /> {photos.length ? 'Add page' : 'Take photo'}
            </button>
            <button type="button" className="shop-secondary" onClick={() => fileInput.current?.click()}>
              <ImagePlus size={18} /> Choose photo{photos.length ? '' : ' / PDF'}
            </button>
            <input
              ref={fileInput}
              hidden
              type="file"
              accept="image/*,application/pdf"
              multiple
              onChange={(e) => {
                void addFiles(Array.from(e.target.files || []));
                e.target.value = '';
              }}
            />
          </div>
        )}
      </div>

      {!scan && (
        <>
          <p className="shop-muted">
            Works with printed bills, handwritten challans and payment slips. A bill with two pages: add both pages,
            then read. Nothing is saved until you check it.
          </p>
          {error && <p className="scan-error">{error}</p>}
          <footer className="shop-modal-footer">
            <button className="shop-primary" disabled={!photos.length || reading} onClick={() => void read()}>
              {reading ? 'Reading… (about 5 seconds)' : 'Read with Gemini'}
            </button>
          </footer>
        </>
      )}

      {scan && (
        <>
          {scan.unclear && (
            <p className="scan-warning">
              <AlertTriangle size={16} /> Gemini was unsure: {scan.unclear}
            </p>
          )}
          <div className="scan-kind" role="radiogroup" aria-label="What is this paper?">
            {(
              [
                ['bill', 'Purchase bill', 'Goods bought: add stock'],
                ['challan', 'Delivery challan', 'Goods delivered, pay later'],
                ['receipt', 'Payment receipt', 'Money we paid the supplier'],
              ] as [Kind, string, string][]
            ).map(([value, label, hint]) => (
              <label key={value} className={kind === value ? 'active' : ''}>
                <input type="radio" name="scan-kind" checked={kind === value} onChange={() => setKind(value)} />
                <strong>{label}</strong>
                <small>{hint}</small>
              </label>
            ))}
          </div>

          <div className="shop-form-grid">
            <Field
              label="Supplier *"
              hint={supplierBalance ? `Currently owed: ${money(supplierBalance.balance)}` : 'New supplier'}
            >
              <input
                list="scan-suppliers"
                value={head.supplier}
                onChange={(e) => setHead({ ...head, supplier: e.target.value })}
              />
              <datalist id="scan-suppliers">
                {suppliers.map((s) => (
                  <option key={s.name} value={s.name} />
                ))}
              </datalist>
            </Field>
            <Field
              label={kind === 'receipt' ? 'Receipt number' : kind === 'challan' ? 'Challan number' : 'Bill number'}
            >
              <input value={head.reference} onChange={(e) => setHead({ ...head, reference: e.target.value })} />
            </Field>
            <Field label="Date">
              <input type="date" value={head.date} onChange={(e) => setHead({ ...head, date: e.target.value })} />
            </Field>
            {kind !== 'receipt' && (
              <>
                <Field label="Supplier GSTIN">
                  <input
                    value={head.supplier_gstin}
                    onChange={(e) => setHead({ ...head, supplier_gstin: e.target.value.toUpperCase() })}
                  />
                </Field>
                <Field label="GST type">
                  <select value={head.gst_type} onChange={(e) => setHead({ ...head, gst_type: e.target.value })}>
                    <option value="unspecified">GST - choose split if applicable</option>
                    <option value="cgst_sgst">CGST + SGST</option>
                    <option value="igst">IGST</option>
                  </select>
                </Field>
                <label className="shop-checkbox">
                  <input
                    type="checkbox"
                    checked={head.prices_include_gst}
                    onChange={(e) => setHead({ ...head, prices_include_gst: e.target.checked })}
                  />
                  Rates on the bill include GST
                </label>
              </>
            )}
          </div>
          {duplicate && (
            <p className="scan-warning">
              <AlertTriangle size={16} /> A purchase from {duplicate.supplier} with number “{duplicate.reference}” is
              already saved ({formatDate(duplicate.date)}). Check this is not the same paper scanned twice.
            </p>
          )}
          {offerProfile && (
            <fieldset className="scan-supplier">
              <legend>
                <label className="shop-checkbox">
                  <input
                    type="checkbox"
                    checked={profile.save}
                    onChange={(e) => setProfile({ ...profile, save: e.target.checked })}
                  />
                  {supplierBalance
                    ? 'Save this supplier’s details from the bill'
                    : 'New supplier: save their details from the bill'}
                </label>
              </legend>
              {profile.save && (
                <div className="shop-form-grid">
                  <Field label="Address">
                    <textarea
                      rows={2}
                      value={profile.address}
                      onChange={(e) => setProfile({ ...profile, address: e.target.value })}
                    />
                  </Field>
                  <Field label="Phone / mobile">
                    <input
                      value={profile.mobile}
                      onChange={(e) => setProfile({ ...profile, mobile: e.target.value })}
                    />
                  </Field>
                  <Field label="Email">
                    <input value={profile.email} onChange={(e) => setProfile({ ...profile, email: e.target.value })} />
                  </Field>
                  <p className="shop-muted">GSTIN above is saved with them too. Edit any time on the Suppliers page.</p>
                </div>
              )}
            </fieldset>
          )}

          {kind !== 'receipt' && (
            <div className="scan-lines">
              {lines.map((l, i) => {
                const picked = productById.get(l.product_id);
                const suggestion = l.product_id === 'new' && l.suggestion ? productById.get(l.suggestion) : null;
                const serials = serialList(l.serials);
                return (
                  <section key={i} className="scan-line">
                    <header>
                      <span>
                        Item {i + 1} on paper: <b>{l.scanned || '—'}</b>
                      </span>
                      <button
                        type="button"
                        aria-label={`Remove item ${i + 1}`}
                        onClick={() => setLines((all) => all.filter((_l, j) => j !== i))}
                      >
                        <Trash2 size={16} />
                      </button>
                    </header>
                    <div className="shop-form-grid">
                      <SearchSelect
                        label="Product in your stock"
                        value={l.product_id === 'new' ? '' : l.product_id}
                        placeholder="➕ New product (not in stock list yet)"
                        onChange={(id) => patchLine(i, { product_id: id || 'new' })}
                        options={products.map((p) => ({
                          value: p.id,
                          label: `${p.name} · stock ${p.stock}`,
                          search: `${p.brand || ''} ${p.model_number || ''} ${p.sku || ''}`,
                        }))}
                      />
                      {picked && <p className="scan-matched">✓ Adds stock to “{picked.name}”</p>}
                      {picked && Object.keys(missingProductCodes(picked, l)).length > 0 && (
                        <p className="scan-matched">
                          Also saves the bill&apos;s{' '}
                          {Object.entries(missingProductCodes(picked, l))
                            .map(([k, v]) => `${CODE_LABELS[k]} ${v}`)
                            .join(', ')}{' '}
                          on this product.
                        </p>
                      )}
                      {suggestion && (
                        <button
                          type="button"
                          className="scan-suggest"
                          onClick={() => patchLine(i, { product_id: suggestion.id })}
                        >
                          Same as “{suggestion.name}”? Use it
                        </button>
                      )}
                    </div>
                    {l.product_id === 'new' && (
                      <div className="shop-form-grid scan-new">
                        <Field label="New product name *">
                          <input value={l.name} onChange={(e) => patchLine(i, { name: e.target.value })} />
                        </Field>
                        <Field label="Brand">
                          <input value={l.brand} onChange={(e) => patchLine(i, { brand: e.target.value })} />
                        </Field>
                        <Field label="Item code">
                          <input value={l.sku} onChange={(e) => patchLine(i, { sku: e.target.value })} />
                        </Field>
                        <Field label="Model number">
                          <input
                            value={l.model_number}
                            onChange={(e) => patchLine(i, { model_number: e.target.value })}
                          />
                        </Field>
                        <Field label="HSN">
                          <input value={l.hsn_code} onChange={(e) => patchLine(i, { hsn_code: e.target.value })} />
                        </Field>
                        <Field label="Selling price ₹ (incl. GST) *">
                          <NumberInput
                            type="number"
                            min="0"
                            step="0.01"
                            value={l.price}
                            onChange={(e) => patchLine(i, { price: Number(e.target.value) })}
                          />
                        </Field>
                      </div>
                    )}
                    <div className="shop-form-grid">
                      <Field label="Quantity">
                        <NumberInput
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={l.quantity}
                          onChange={(e) => patchLine(i, { quantity: Number(e.target.value) })}
                        />
                      </Field>
                      <Field label={`Cost per unit ₹ (${head.prices_include_gst ? 'incl.' : 'before'} GST)`}>
                        <NumberInput
                          type="number"
                          min="0"
                          step="0.01"
                          value={l.cost_price}
                          onChange={(e) => patchLine(i, { cost_price: Number(e.target.value) })}
                        />
                      </Field>
                      <Field label="Discount %">
                        <NumberInput
                          type="number"
                          min="0"
                          max="100"
                          step="0.01"
                          value={l.discount_percent}
                          onChange={(e) => {
                            const percent = Math.min(100, Math.max(0, Number(e.target.value)));
                            patchLine(i, {
                              discount_percent: percent,
                              discount: round2((l.quantity * l.cost_price * percent) / 100),
                            });
                          }}
                        />
                      </Field>
                      <Field
                        label="Discount ₹"
                        hint={
                          l.discount
                            ? `Item amount after discount: ${money(l.quantity * l.cost_price - l.discount)}`
                            : ''
                        }
                      >
                        <NumberInput
                          type="number"
                          min="0"
                          step="0.01"
                          value={l.discount}
                          onChange={(e) => {
                            const discount = Math.max(0, Number(e.target.value));
                            const gross = l.quantity * l.cost_price;
                            patchLine(i, { discount, discount_percent: gross ? round2((discount / gross) * 100) : 0 });
                          }}
                        />
                      </Field>
                      <Field label="GST %">
                        <NumberInput
                          type="number"
                          min="0"
                          max="100"
                          value={l.gst_rate}
                          onChange={(e) => patchLine(i, { gst_rate: Number(e.target.value) })}
                        />
                      </Field>
                      <Field
                        label={`Serial numbers (${serials.length} of ${l.quantity})`}
                        hint="One per line. Leave empty for items without serials."
                      >
                        <textarea
                          rows={Math.min(5, Math.max(2, serials.length + 1))}
                          value={l.serials}
                          onChange={(e) => patchLine(i, { serials: e.target.value })}
                          className={serials.length > l.quantity ? 'scan-bad' : ''}
                        />
                      </Field>
                    </div>
                  </section>
                );
              })}
              <button
                type="button"
                className="shop-secondary"
                onClick={() =>
                  setLines((all) => [
                    ...all,
                    {
                      scanned: 'added by hand',
                      product_id: 'new',
                      suggestion: '',
                      name: '',
                      brand: '',
                      sku: '',
                      model_number: '',
                      hsn_code: '',
                      unit: 'Nos',
                      price: 0,
                      quantity: 1,
                      cost_price: 0,
                      discount: 0,
                      discount_percent: 0,
                      gst_rate: 18,
                      serials: '',
                    },
                  ])
                }
              >
                + Add item the scan missed
              </button>
            </div>
          )}

          <div className="shop-form-grid scan-payment">
            {kind !== 'receipt' && (
              <Field
                label="Round off ₹"
                hint={
                  scan.round_off && Math.abs(head.round_off - scan.round_off) >= 0.005
                    ? `Paper prints ${scan.round_off}; the rest is the supplier’s GST paise rounding.`
                    : 'As printed on the bill, e.g. -0.68'
                }
              >
                <NumberInput
                  type="number"
                  min="-10"
                  max="10"
                  step="0.01"
                  value={head.round_off}
                  onChange={(e) => setHead({ ...head, round_off: Number(e.target.value) })}
                />
              </Field>
            )}
            <Field label={kind === 'receipt' ? 'Amount paid to supplier *' : 'Amount paid now'}>
              <NumberInput
                type="number"
                min="0"
                step="0.01"
                value={head.amount_paid}
                onChange={(e) => setHead({ ...head, amount_paid: Number(e.target.value) })}
              />
            </Field>
            <Field label="Payment mode">
              <select value={head.payment_mode} onChange={(e) => setHead({ ...head, payment_mode: e.target.value })}>
                {MODES.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </Field>
          </div>
          {kind === 'receipt' && supplierBalance && (
            <p className="shop-muted">
              Applied to {head.supplier}’s oldest unpaid bills and challans first. Owed now{' '}
              {money(supplierBalance.balance)}
              {' → '}after this {money(Math.max(0, supplierBalance.balance - head.amount_paid))}.
            </p>
          )}

          {kind !== 'receipt' && (
            <p className={totalGap > 0.004 ? 'scan-warning' : 'scan-total'}>
              {totalGap > 0.004 && <AlertTriangle size={16} />} Items {money(computed.total)}
              {head.round_off
                ? ` ${head.round_off < 0 ? '−' : '+'} round off ${money(Math.abs(head.round_off))}`
                : ''}{' '}
              = <b>{money(grandTotal)}</b>
              {scan.bill_total ? ` · Paper says ${money(scan.bill_total)}` : ''}
              {totalGap > 0.004
                ? totalGap > 2
                  ? ' · They differ: check quantities, rates, discounts and GST.'
                  : ' · Small difference: '
                : scan.bill_total
                  ? ' ✓ matches the paper exactly'
                  : ''}
              {totalGap > 0.004 && totalGap <= 10 && Math.abs(paperGap) <= 10 && (
                <button
                  type="button"
                  className="scan-suggest"
                  onClick={() => setHead({ ...head, round_off: paperGap })}
                >
                  Use round off {paperGap} to match
                </button>
              )}
            </p>
          )}
          {error && <p className="scan-error">{error}</p>}
          <footer className="shop-modal-footer">
            <button
              className="shop-secondary mr-auto"
              disabled={reading || saving}
              onClick={() => void read(true)}
              title="Uses the stronger Gemini model (small free daily limit)"
            >
              <RotateCcw size={16} /> {reading ? 'Reading…' : 'Read again carefully'}
            </button>
            <button className="shop-primary" disabled={saving || reading} onClick={() => void save()}>
              {saving
                ? 'Saving…'
                : kind === 'receipt'
                  ? 'Save payment'
                  : kind === 'challan'
                    ? 'Save challan & add stock'
                    : 'Save bill & add stock'}
            </button>
          </footer>
        </>
      )}
    </Modal>
  );
}
