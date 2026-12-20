import { formatDate } from '../../utils';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Boxes, FileText, IndianRupee, LayoutGrid, ScanLine, Search, User, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useUIStore, type EntityKind, type PageId } from '../../store/index';
import { canOpen, useAccess } from '../../services/access';
import { useShopData } from '../../data/shopData';
import { smartRank } from '../../services/smartSearch';
import { ALL_TABS, HUBS } from '../../app/navigation';
import { money } from '../../components/ShopUI';

// Find anything: a page, a customer, a bill, a product, a plan or a serial.
// Opens with Ctrl+K (Cmd+K), "/" or the Find button. Records open in the side
// drawer, so the page behind stays as it was.

export const FIND_EVENT = 'shopsuite-find';
/** Opens Find from anywhere (the phone bar uses it). */
export const openFind = () => window.dispatchEvent(new Event(FIND_EVENT));

interface Result {
  key: string;
  group: string;
  icon: LucideIcon;
  title: string;
  detail: string;
  run: () => void;
}

const PER_GROUP = 5;

export default function CommandPalette({ onClose }: { onClose: () => void }) {
  const { setCurrentPage, openEntity } = useUIStore();
  const { staff } = useAccess();
  const allowed = (page: string) => !staff || canOpen(staff.role, page);
  const { customers, invoices, products, emis, loading } = useShopData(['customers', 'invoices', 'products', 'emis']);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<Element | null>(document.activeElement);

  useEffect(() => {
    input.current?.focus();
    const back = opener.current;
    return () => {
      if (back instanceof HTMLElement && document.contains(back)) back.focus();
    };
  }, []);

  const results = useMemo<Result[]>(() => {
    const q = query.trim();
    const go = (page: PageId, params?: Record<string, string>) => () => (setCurrentPage(page, params || {}), onClose());
    const open = (kind: EntityKind, id: string) => () => (openEntity(kind, id), onClose());
    const hubLabel = (id: string) => HUBS.find((h) => h.id === id)?.label || '';
    const pages = ALL_TABS.filter((t) => allowed(t.page));
    const out: Result[] = [];
    const rankedPages = q
      ? smartRank(pages, q, (t) => `${t.label} ${hubLabel(t.hub)} ${t.hint} ${t.keywords || ''}`)
      : [];
    rankedPages.slice(0, q ? PER_GROUP : 0).forEach((t) =>
      out.push({
        key: `page:${t.id}`,
        group: 'Go to',
        icon: LayoutGrid,
        title: t.label === hubLabel(t.hub) ? t.label : `${hubLabel(t.hub)}: ${t.label}`,
        detail: t.hint,
        run: go(t.page, t.params),
      }),
    );
    if (!q) {
      // With nothing typed, offer the everyday places.
      ['bills', 'overdue', 'khata', 'products', 'sales-insights', 'emi-insights']
        .map((id) => pages.find((t) => t.id === id))
        .filter(Boolean)
        .forEach((t) =>
          out.push({
            key: `page:${t!.id}`,
            group: 'Go to',
            icon: LayoutGrid,
            title: `${hubLabel(t!.hub)}: ${t!.label}`,
            detail: t!.hint,
            run: go(t!.page, t!.params),
          }),
        );
      return out;
    }
    if (allowed('customers'))
      smartRank(customers, q, (c) => `${c.name} ${c.mobile || ''} ${c.city || ''} ${c.address || ''}`)
        .slice(0, PER_GROUP)
        .forEach((c) =>
          out.push({
            key: `customer:${c.id}`,
            group: 'Customers',
            icon: User,
            title: c.name,
            detail: [c.mobile, c.city].filter(Boolean).join(', '),
            run: open('customer', c.id),
          }),
        );
    if (allowed('billing'))
      smartRank(
        invoices.filter((i) => !i.deleted_at),
        q,
        (i) => `${i.number} ${i.customer_name || ''} ${i.customer_mobile || ''}`,
      )
        .slice(0, PER_GROUP)
        .forEach((i) =>
          out.push({
            key: `invoice:${i.id}`,
            group: 'Bills',
            icon: FileText,
            title: `${i.number}, ${i.customer_name || 'Walk-in'}`,
            detail: `${formatDate(i.issue_date)}, ${money(Number(i.total) || 0)}${Number(i.remaining_amount) > 0 ? `, ${money(Number(i.remaining_amount))} due` : ''}`,
            run: open('invoice', i.id),
          }),
        );
    if (allowed('inventory'))
      smartRank(
        products.filter((p: any) => !p.deleted_at),
        q,
        (p) => `${p.name} ${p.sku || ''} ${p.model_number || ''} ${p.brand || ''} ${p.category || ''}`,
      )
        .slice(0, PER_GROUP)
        .forEach((p) =>
          out.push({
            key: `product:${p.id}`,
            group: 'Products',
            icon: Boxes,
            title: p.name,
            detail: `${money(Number(p.price) || 0)}, ${Number(p.stock) || 0} ${p.unit || 'Nos'} in stock`,
            run: open('product', p.id),
          }),
        );
    if (allowed('collections'))
      smartRank(emis, q, (e) => `${e.customer_name} ${e.product_name} ${e.city || ''} ${e.subscription_id || ''}`)
        .slice(0, PER_GROUP)
        .forEach((e) =>
          out.push({
            key: `plan:${e.id}`,
            group: 'Installment plans',
            icon: IndianRupee,
            title: `${e.customer_name}, ${e.product_name}`,
            detail: `${money(Number(e.emi_amount) || 0)} a month, ${e.subscription_status}`,
            run: open('plan', e.id),
          }),
        );
    if (allowed('warranty') && /^[a-z0-9-]{5,}$/i.test(q) && /\d/.test(q))
      out.push({
        key: `serial:${q}`,
        group: 'Serial numbers',
        icon: ScanLine,
        title: `Look up serial ${q.toUpperCase()}`,
        detail: 'Who bought it and when the warranty ends',
        run: open('serial', q.toUpperCase()),
      });
    return out;
  }, [query, customers, invoices, products, emis, staff]);

  useEffect(() => setActive(0), [query]);
  const pick = (i: number) => results[i]?.run();
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Tab') {
      // Find is a modal: focus stays between the search box and its close button.
      const close = document.getElementById('find-close');
      e.preventDefault();
      (document.activeElement === input.current ? close : input.current)?.focus();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(results.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter' && e.target === input.current) {
      e.preventDefault();
      pick(active);
    }
  };
  useEffect(() => {
    document.getElementById(`find-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  let lastGroup = '';
  return (
    <div className="shop-find-layer">
      <button className="shop-find-scrim" aria-label="Close search" onClick={onClose} tabIndex={-1} />
      <div className="shop-find-panel" role="dialog" aria-modal="true" aria-label="Find" onKeyDown={onKey}>
        <div className="shop-find-bar">
          <label className="shop-find-input">
            <Search size={18} aria-hidden="true" />
            <input
              ref={input}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Customer, mobile, bill number, product, serial or page"
              role="combobox"
              aria-expanded="true"
              aria-controls="find-results"
              aria-activedescendant={results.length ? `find-${active}` : undefined}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <button id="find-close" type="button" className="shop-find-close" aria-label="Close Find" onClick={onClose}>
            <span className="shop-find-close-key">Esc</span>
            <X size={20} aria-hidden="true" className="shop-find-close-icon" />
          </button>
        </div>
        <ul id="find-results" role="listbox" aria-label="Results" className="shop-find-results">
          {results.map((r, i) => {
            const Icon = r.icon;
            const heading = r.group !== lastGroup ? r.group : '';
            lastGroup = r.group;
            return (
              <li key={r.key} role="presentation">
                {heading && <p className="shop-find-group">{heading}</p>}
                <div
                  id={`find-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className="shop-find-option"
                  onMouseMove={() => setActive(i)}
                  onClick={() => pick(i)}
                >
                  <Icon size={17} aria-hidden="true" />
                  <span>
                    <strong>{r.title}</strong>
                    {r.detail && <small>{r.detail}</small>}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
        {query.trim() && !results.length && (
          <p className="shop-find-empty">
            {loading
              ? 'Loading records…'
              : `Nothing matches "${query.trim()}". Try a mobile number, a bill number like INV-0012, or part of a product name.`}
          </p>
        )}
        <p className="shop-find-help">
          <kbd>↑</kbd> <kbd>↓</kbd> to move, <kbd>Enter</kbd> to open
        </p>
      </div>
    </div>
  );
}
