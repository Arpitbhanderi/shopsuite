import React, { useEffect, useState } from 'react';
import { useUIStore } from '../store/index';
import {
  BarChart3,
  Users,
  CreditCard,
  FileText,
  Settings,
  Home,
  Cloud,
  CloudOff,
  RefreshCw,
  Boxes,
  ClipboardList,
  Receipt,
  Wallet as WalletIcon,
  ShieldCheck,
  History,
} from 'lucide-react';
import api, { shopAPI } from '../services/api';
import { useAccess, canOpen } from '../services/access';

interface BackupStatus {
  enabled: boolean;
  state: 'disabled' | 'synced' | 'syncing' | 'pending' | 'error';
  lastSyncAt: string | null;
  lastError: string | null;
}

const CloudBackupBadge: React.FC = () => {
  const [status, setStatus] = useState<BackupStatus | null>(null);

  useEffect(() => {
    let active = true;
    const load = () =>
      api
        .get<BackupStatus>('/sync/status')
        .then((res) => {
          if (active) setStatus(res.data);
        })
        .catch(() => {
          if (active) setStatus(null);
        });
    load();
    const timer = setInterval(load, 10000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  if (!status || !status.enabled) {
    return (
      <div className="flex items-center space-x-2 text-gray-500">
        <CloudOff size={16} />
        <span>Local data saved</span>
      </div>
    );
  }

  const time = status.lastSyncAt
    ? new Date(status.lastSyncAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
    : null;

  if (status.state === 'synced') {
    return (
      <div className="flex items-center space-x-2 text-green-400" title="All data is backed up to Firebase">
        <Cloud size={16} />
        <span>Cloud backup saved{time ? ` · ${time}` : ''}</span>
      </div>
    );
  }
  if (status.state === 'syncing' || status.state === 'pending') {
    return (
      <div className="flex items-center space-x-2 text-blue-300">
        <RefreshCw size={16} className="animate-spin" />
        <span>{status.state === 'syncing' ? 'Backing up…' : 'Backup queued'}</span>
      </div>
    );
  }
  return (
    <div
      className="flex items-center space-x-2 text-yellow-400"
      title={status.lastError || 'Will retry automatically when internet is back'}
    >
      <CloudOff size={16} />
      <span>Backup needs attention</span>
    </div>
  );
};

const Navigation: React.FC = () => {
  const { staff, required } = useAccess();
  const { currentPage, setCurrentPage } = useUIStore();

  const [shopName, setShopName] = useState('ShopSuite');
  useEffect(() => {
    const refresh = () => {
      shopAPI
        .settings()
        .then((r) => setShopName(r.data.name))
        .catch(() => {});
    };
    refresh();
    window.addEventListener('shop-settings-updated', refresh);
    return () => window.removeEventListener('shop-settings-updated', refresh);
  }, []);
  const navItems = [
    { id: 'dashboard', label: 'Shop overview', icon: Home, group: 'SHOP' },
    { id: 'billing', label: 'Sales & invoices', icon: Receipt, group: 'SALES' },
    { id: 'estimates', label: 'Estimates & quotations', icon: ClipboardList },
    { id: 'credit', label: 'Credit accounts / Khata', icon: CreditCard },
    { id: 'customers', label: 'Customers', icon: Users },
    { id: 'inventory', label: 'Products & stock', icon: Boxes, group: 'STOCK & SERVICE' },
    { id: 'purchases', label: 'Purchases & stock in', icon: Boxes },
    { id: 'repairs', label: 'Repairs & service', icon: Settings },
    { id: 'warranty', label: 'Warranty & serial lookup', icon: ShieldCheck },
    { id: 'emi-dashboard', label: 'Installment dashboard', icon: Home, group: 'INSTALLMENTS' },
    { id: 'emis', label: 'Installment plans', icon: CreditCard },
    { id: 'payments', label: 'Installment payments', icon: FileText },
    { id: 'emi-reports', label: 'Installment reports', icon: BarChart3 },
    { id: 'reports', label: 'Sales reports', icon: BarChart3, group: 'BUSINESS' },
    { id: 'cashbook', label: 'Daily cashbook & expenses', icon: WalletIcon },
    { id: 'suppliers', label: 'Suppliers & visits', icon: Receipt },
    { id: 'sms', label: 'SMS messages', icon: FileText },
    { id: 'pdf-links', label: 'My PDF links', icon: FileText },
    { id: 'reminders', label: 'Payment reminders', icon: ClipboardList },
    { id: 'backups', label: 'Backup history', icon: Cloud },
    { id: 'activity', label: 'Activity log', icon: History },
    { id: 'settings', label: 'Shop & bill settings', icon: Settings },
  ];
  return (
    <div className="flex flex-col h-screen shop-sidebar text-white w-64 shrink-0">
      <div className="p-6 border-b border-gray-700">
        <h1 className="text-2xl font-bold">{shopName}</h1>
        <p className="text-sm text-gray-400">Electrical & Electronics</p>
      </div>

      <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
        {navItems
          .filter((item) => !staff || canOpen(staff.role, item.id))
          .map((item) => {
            const Icon = item.icon;
            const isActive = currentPage === item.id;
            return (
              <React.Fragment key={item.id}>
                {item.group && <p className="shop-nav-group">{item.group}</p>}
                <button
                  key={item.id}
                  onClick={() => setCurrentPage(item.id as any)}
                  className={`w-full flex items-center text-left text-sm space-x-3 px-3 py-2.5 rounded-lg transition ${
                    isActive ? 'bg-blue-600 text-white' : 'text-gray-300 hover:bg-gray-800'
                  }`}
                >
                  <Icon size={18} className="shrink-0" />
                  <span>{item.label}</span>
                </button>
              </React.Fragment>
            );
          })}
      </nav>

      <div className="p-4 border-t border-gray-700 text-sm text-gray-400 space-y-2">
        <CloudBackupBadge />
        {required && (
          <>
            <p>
              {staff?.name} · {staff?.role}
            </p>
          </>
        )}
        <p>© 2026 ShopSuite</p>
      </div>
    </div>
  );
};

export default Navigation;
