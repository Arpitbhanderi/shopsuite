import { Field } from './ShopUI';
import { segmentProblem, type SegmentFilters as Filters } from '../services/customerSegments';

export default function SegmentFilters({
  value,
  onChange,
  cities,
}: {
  value: Filters;
  onChange: (value: Filters) => void;
  cities: string[];
}) {
  const patch = (key: keyof Filters, text: string) => onChange({ ...value, [key]: text });
  return (
    <div className="segment-panel">
      <div className="segment-fields">
        <Field label="City">
          <select value={value.city} onChange={(e) => patch('city', e.target.value)}>
            <option value="">All cities</option>
            {cities.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
        <Field label="Minimum balance ₹">
          <input
            type="number"
            min="0"
            value={value.min}
            placeholder="Any"
            onChange={(e) => patch('min', e.target.value)}
          />
        </Field>
        <Field label="Maximum balance ₹">
          <input
            type="number"
            min="0"
            value={value.max}
            placeholder="Any"
            onChange={(e) => patch('max', e.target.value)}
          />
        </Field>
        <Field label="Purchase activity">
          <select value={value.purchase} onChange={(e) => patch('purchase', e.target.value)}>
            <option value="all">Any purchase date</option>
            <option value="month">Last purchase over 1 month ago</option>
            <option value="days">Last purchase over custom days ago</option>
            <option value="range">Purchased in date range</option>
            <option value="none">No purchases</option>
          </select>
        </Field>
        {value.purchase === 'days' && (
          <Field label="Days since last purchase">
            <input type="number" min="1" step="1" value={value.days} onChange={(e) => patch('days', e.target.value)} />
          </Field>
        )}
        {value.purchase === 'range' && (
          <>
            <Field label="Purchase from">
              <input type="date" value={value.from} onChange={(e) => patch('from', e.target.value)} />
            </Field>
            <Field label="Purchase through">
              <input type="date" value={value.to} onChange={(e) => patch('to', e.target.value)} />
            </Field>
          </>
        )}
        <Field label="Sort customers">
          <select value={value.sort} onChange={(e) => patch('sort', e.target.value)}>
            <option value="balance">Highest balance</option>
            <option value="overdue">Highest overdue</option>
            <option value="name">Customer name</option>
            <option value="oldest">Oldest last purchase</option>
            <option value="latest">Newest last purchase</option>
          </select>
        </Field>
      </div>
      <small>
        Purchase age uses the latest recorded purchase. A date range matches any purchase in that period. Balances are
        credit (khata) dues.
      </small>
      {segmentProblem(value) && (
        <p role="alert" className="text-red-700">
          {segmentProblem(value)}
        </p>
      )}
    </div>
  );
}
