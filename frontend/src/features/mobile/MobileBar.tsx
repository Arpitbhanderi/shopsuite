import { useEffect, useState } from 'react';
import { Boxes, CalendarPlus, Home, IndianRupee, Menu, Plus, Receipt, ScanLine, Users, Wrench, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useUIStore, type PageId } from '../../store/index';
import { canOpen, useAccess } from '../../services/access';
import { PlanVisitDialog } from '../visits/VisitList';

// Phone navigation: a bottom bar with the four most used places, a raised "+"
// for one-tap actions, and More for the full menu. Hidden on wider screens (ui.css).

const HUB: string[] = ['collections', 'emis', 'payments', 'emi-history', 'emi-reports', 'emi-dashboard', 'visits'];
interface Tab {
  page: PageId;
  label: string;
  icon: LucideIcon;
  active?: string[];
}
const TABS: Tab[] = [
  { page: 'dashboard', label: 'Today', icon: Home },
  { page: 'billing', label: 'Billing', icon: Receipt, active: ['billing', 'estimates', 'credit'] },
  { page: 'collections', label: 'Collect', icon: IndianRupee, active: HUB },
  { page: 'inventory', label: 'Stock', icon: Boxes, active: ['inventory', 'purchases'] },
  // Technicians have none of the above; they get repairs and customers.
  { page: 'repairs', label: 'Repairs', icon: Wrench },
  { page: 'customers', label: 'Customers', icon: Users },
];

interface Action {
  id: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  page: PageId;
  run: () => void;
}

export default function MobileBar({ onMore }: { onMore: () => void }) {
  const { currentPage, setCurrentPage } = useUIStore();
  const { staff } = useAccess();
  const [sheet, setSheet] = useState(false);
  const [visit, setVisit] = useState(false);
  const allowed = (page: string) => !staff || canOpen(staff.role, page);
  useEffect(() => setSheet(false), [currentPage]);

  // Two tabs on each side of "+".
  const tabs = TABS.filter((t) => allowed(t.page)).slice(0, 4);
  const list: Action[] = [
    {
      id: 'bill',
      label: 'New bill',
      hint: 'Sell and print',
      icon: Receipt,
      page: 'billing',
      run: () => setCurrentPage('billing', { new: 'invoice' }),
    },
    {
      id: 'collect',
      label: 'Collect payment',
      hint: 'Overdue and due today',
      icon: IndianRupee,
      page: 'collections',
      run: () => setCurrentPage('collections'),
    },
    {
      id: 'visit',
      label: 'Plan a visit',
      hint: 'Collection, delivery, service',
      icon: CalendarPlus,
      page: 'visits',
      run: () => (setSheet(false), setVisit(true)),
    },
    {
      id: 'scan',
      label: 'Scan bill / challan',
      hint: 'Supplier bill to stock',
      icon: ScanLine,
      page: 'purchases',
      run: () => setCurrentPage('purchases', { scan: '1' }),
    },
    {
      id: 'repair',
      label: 'Receive repair',
      hint: 'New service job',
      icon: Wrench,
      page: 'repairs',
      run: () => setCurrentPage('repairs', { new: 'repair' }),
    },
  ];
  const actions = list.filter((a) => allowed(a.page));

  const tab = (t: Tab) => {
    const Icon = t.icon;
    const active = currentPage === t.page || !!t.active?.includes(currentPage);
    return (
      <button
        key={t.page}
        className="ui-mbar-tab"
        aria-current={active ? 'page' : undefined}
        onClick={() => setCurrentPage(t.page)}
      >
        <Icon size={22} />
        <span>{t.label}</span>
      </button>
    );
  };

  return (
    <>
      {visit && <PlanVisitDialog onClose={() => setVisit(false)} />}
      {sheet && (
        <div className="ui-sheet-layer">
          <button className="ui-sheet-scrim" aria-label="Close quick actions" onClick={() => setSheet(false)} />
          <div className="ui-sheet" role="dialog" aria-label="Quick actions">
            <header>
              <strong>Quick actions</strong>
              <button className="ui-icon-button" aria-label="Close" onClick={() => setSheet(false)}>
                <X size={20} />
              </button>
            </header>
            <div className="ui-quick">
              {actions.map((a) => {
                const Icon = a.icon;
                return (
                  <button key={a.id} onClick={a.run}>
                    <span className="ui-quick-icon">
                      <Icon size={22} />
                    </span>
                    <strong>{a.label}</strong>
                    <small>{a.hint}</small>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
      <nav className="ui-mbar" aria-label="Main">
        {tabs.slice(0, 2).map(tab)}
        {actions.length > 0 ? (
          <button
            className="ui-mbar-plus"
            aria-label="Quick actions"
            aria-expanded={sheet}
            onClick={() => setSheet(!sheet)}
          >
            {sheet ? <X size={26} /> : <Plus size={28} />}
          </button>
        ) : (
          <span />
        )}
        {tabs.slice(2, 3).map(tab)}
        <button className="ui-mbar-tab" onClick={onMore}>
          <Menu size={22} />
          <span>More</span>
        </button>
      </nav>
    </>
  );
}

/**
 * On phones, tables become stacked cards; each cell shows its column name.
 * This copies the header text onto every cell (data-label) as tables render.
 */
export function useTableLabels() {
  useEffect(() => {
    let queued = false;
    const label = () => {
      queued = false;
      document.querySelectorAll<HTMLTableElement>('table.shop-table, table.ui-table').forEach((table) => {
        const heads = [...table.querySelectorAll('thead th')].map((th) => (th.textContent || '').trim());
        if (!heads.length) return;
        table.querySelectorAll('tbody tr').forEach((tr) => {
          [...tr.children].forEach((td, i) => {
            const text = heads[i] || '';
            if (td.getAttribute('data-label') !== text) td.setAttribute('data-label', text);
          });
        });
      });
    };
    const queue = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(label);
    };
    label();
    const observer = new MutationObserver(queue);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
}
