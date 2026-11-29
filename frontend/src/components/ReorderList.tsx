import { useEffect, useMemo, useState } from 'react';
import api from '../services/api';
import { openWhatsAppUrl } from '../services/whatsapp';
import { Modal, errorText, today } from './ShopUI';

const threshold = (p: any) => Number(p.reorder_level ?? 5);
/** Enough to get back to twice the alert level, at least one. */
export const suggestedQuantity = (p: any) => Math.max(1, Math.ceil(threshold(p) * 2 - Number(p.stock || 0)));

/** Low-stock products grouped by the supplier they were last bought from, ready to send as an order. */
export default function ReorderList({
  products,
  shopName,
  onClose,
}: {
  products: any[];
  shopName: string;
  onClose: () => void;
}) {
  const [purchases, setPurchases] = useState<any[]>([]),
    [error, setError] = useState('');
  const low = useMemo(() => products.filter((p) => !p.deleted_at && Number(p.stock) <= threshold(p)), [products]);
  const [quantities, setQuantities] = useState<Record<string, number>>(() =>
    Object.fromEntries(low.map((p) => [p.id, suggestedQuantity(p)])),
  );
  useEffect(() => {
    api
      .get('/shop/purchases')
      .then((r) => setPurchases(r.data))
      .catch((e) => setError(errorText(e)));
  }, []);
  const lastSupplier = useMemo(() => {
    const map = new Map<string, { supplier: string; date: string; rate: number }>();
    for (const purchase of purchases)
      for (const line of purchase.lines || []) {
        if (!line.product_id) continue;
        const seen = map.get(line.product_id);
        if (!seen || String(purchase.date) > seen.date)
          map.set(line.product_id, {
            supplier: purchase.supplier,
            date: String(purchase.date),
            rate: Number(line.rate) || 0,
          });
      }
    return map;
  }, [purchases]);
  const groups = useMemo(() => {
    const result = new Map<string, any[]>();
    for (const p of low) {
      const supplier = lastSupplier.get(p.id)?.supplier || 'No purchase recorded';
      result.set(supplier, [...(result.get(supplier) || []), p]);
    }
    return [...result.entries()].sort(([a], [b]) =>
      a === 'No purchase recorded' ? 1 : b === 'No purchase recorded' ? -1 : a.localeCompare(b),
    );
  }, [low, lastSupplier]);
  const orderText = (supplier: string, items: any[]) =>
    [
      `Order from ${shopName} (${today()})${supplier === 'No purchase recorded' ? '' : ` for ${supplier}`}:`,
      ...items
        .filter((p) => quantities[p.id] > 0)
        .map(
          (p, i) =>
            `${i + 1}. ${p.name}${p.model_number ? ` (Model ${p.model_number})` : ''}${p.brand ? ` - ${p.brand}` : ''}: ${quantities[p.id]} ${p.unit || 'Nos'}`,
        ),
      'Please confirm price and delivery date.',
    ].join('\n');
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setError('Order copied.');
    } catch {
      setError('Could not copy. Select the text and copy it.');
    }
  };
  return (
    <Modal title="Reorder low-stock items" wide onClose={onClose}>
      <p className="mb-4 text-sm text-slate-500">
        Products at or below their low-stock alert, grouped by the supplier you last bought them from. Adjust
        quantities, then copy the order or send it on WhatsApp.
      </p>
      {error && (
        <p role="status" className="mb-3 text-sm">
          {error}
        </p>
      )}
      {!low.length ? (
        <p>No products are low on stock.</p>
      ) : (
        groups.map(([supplier, items]) => (
          <section key={supplier} className="shop-card mb-4">
            <div className="shop-toolbar">
              <h3 className="font-semibold">{supplier}</h3>
              <button className="shop-secondary" onClick={() => void copy(orderText(supplier, items))}>
                Copy order
              </button>
              <button
                className="shop-secondary"
                onClick={() => {
                  const text = orderText(supplier, items);
                  openWhatsAppUrl(`https://wa.me/?text=${encodeURIComponent(text)}`, text);
                }}
              >
                WhatsApp
              </button>
            </div>
            <table className="shop-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>In stock</th>
                  <th>Alert at</th>
                  <th>Last cost</th>
                  <th>Order qty</th>
                </tr>
              </thead>
              <tbody>
                {items.map((p) => (
                  <tr key={p.id}>
                    <td>
                      {p.name}
                      <small>{[p.brand, p.model_number].filter(Boolean).join(' · ')}</small>
                    </td>
                    <td>
                      {p.stock} {p.unit || ''}
                    </td>
                    <td>{threshold(p)}</td>
                    <td>
                      {lastSupplier.get(p.id)?.rate
                        ? `₹${lastSupplier.get(p.id)!.rate}`
                        : p.cost_price
                          ? `₹${p.cost_price}`
                          : '—'}
                    </td>
                    <td>
                      <input
                        type="number"
                        min={0}
                        aria-label={`Order quantity for ${p.name}`}
                        style={{ width: 90 }}
                        value={quantities[p.id] ?? 0}
                        onChange={(e) =>
                          setQuantities({ ...quantities, [p.id]: Math.max(0, Math.floor(Number(e.target.value) || 0)) })
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))
      )}
    </Modal>
  );
}
