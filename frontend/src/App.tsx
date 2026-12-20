import { DocumentMessagePreview } from './components/CustomerMessageActions';
import SmsToast from './components/SmsToast';
import MyPdfLinks from './components/MyPdfLinks';
import SmsMessages, { SmsComposer } from './components/SmsMessages';
import React, { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { AccessProvider, useAccess, canOpen } from './services/access';
import api from './services/api';
import BusinessTools from './components/BusinessTools';
import Suppliers from './components/Suppliers';
import { useUIStore } from './store/index';
import Navigation from './components/Navigation';
import { ShopOverview, StockPurchases, RepairJobs, SalesReports } from './components/ShopOperations';
import Customers from './components/Customers';
import Settings from './components/Settings';
import ShopWorkbench from './components/ShopWorkbench';
import CounterBot from './components/CounterBot';
import ActivityLog from './components/ActivityLog';
import WarrantyLookup from './components/WarrantyLookup';
import AutomationRunner from './components/AutomationRunner';
import { RefreshContext } from './services/liveRefresh';
import { useHashRoute } from './app/router';
import RecordDrawer from './features/records/RecordDrawer';
import VisitsPage from './features/visits/VisitsPage';
import CollectionHub from './features/collections/CollectionHub';
import { ErrorBoundary, Toaster } from './ui';
import MobileBar, { useTableLabels } from './features/mobile/MobileBar';
import AreaBar from './features/shell/AreaBar';
import { useShopName } from './services/shopName';
import { openFind } from './features/shell/CommandPalette';
import SalesInsights from './features/insights/SalesInsights';
import EmiInsights from './features/insights/EmiInsights';
import { Menu, Search } from 'lucide-react';

const App: React.FC = () => {
  const { currentPage } = useUIStore();
  useHashRoute();
  useTableLabels();
  const { staff } = useAccess();
  const { name: shopName } = useShopName();
  const lastRevision = useRef<number | null>(null);
  const pendingRefresh = useRef(false);
  const [view, setView] = useState(0),
    [connected, setConnected] = useState(true),
    [menu, setMenu] = useState(false);
  useEffect(() => {
    let active = true;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    const editing = () =>
      Boolean(document.querySelector('[role=dialog],[role=menu],[data-editing=true],[aria-busy=true],form')) ||
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName || '');
    const refreshWhenReady = () => {
      if (!active || !pendingRefresh.current) return;
      if (editing() || refreshTimer !== null) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        if (!active || editing()) return;
        pendingRefresh.current = false;
        flushSync(() => setView((v) => v + 1));
      }, 100);
    };
    const load = async () => {
      try {
        const response = await api.get('/sync/revision');
        if (!active) return;
        setConnected(true);
        if (lastRevision.current !== null && lastRevision.current !== response.data.revision)
          pendingRefresh.current = true;
        lastRevision.current = response.data.revision;
        refreshWhenReady();
      } catch {
        if (active) setConnected(false);
      }
    };
    const observer = new MutationObserver(refreshWhenReady);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-editing', 'aria-busy'],
    });
    const onBlur = () => setTimeout(refreshWhenReady, 0);
    document.addEventListener('focusout', onBlur);
    void load();
    const timer = setInterval(load, 5000);
    return () => {
      active = false;
      clearInterval(timer);
      if (refreshTimer !== null) clearTimeout(refreshTimer);
      observer.disconnect();
      document.removeEventListener('focusout', onBlur);
    };
  }, []);
  useEffect(() => {
    setMenu(false);
  }, [currentPage]);
  useEffect(() => {
    if (import.meta.env.VITE_FIREBASE_ONLY !== '1' || !import.meta.env.VITE_BUILD_ID) return;
    let active = true,
      pending = false,
      checking = false;
    let reloadTimer: ReturnType<typeof setTimeout> | null = null;
    const editing = () =>
      Boolean(document.querySelector('[role=dialog],[role=menu],[data-editing=true],[aria-busy=true],form')) ||
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName || '');
    const reloadWhenReady = () => {
      if (!active || !pending || editing() || reloadTimer !== null) return;
      reloadTimer = setTimeout(() => {
        reloadTimer = null;
        if (active && pending && !editing()) window.location.reload();
      }, 200);
    };
    const check = async () => {
      if (!active || checking || document.visibilityState === 'hidden') return;
      checking = true;
      try {
        const response = await fetch('/shopsuite-app.json', { cache: 'no-store' });
        if (response.ok) {
          const release = await response.json();
          if (
            active &&
            release.mode === 'firebase-free' &&
            release.buildId &&
            release.buildId !== import.meta.env.VITE_BUILD_ID
          )
            pending = true;
        }
        reloadWhenReady();
      } catch {
        /* Check again when connected; keep drafts and the saved login. */
      } finally {
        checking = false;
      }
    };
    const observer = new MutationObserver(reloadWhenReady);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-editing', 'aria-busy'],
    });
    document.addEventListener('focusout', reloadWhenReady);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    void check();
    const timer = setInterval(check, 60000);
    return () => {
      active = false;
      clearInterval(timer);
      if (reloadTimer !== null) clearTimeout(reloadTimer);
      observer.disconnect();
      document.removeEventListener('focusout', reloadWhenReady);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, []);

  const renderPage = () => {
    if (staff && !canOpen(staff.role, currentPage))
      return staff.role === 'technician' ? <RepairJobs /> : <ShopOverview />;
    switch (currentPage) {
      case 'suppliers':
        return <Suppliers />;
      case 'activity':
        return <ActivityLog />;
      case 'warranty':
        return <WarrantyLookup />;
      case 'cashbook':
      case 'reminders':
      case 'backups':
        return <BusinessTools key={currentPage} section={currentPage} />;
      case 'dashboard':
        return <ShopOverview />;
      case 'billing':
        return <ShopWorkbench key={currentPage} mode="billing" />;
      case 'estimates':
        return <ShopWorkbench key={currentPage} mode="estimates" />;
      case 'inventory':
        return <ShopWorkbench key={currentPage} mode="inventory" />;
      case 'credit':
        return <ShopWorkbench key={currentPage} mode="credit" />;
      case 'purchases':
        return <StockPurchases />;
      case 'repairs':
        return <RepairJobs />;
      case 'emi-reports':
        return <CollectionHub tab="reports" bare />;
      case 'emi-dashboard':
      case 'emi-insights':
        return <EmiInsights />;
      case 'insights':
        return <SalesInsights />;
      case 'sms':
        return <SmsMessages />;
      case 'pdf-links':
        return <MyPdfLinks />;
      case 'customers':
        return <Customers />;
      case 'emis':
        return <CollectionHub tab="plans" bare />;
      case 'payments':
        return <CollectionHub tab="payments" bare />;
      case 'collections':
        return <CollectionHub bare />;
      case 'visits':
        return <VisitsPage />;
      case 'emi-history':
        return <CollectionHub tab="history" bare />;
      case 'reports':
        return <SalesReports />;
      case 'settings':
        return <Settings />;
      default:
        return <ShopOverview />;
    }
  };

  return (
    <div className={`shop-app ${menu ? 'menu-open' : ''}`}>
      <header className="mobile-header">
        <button aria-label="Open navigation" aria-expanded={menu} onClick={() => setMenu((v) => !v)}>
          <Menu size={22} />
        </button>
        <img className="mobile-brand" src="/brand-mark.svg" alt="" width={28} height={28} />
        <strong>{shopName}</strong>
        <span className={connected ? 'shop-online' : 'shop-offline'}>{connected ? 'Connected' : 'Offline'}</span>
        <button aria-label="Find" onClick={openFind}>
          <Search size={20} />
        </button>
      </header>
      {menu && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setMenu(false)} />}
      <Navigation />
      <SmsComposer />
      <SmsToast />
      <DocumentMessagePreview />
      <CounterBot />
      <AutomationRunner />
      <div className="shop-content">
        <AreaBar />
        {!connected && (
          <div role="status" className="connection-banner">
            Shop connection unavailable. Keep this window open; reconnect before saving. Your sign-in is retained.
          </div>
        )}
        {/* A data change reloads the page's records in place; the page itself (search,
            filters, scroll position) is kept. */}
        <RefreshContext.Provider value={view}>
          <ErrorBoundary key={currentPage} name={currentPage}>
            {renderPage()}
          </ErrorBoundary>
          <ErrorBoundary name="record">
            <RecordDrawer />
          </ErrorBoundary>
        </RefreshContext.Provider>
        <Toaster />
        <MobileBar onMore={() => setMenu(true)} menuOpen={menu} />
      </div>
    </div>
  );
};

export default function AuthenticatedApp() {
  return (
    <AccessProvider>
      <App />
    </AccessProvider>
  );
}
