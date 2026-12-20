import type { PageId } from '../store/index';

// The app's map: six areas (hubs), each a row of tabs. Every page id the app
// has ever had keeps its address; this file only decides where it is listed.
// The rail, the phone bar, the tab row and search all read from here.

export type HubId = 'today' | 'sell' | 'collect' | 'stock' | 'insights' | 'shop';

export interface NavTab {
  /** Unique within the app; used for keys and tests. */
  id: string;
  page: PageId;
  /** Page options that pick this tab, for example the Collections queue. */
  params?: Record<string, string>;
  label: string;
  /** One line for search results: what you do there. */
  hint: string;
  /** Extra words search should match. */
  keywords?: string;
}
export interface Hub {
  id: HubId;
  label: string;
  /** lucide-react icon name, resolved in the component. */
  icon: string;
  tabs: NavTab[];
}

export const HUBS: Hub[] = [
  {
    id: 'today',
    label: 'Today',
    icon: 'Home',
    tabs: [
      {
        id: 'overview',
        page: 'dashboard',
        label: 'Today',
        hint: 'Sales, dues, stock and repairs for today',
        keywords: 'dashboard home overview',
      },
    ],
  },
  {
    id: 'sell',
    label: 'Sell',
    icon: 'Receipt',
    tabs: [
      {
        id: 'bills',
        page: 'billing',
        label: 'Bills',
        hint: 'Make a bill, take a payment, print or share',
        keywords: 'invoice sales gst billing',
      },
      {
        id: 'estimates',
        page: 'estimates',
        label: 'Estimates',
        hint: 'Quotations that turn into bills',
        keywords: 'quotation quote estimate',
      },
      {
        id: 'customers',
        page: 'customers',
        label: 'Customers',
        hint: 'Customer details and history',
        keywords: 'people contacts',
      },
      {
        id: 'khata',
        page: 'credit',
        label: 'Khata',
        hint: 'Credit accounts, balances and account payments',
        keywords: 'credit ledger udhaar dues khatabook',
      },
    ],
  },
  {
    id: 'collect',
    label: 'Collect',
    icon: 'IndianRupee',
    tabs: [
      {
        id: 'overdue',
        page: 'collections',
        label: 'Overdue',
        hint: 'Installments past their due date',
        keywords: 'emi late collect',
      },
      {
        id: 'due-today',
        page: 'collections',
        params: { tab: 'today' },
        label: 'Due today',
        hint: 'Installments due today',
        keywords: 'emi collect',
      },
      {
        id: 'coming-up',
        page: 'collections',
        params: { tab: 'upcoming' },
        label: 'Coming up',
        hint: 'Installments due in the next days',
        keywords: 'emi upcoming',
      },
      {
        id: 'promises',
        page: 'collections',
        params: { tab: 'promises' },
        label: 'Promises',
        hint: 'Customers who promised to pay',
        keywords: 'promise to pay',
      },
      {
        id: 'visits',
        page: 'visits',
        label: 'Visits',
        hint: 'Plan and record customer visits',
        keywords: 'field visit route',
      },
      {
        id: 'reminders',
        page: 'reminders',
        label: 'Reminders',
        hint: 'Remind customers about dues',
        keywords: 'sms whatsapp reminder',
      },
      {
        id: 'plans',
        page: 'emis',
        label: 'Plans',
        hint: 'All installment plans',
        keywords: 'emi plan installment autopay',
      },
      {
        id: 'payments',
        page: 'payments',
        label: 'Payments',
        hint: 'Every installment, paid or not',
        keywords: 'emi payment receipt',
      },
      {
        id: 'history',
        page: 'emi-history',
        label: 'History',
        hint: 'Who recorded which payment, and when',
        keywords: 'audit installment history',
      },
    ],
  },
  {
    id: 'stock',
    label: 'Stock & service',
    icon: 'Boxes',
    tabs: [
      {
        id: 'products',
        page: 'inventory',
        label: 'Products',
        hint: 'Catalogue, prices and stock',
        keywords: 'inventory items stock',
      },
      {
        id: 'purchases',
        page: 'purchases',
        label: 'Purchases',
        hint: 'Stock in from suppliers, scan a bill',
        keywords: 'purchase stock in challan scan',
      },
      {
        id: 'suppliers',
        page: 'suppliers',
        label: 'Suppliers',
        hint: 'Supplier bills, payments and visits',
        keywords: 'vendor distributor',
      },
      {
        id: 'repairs',
        page: 'repairs',
        label: 'Repairs',
        hint: 'Service jobs from receipt to delivery',
        keywords: 'service repair job',
      },
      {
        id: 'warranty',
        page: 'warranty',
        label: 'Warranty & serials',
        hint: 'Look up a serial or warranty',
        keywords: 'serial warranty imei',
      },
    ],
  },
  {
    id: 'insights',
    label: 'Insights',
    icon: 'BarChart3',
    tabs: [
      {
        id: 'sales-insights',
        page: 'insights',
        label: 'Sales',
        hint: 'Sales, profit and margins by period, category and product',
        keywords: 'analytics report profit margin',
      },
      {
        id: 'emi-insights',
        page: 'emi-insights',
        label: 'Installments',
        hint: 'Outstanding, overdue, collections, defaults and dues ahead',
        keywords: 'emi analytics dashboard collection',
      },
      {
        id: 'gst',
        page: 'reports',
        label: 'GST & bills',
        hint: 'GSTR-1, GSTR-3B, profit tables and return credits',
        keywords: 'gst gstr report export',
      },
      {
        id: 'cashbook',
        page: 'cashbook',
        label: 'Cashbook',
        hint: 'Daily cash, spending and closing balance',
        keywords: 'expenses cash',
      },
      {
        id: 'emi-reports',
        page: 'emi-reports',
        label: 'Installment exports',
        hint: 'Due lists, defaulters and CSV exports',
        keywords: 'emi report csv defaulters',
      },
    ],
  },
  {
    id: 'shop',
    label: 'Shop',
    icon: 'Settings',
    tabs: [
      {
        id: 'settings',
        page: 'settings',
        label: 'Settings',
        hint: 'Shop, bill, staff and device settings',
        keywords: 'settings staff gst printer pin',
      },
      { id: 'sms', page: 'sms', label: 'Messages', hint: 'SMS sent and message templates', keywords: 'sms templates' },
      {
        id: 'pdf-links',
        page: 'pdf-links',
        label: 'PDF links',
        hint: 'Bill and receipt links you shared',
        keywords: 'pdf share link',
      },
      { id: 'backups', page: 'backups', label: 'Backups', hint: 'Snapshots and restore', keywords: 'backup restore' },
      { id: 'activity', page: 'activity', label: 'Activity log', hint: 'Who changed what', keywords: 'audit log' },
    ],
  },
];

/** Old page ids that now open another page's tab. */
const ALIASES: Partial<Record<PageId, PageId>> = { 'emi-dashboard': 'emi-insights' };

export const ALL_TABS = HUBS.flatMap((hub) => hub.tabs.map((tab) => ({ ...tab, hub: hub.id })));

/** The hub and tab for a page and its options. */
export function locate(page: PageId, params: Record<string, string> = {}) {
  const target = ALIASES[page] || page;
  const candidates = ALL_TABS.filter((t) => t.page === target);
  const tab =
    candidates.find((t) => t.params && Object.entries(t.params).every(([k, v]) => params[k] === v)) ||
    candidates.find((t) => !t.params) ||
    candidates[0];
  const hub = HUBS.find((h) => h.id === tab?.hub) || HUBS[0];
  return { hub, tab: tab || hub.tabs[0] };
}

/** Hubs and tabs one role may open. A hub with no allowed tab is left out. */
export function visibleHubs(allowed: (page: string) => boolean) {
  return HUBS.map((hub) => ({ ...hub, tabs: hub.tabs.filter((t) => allowed(t.page)) })).filter(
    (hub) => hub.tabs.length,
  );
}
