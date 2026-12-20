import { useEffect, useRef, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { useUIStore } from '../../store/index';
import { canOpen, useAccess } from '../../services/access';
import { locate, visibleHubs } from '../../app/navigation';
import CommandPalette, { FIND_EVENT } from './CommandPalette';

// The bar above every page: the open area's tabs, Find (Ctrl+K) and New bill.
// It replaces the long sidebar list, so each page is two steps away at most:
// area in the rail, tab here, or one search.

export default function AreaBar() {
  const { currentPage, pageParams, setCurrentPage } = useUIStore();
  const { staff } = useAccess();
  const allowed = (page: string) => !staff || canOpen(staff.role, page);
  const { hub, tab } = locate(currentPage, pageParams);
  const tabs = visibleHubs(allowed).find((h) => h.id === hub.id)?.tabs || [];
  const [finding, setFinding] = useState(false);
  const row = useRef<HTMLElement>(null);
  // On a phone the tab row scrolls: keep the open tab in view.
  useEffect(() => {
    row.current?.querySelector('[aria-current=page]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [tab.id]);

  useEffect(() => {
    const typing = () => {
      const el = document.activeElement as HTMLElement | null;
      return !!el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable);
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setFinding(true);
      } else if (e.key === '/' && !typing() && !document.querySelector('[role=dialog]')) {
        e.preventDefault();
        setFinding(true);
      }
    };
    const open = () => setFinding(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener(FIND_EVENT, open);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(FIND_EVENT, open);
    };
  }, []);

  return (
    <header className={`shop-areabar${tabs.length > 1 ? '' : ' is-single'}`}>
      {tabs.length > 1 ? (
        <nav className="shop-tabs" aria-label={hub.label} ref={row}>
          {tabs.map((t) => (
            <button
              key={t.id}
              aria-current={t.id === tab.id ? 'page' : undefined}
              onClick={() => setCurrentPage(t.page, t.params || {})}
            >
              {t.label}
            </button>
          ))}
        </nav>
      ) : (
        <span className="shop-areabar-title">{hub.label}</span>
      )}
      <div className="shop-areabar-actions">
        <button className="shop-find" onClick={() => setFinding(true)} aria-keyshortcuts="Control+K">
          <Search size={16} aria-hidden="true" />
          <span>Find</span>
          <kbd>Ctrl K</kbd>
        </button>
        {allowed('billing') && (
          <button className="shop-primary shop-new-bill" onClick={() => setCurrentPage('billing', { new: 'invoice' })}>
            <Plus size={16} aria-hidden="true" />
            New bill
          </button>
        )}
      </div>
      {finding && <CommandPalette onClose={() => setFinding(false)} />}
    </header>
  );
}
