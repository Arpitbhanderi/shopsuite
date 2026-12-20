// Pick which physical units (serial numbers) an invoice line is selling.
// Shows only for products that have serial units recorded by a purchase.
import { useEffect, useState } from 'react';
import api from '../services/api';
import './SerialPicker.css';

export default function SerialPicker({
  productId,
  invoiceId,
  quantity,
  value,
  taken,
  onChange,
}: {
  productId: string;
  /** When editing a saved invoice, its own sold units stay pickable. */
  invoiceId?: string;
  quantity: number;
  value: string[];
  /** Serials already picked on other lines of this invoice. */
  taken: string[];
  onChange: (serials: string[]) => void;
}) {
  const [units, setUnits] = useState<any[] | null>(null);
  const [filter, setFilter] = useState('');
  useEffect(() => {
    let active = true;
    api
      .get('/products/serials', { params: { product_id: productId } })
      .then((r) => {
        if (active)
          setUnits(
            (r.data || []).filter((u: any) => u.status === 'in_stock' || (invoiceId && u.invoice_id === invoiceId)),
          );
      })
      .catch(() => active && setUnits([]));
    return () => {
      active = false;
    };
  }, [productId, invoiceId]);
  if (!units || (!units.length && !value.length)) return null;
  const serials = Array.from(new Set([...value, ...units.map((u) => u.serial)])).filter((s) => !taken.includes(s));
  const shown = filter ? serials.filter((s) => s.includes(filter.replace(/\s+/g, '').toUpperCase())) : serials;
  const full = value.length >= quantity;
  const toggle = (serial: string) =>
    onChange(value.includes(serial) ? value.filter((s) => s !== serial) : full ? value : [...value, serial]);
  return (
    <div className="serial-picker">
      <p>
        <b>
          Serial number{quantity > 1 ? 's' : ''}: {value.length} of {quantity} picked
        </b>{' '}
        <small>
          {value.length < quantity ? 'Tap the serial printed on the unit you are handing over.' : '✓ All units picked.'}
        </small>
      </p>
      {serials.length > 10 && (
        <input
          className="serial-picker-filter"
          placeholder="Type last digits to find"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}
      <div className="serial-picker-chips">
        {shown.map((serial) => {
          const on = value.includes(serial);
          return (
            <button
              type="button"
              key={serial}
              aria-pressed={on}
              className={on ? 'on' : ''}
              disabled={!on && full}
              onClick={() => toggle(serial)}
            >
              {serial}
            </button>
          );
        })}
        {!shown.length && <small>No serial in stock matches.</small>}
      </div>
    </div>
  );
}
