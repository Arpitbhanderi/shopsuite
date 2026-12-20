import React, { useEffect, useState } from 'react';
import { useUIStore } from '../store/index';
import { locate, visibleHubs } from '../app/navigation';
import { BarChart3, Settings, Home, Cloud, CloudOff, RefreshCw, Boxes, Receipt, IndianRupee, type LucideIcon } from 'lucide-react';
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
      <div className="shop-backup">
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
      <div className="shop-backup ui-good" title="All data is backed up to Firebase">
        <Cloud size={16} />
        <span>Cloud backup saved{time ? ` · ${time}` : ''}</span>
      </div>
    );
  }
  if (status.state === 'syncing' || status.state === 'pending') {
    return (
      <div className="shop-backup ui-info">
        <RefreshCw size={16} className="animate-spin" />
        <span>{status.state === 'syncing' ? 'Backing up…' : 'Backup queued'}</span>
      </div>
    );
  }
  return (
    <div
      className="shop-backup ui-warn"
      title={status.lastError || 'Will retry automatically when internet is back'}
    >
      <CloudOff size={16} />
      <span>Backup needs attention</span>
    </div>
  );
};

const ICONS: Record<string, LucideIcon> = { Home, Receipt, IndianRupee, Boxes, BarChart3, Settings };

/** The left rail: the shop's name, its six areas and the backup state. Tabs for the open area sit above the page. */
const Navigation: React.FC = () => {
  const { staff, required } = useAccess();
  const { currentPage, pageParams, setCurrentPage } = useUIStore();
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
  const hubs = visibleHubs((page) => !staff || canOpen(staff.role, page));
  const here = locate(currentPage, pageParams).hub.id;
  return (
    <div className="shop-sidebar">
      <div className="shop-rail-brand">
        <img src="/brand-icon.png" alt="" width={32} height={32} />
        <div className="min-w-0">
          <strong>{shopName}</strong>
          <span>Electrical & electronics</span>
        </div>
      </div>
      <nav className="shop-rail" aria-label="Main">
        {hubs.map((hub) => {
          const Icon = ICONS[hub.icon] || Home;
          const first = hub.tabs[0];
          return (
            <button
              key={hub.id}
              aria-current={here === hub.id ? 'page' : undefined}
              onClick={() => setCurrentPage(first.page, first.params || {})}
            >
              <Icon size={19} aria-hidden="true" />
              <span>{hub.label}</span>
            </button>
          );
        })}
      </nav>
      <div className="shop-rail-foot">
        <CloudBackupBadge />
        {required && staff && (
          <p>
            {staff.name}, {staff.role}
          </p>
        )}
      </div>
    </div>
  );
};

export default Navigation;
