import { useEffect } from 'react';
import { useUIStore, type EntityKind, type PageId } from '../store/index';

// Keeps the open page and record in the address bar, so Back works, a link can
// be shared, and the Android app's back button closes a drawer first.
//   #/billing                       a page
//   #/collections?tab=overdue       a page with options
//   #/billing?open=invoice:ID       a page with a record drawer open
//   #/invoices/ID  #/customers/ID  #/plans/ID  #/serials/SN  #/products/ID   shortcuts

export const PAGES: PageId[] = [
  'activity', 'warranty', 'pdf-links', 'sms', 'cashbook', 'suppliers', 'reminders', 'backups', 'dashboard', 'credit',
  'purchases', 'repairs', 'emi-reports', 'emi-dashboard', 'emi-history', 'billing', 'estimates', 'inventory',
  'customers', 'emis', 'payments', 'reports', 'settings', 'collections', 'visits', 'insights', 'emi-insights',
];
const KINDS: EntityKind[] = ['customer', 'invoice', 'plan', 'serial', 'product'];
/** Short addresses for one record, and the page shown behind its drawer. */
const SHORTCUTS: Record<string, [EntityKind, PageId]> = {
  invoices: ['invoice', 'billing'],
  customers: ['customer', 'customers'],
  plans: ['plan', 'collections'],
  serials: ['serial', 'warranty'],
  products: ['product', 'inventory'],
};

export function parseHash(hash: string) {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  const params = Object.fromEntries(new URLSearchParams(query));
  let page: PageId | null = null;
  let entity: { kind: EntityKind; id: string } | null = null;
  if (parts[0] && SHORTCUTS[parts[0]] && parts[1]) {
    const [kind, behind] = SHORTCUTS[parts[0]];
    entity = { kind, id: parts[1] };
    page = behind;
  } else if (PAGES.includes(parts[0] as PageId)) page = parts[0] as PageId;
  const open = params.open;
  delete params.open;
  if (open) {
    const at = open.indexOf(':');
    const kind = open.slice(0, at) as EntityKind;
    if (at > 0 && KINDS.includes(kind)) entity = { kind, id: open.slice(at + 1) };
  }
  return { page, params, entity };
}

export function buildHash(page: PageId, params: Record<string, string>, entity: { kind: EntityKind; id: string } | null) {
  const query = new URLSearchParams(params);
  if (entity) query.set('open', `${entity.kind}:${entity.id}`);
  const text = query.toString();
  return `#/${page}${text ? '?' + text : ''}`;
}

/** Call once in the app shell. */
export function useHashRoute() {
  useEffect(() => {
    // True while the open drawer was added as its own history step, so closing it goes Back.
    let drawerStep = false;
    // True while the store is being set from the address, so the address is only tidied, not pushed.
    let applying = false;
    const apply = () => {
      const { page, params, entity } = parseHash(window.location.hash);
      if (!page) return;
      if (!entity) drawerStep = false;
      applying = true;
      useUIStore.setState({ currentPage: page, pageParams: params, entity });
      applying = false;
    };
    apply();
    window.addEventListener('hashchange', apply);
    const stop = useUIStore.subscribe((state, before) => {
      const next = buildHash(state.currentPage, state.pageParams, state.entity);
      if (next === window.location.hash) return;
      if (applying) return history.replaceState(null, '', next);
      const closedDrawer = before.entity && !state.entity && before.currentPage === state.currentPage;
      if (closedDrawer && drawerStep) {
        drawerStep = false;
        history.back();
        return;
      }
      const openedDrawer = !before.entity && state.entity && before.currentPage === state.currentPage;
      if (state.entity && before.entity && before.currentPage === state.currentPage) history.replaceState(null, '', next);
      else history.pushState(null, '', next);
      drawerStep = !!openedDrawer || (drawerStep && !!state.entity);
    });
    return () => {
      window.removeEventListener('hashchange', apply);
      stop();
    };
  }, []);
}
