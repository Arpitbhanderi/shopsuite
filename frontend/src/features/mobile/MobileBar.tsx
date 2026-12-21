import { useEffect, useRef, useState } from 'react';
import { BarChart3, Bot, Boxes, CalendarPlus, Home, IndianRupee, Menu, Plus, Receipt, ScanLine, Search, Settings, Wrench, X } from 'lucide-react';
import { OPEN_BOT_EVENT } from '../../components/CounterBot';
import type { LucideIcon } from 'lucide-react';
import { useUIStore, type PageId } from '../../store/index';
import { locate, visibleHubs, type Hub } from '../../app/navigation';
import { openFind } from '../shell/CommandPalette';
import { canOpen, useAccess } from '../../services/access';
import { PlanVisitDialog } from '../visits/VisitList';

// Phone navigation: a bottom bar with the four most used places, a raised "+"
// for one-tap actions, and More for the full menu. Hidden on wider screens (ui.css).

// Phone tabs follow the app map: the first areas this person may open, with
// More for the rest. A technician gets Sell (customers) and Stock & service.
const ICONS: Record<string, LucideIcon> = { Home, Receipt, IndianRupee, Boxes, BarChart3, Settings };

interface Action {
  id: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  page: PageId;
  run: () => void;
}

export default function MobileBar({ onMore, menuOpen = false }: { onMore: () => void; menuOpen?: boolean }) {
  const { currentPage, pageParams, setCurrentPage } = useUIStore();
  const { staff } = useAccess();
  const [sheet, setSheet] = useState(false);
  const [visit, setVisit] = useState(false);
  const allowed = (page: string) => !staff || canOpen(staff.role, page);
  useEffect(() => setSheet(false), [currentPage]);
  const plus = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  // The sheet is a small modal: focus moves into it, Escape closes it, and focus returns to "+".
  useEffect(() => {
    if (!sheet) return;
    sheetRef.current?.querySelector<HTMLButtonElement>('.ui-quick > button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setSheet(false);
      }
    };
    window.addEventListener('keydown', onKey);
    const back = plus.current;
    return () => {
      window.removeEventListener('keydown', onKey);
      const at = document.activeElement;
      if (back && document.contains(back) && (!at || at === document.body)) back.focus();
    };
  }, [sheet]);

  // Two areas left of "+", one right of it, then More.
  const tabs = visibleHubs(allowed).slice(0, 3);
  const here = locate(currentPage, pageParams).hub.id;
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
      id: 'find',
      label: 'Find',
      hint: 'Customer, bill, product, serial',
      icon: Search,
      page: 'dashboard',
      run: () => (setSheet(false), openFind()),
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
      id: 'bot',
      label: 'Counter Bot',
      hint: 'Ask about stock, prices, dues',
      icon: Bot,
      page: 'dashboard',
      run: () => (setSheet(false), window.dispatchEvent(new Event(OPEN_BOT_EVENT))),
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
  const actions = list.filter((a) => a.id === 'find' || a.id === 'bot' || allowed(a.page));

  const tab = (hub: Hub) => {
    const Icon = ICONS[hub.icon] || Home;
    const first = hub.tabs[0];
    return (
      <button
        key={hub.id}
        className="ui-mbar-tab"
        aria-current={here === hub.id ? 'page' : undefined}
        onClick={() => setCurrentPage(first.page, first.params || {})}
      >
        <Icon size={22} />
        <span>{hub.id === 'stock' ? 'Stock' : hub.label}</span>
      </button>
    );
  };

  return (
    <>
      {visit && <PlanVisitDialog onClose={() => setVisit(false)} />}
      {sheet && (
        <div className="ui-sheet-layer">
          <button className="ui-sheet-scrim" aria-label="Close quick actions" onClick={() => setSheet(false)} />
          <div className="ui-sheet" role="dialog" aria-modal="true" aria-label="Quick actions" ref={sheetRef}>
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
            ref={plus}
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
        <button
          className="ui-mbar-tab"
          aria-expanded={menuOpen}
          aria-current={!tabs.slice(0, 3).some((h) => h.id === here) ? 'page' : undefined}
          onClick={onMore}
        >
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
