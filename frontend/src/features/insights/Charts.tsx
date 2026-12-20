import type { ReactNode } from 'react';

// Small, honest figures for the Insights pages: bars from zero on one scale,
// values printed on the marks (no legends), and every exact number one tap
// away in a "Show the numbers" table, for keyboards, touch and screen readers.

const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
/** ₹ with Indian digit grouping, no paise. */
export const rupees = (v: number) => `₹${inr.format(Math.round(v || 0))}`;
/** Short form for marks: ₹4.2L, ₹1.1Cr, ₹850. */
export function shortRupees(v: number) {
  const n = Math.abs(v || 0);
  const sign = v < 0 ? '-' : '';
  if (n >= 1e7) return `${sign}₹${(n / 1e7).toFixed(n >= 1e8 ? 0 : 1)}Cr`;
  if (n >= 1e5) return `${sign}₹${(n / 1e5).toFixed(n >= 1e6 ? 0 : 1)}L`;
  if (n >= 1e3) return `${sign}₹${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k`;
  return `${sign}₹${Math.round(n)}`;
}
export const percent = (v: number | null | undefined, digits = 0) =>
  v === null || v === undefined || !Number.isFinite(v) ? 'Not known' : `${(v * 100).toFixed(digits)}%`;

/** A money figure set like a ledger entry: the rupee sign smaller, tabular digits. */
export function Amount({ value, total = false }: { value: number; total?: boolean }) {
  return (
    <span className={`ins-amount${total ? ' ins-total' : ''}`}>
      <span className="ins-rupee">₹</span>
      {inr.format(Math.round(value || 0))}
    </span>
  );
}

/** Change against the previous period, in words a shopkeeper would say. */
export function Change({
  value,
  goodWhenUp = true,
  against,
}: {
  value: number | null;
  goodWhenUp?: boolean;
  against: string;
}) {
  if (value === null || !Number.isFinite(value))
    return <small className="ins-change">Nothing to compare with in the {against}</small>;
  const up = value > 0.0005,
    down = value < -0.0005;
  const tone = !up && !down ? '' : up === goodWhenUp ? 'ui-good' : 'ui-bad';
  return (
    <small className={`ins-change ${tone}`}>
      {up ? 'Up' : down ? 'Down' : 'Same as'}{' '}
      {up || down ? `${Math.abs(value * 100).toFixed(Math.abs(value) < 0.1 ? 1 : 0)}% on` : ''} the {against}
    </small>
  );
}

/** One ruled row of the page's key figures. */
export function LedgerStrip({ children, label }: { children: ReactNode; label: string }) {
  return (
    <section className="ins-strip" aria-label={label}>
      {children}
    </section>
  );
}
export function LedgerFigure({
  label,
  children,
  note,
  tone,
}: {
  label: string;
  children: ReactNode;
  note?: ReactNode;
  tone?: 'bad' | 'good' | 'warn';
}) {
  return (
    <div className={`ins-figure${tone ? ' ui-' + tone : ''}`}>
      <span>{label}</span>
      <strong>{children}</strong>
      {note}
    </div>
  );
}

export interface Column {
  key: string;
  label: string;
  value: number;
  /** A part of value drawn darker inside the same bar (for example AutoPay). */
  part?: number;
  /** A second bar beside the first, on the same scale (for example collected beside due). */
  pair?: number;
  emphasis?: boolean;
  /** The full reading for this column, in the numbers table and the hover tip. */
  title?: string;
}

/**
 * Columns from zero on one scale. Values sit above the bars; only every n-th
 * label is printed when there are many columns.
 */
export function Columns({
  data,
  name,
  format = shortRupees,
  valueLabel = 'Amount',
  partLabel,
  pairLabel,
  height = 168,
}: {
  data: Column[];
  name: string;
  format?: (v: number) => string;
  valueLabel?: string;
  partLabel?: string;
  pairLabel?: string;
  height?: number;
}) {
  const max = Math.max(1, ...data.map((d) => Math.max(d.value, d.pair || 0)));
  const every = data.length > 16 ? Math.ceil(data.length / 8) : 1;
  const peak = data.reduce((best, d, i) => (d.value > (data[best]?.value ?? -1) ? i : best), 0);
  const showValues = data.length <= 14;
  return (
    <figure className="ins-columns" data-picture>
      <div className="ins-columns-plot" style={{ height }} aria-hidden="true">
        {data.map((d, i) => (
          <div
            key={d.key}
            className={`ins-col${d.emphasis ? ' is-emphasis' : ''}`}
            title={d.title || `${d.label}: ${format(d.value)}`}
          >
            <div className="ins-col-bars">
              <div className="ins-bar" style={{ height: `${(d.value / max) * 100}%` }}>
                {(showValues || i === peak) && d.value > 0 && <span className="ins-bar-value">{format(d.value)}</span>}
                {!!d.part && <i style={{ height: `${d.value ? (d.part / d.value) * 100 : 0}%` }} />}
              </div>
              {d.pair !== undefined && (
                <div className="ins-bar ins-bar-pair" style={{ height: `${(d.pair / max) * 100}%` }} />
              )}
            </div>
            <span className="ins-col-label">{i % every === 0 || i === data.length - 1 ? d.label : ''}</span>
          </div>
        ))}
      </div>
      {(partLabel || pairLabel) && (
        <figcaption className="ins-key" aria-hidden="true">
          <span>
            <i className="ins-key-main" /> {valueLabel}
          </span>
          {partLabel && (
            <span>
              <i className="ins-key-part" /> {partLabel}
            </span>
          )}
          {pairLabel && (
            <span>
              <i className="ins-key-pair" /> {pairLabel}
            </span>
          )}
        </figcaption>
      )}
      <details className="ins-numbers">
        <summary>Show the numbers</summary>
        <table className="shop-table ins-table">
          <caption>{name}</caption>
          <thead>
            <tr>
              <th>Period</th>
              <th>{valueLabel}</th>
              {partLabel && <th>{partLabel}</th>}
              {pairLabel && <th>{pairLabel}</th>}
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.key}>
                <td>{d.title || d.label}</td>
                <td className="num">{rupees(d.value)}</td>
                {partLabel && <td className="num">{rupees(d.part || 0)}</td>}
                {pairLabel && <td className="num">{rupees(d.pair || 0)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

/** Rows with a bar for each row's share, the value at the bar's end. */
export function ShareRows({
  rows,
  format = rupees,
  empty,
}: {
  rows: Array<{
    key: string;
    label: ReactNode;
    value: number;
    share: number;
    note?: ReactNode;
    tone?: 'bad' | 'warn' | 'good';
  }>;
  format?: (v: number) => string;
  empty: string;
}) {
  if (!rows.length || rows.every((r) => !r.value)) return <p className="ins-empty">{empty}</p>;
  const max = Math.max(...rows.map((r) => r.share), 0.0001);
  return (
    <ul className="ins-shares">
      {rows.map((r) => (
        <li key={r.key} className={r.tone ? `ui-${r.tone}` : undefined}>
          <span className="ins-share-label">{r.label}</span>
          <span className="ins-share-track" aria-hidden="true">
            <span style={{ width: `${(r.share / max) * 100}%` }} />
          </span>
          <span className="ins-share-value">
            {format(r.value)}
            <small>{percent(r.share)}</small>
          </span>
          {r.note && <small className="ins-share-note">{r.note}</small>}
        </li>
      ))}
    </ul>
  );
}

/** A titled block on an Insights page. The finding goes in the title. */
export function Panel({
  title,
  detail,
  children,
  action,
  wide = false,
}: {
  title: string;
  detail?: ReactNode;
  children: ReactNode;
  action?: ReactNode;
  wide?: boolean;
}) {
  return (
    <section className={`ins-panel${wide ? ' is-wide' : ''}`}>
      <header>
        <div>
          <h2>{title}</h2>
          {detail && <p>{detail}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}
