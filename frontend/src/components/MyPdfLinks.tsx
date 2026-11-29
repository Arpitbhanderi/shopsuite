import { useEffect, useState } from 'react';
import { Copy, ExternalLink, Link2Off } from 'lucide-react';
import api from '../services/api';
import { smartFilter } from '../services/smartSearch';
import { smsMillis, smsTime } from '../services/sms';
import { Empty, Notice, errorText } from './ShopUI';
import ActionMenu from './ActionMenu';

export default function MyPdfLinks() {
  const [shares, setShares] = useState<any[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [search, setSearch] = useState(''),
    [filter, setFilter] = useState('all'),
    [busy, setBusy] = useState(''),
    [revision, setRevision] = useState(0),
    [now, setNow] = useState(Date.now());
  const firebase = import.meta.env.VITE_FIREBASE_ONLY === '1';
  useEffect(() => {
    if (!firebase) {
      setLoading(false);
      return;
    }
    let active = true,
      stop: (() => void) | undefined;
    setLoading(true);
    setError('');
    void import('../firebase/client')
      .then((module) => {
        if (active)
          stop = module.watchDocumentShares(
            (rows) => {
              setShares(rows);
              setLoading(false);
            },
            (e) => {
              setError(errorText(e));
              setLoading(false);
            },
          );
      })
      .catch((e) => {
        if (active) {
          setError(errorText(e));
          setLoading(false);
        }
      });
    return () => {
      active = false;
      stop?.();
    };
  }, [firebase, revision]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const status = (share: any) =>
    share.revoked ? 'Disabled' : smsMillis(share.expires_at) <= now ? 'Expired' : 'Active';
  const rows = smartFilter(
    shares.filter((share) => filter === 'all' || status(share).toLowerCase() === filter),
    search,
    (share) => `${share.title} ${share.file_name}`,
  );
  const url = (share: any) => `${location.origin}/document.html#${share.id}`;
  async function disable(share: any) {
    setBusy(share.id);
    setError('');
    try {
      await api.post(`/document-shares/${share.id}/revoke`);
      setNotice('PDF link disabled.');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy('');
    }
  }
  return (
    <main className="shop-page">
      <header className="shop-page-header">
        <div>
          <p className="shop-eyebrow">ShopSuite / Documents</p>
          <h1>My PDF links</h1>
          <p>View and manage the invoice, estimate and EMI receipt links you created.</p>
        </div>
        <button
          className="shop-secondary"
          disabled={loading}
          onClick={() => {
            setNow(Date.now());
            setRevision((value) => value + 1);
          }}
        >
          Refresh
        </button>
      </header>
      {notice && <Notice message={notice} onDismiss={() => setNotice('')} />}
      {error && (
        <p role="alert" className="shop-card p-4 text-red-700">
          {error}
        </p>
      )}
      {!firebase ? (
        <Empty>PDF links are available in the hosted shop app.</Empty>
      ) : (
        <section className="shop-card">
          <div className="shop-toolbar">
            <div className="shop-search">
              <input
                aria-label="Search PDF links"
                placeholder="Search document or file name"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <select aria-label="PDF link status" value={filter} onChange={(event) => setFilter(event.target.value)}>
              <option value="all">All links</option>
              <option value="active">Active</option>
              <option value="expired">Expired</option>
              <option value="disabled">Disabled</option>
            </select>
          </div>
          {loading && !shares.length ? (
            <Empty>Loading PDF links...</Empty>
          ) : !rows.length ? (
            <Empty>
              {shares.length
                ? 'No PDF links match your search.'
                : 'No PDF links yet. Send a PDF from an invoice, estimate or EMI receipt to create one.'}
            </Empty>
          ) : (
            <div className="shop-table-wrap">
              <table className="shop-table">
                <thead>
                  <tr>
                    <th>Document</th>
                    <th>Created</th>
                    <th>Valid until</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((share) => (
                    <tr key={share.id}>
                      <td>
                        <strong>{share.title}</strong>
                        <small>
                          {share.kind === 'payments'
                            ? 'EMI receipt'
                            : share.kind === 'estimates'
                              ? 'Estimate / quotation'
                              : 'Invoice'}
                        </small>
                      </td>
                      <td>{smsTime(share.created_at)}</td>
                      <td>{smsTime(share.expires_at)}</td>
                      <td>
                        <span
                          className="shop-badge"
                          style={
                            status(share) === 'Active'
                              ? undefined
                              : status(share) === 'Expired'
                                ? { background: '#fff1e6', color: '#9a3412' }
                                : { background: '#f1f5f9', color: '#64748b' }
                          }
                        >
                          {status(share)}
                        </span>
                      </td>
                      <td>
                        <ActionMenu label={share.title}>
                          <button
                            disabled={status(share) !== 'Active'}
                            onClick={() => window.open(url(share), '_blank', 'noopener,noreferrer')}
                          >
                            <ExternalLink size={16} />
                            Open PDF
                          </button>
                          <button
                            disabled={status(share) !== 'Active'}
                            onClick={() => {
                              void navigator.clipboard
                                .writeText(url(share))
                                .then(() => setNotice('PDF link copied.'))
                                .catch(() => setError('Could not copy the PDF link. Please try again.'));
                            }}
                          >
                            <Copy size={16} />
                            Copy link
                          </button>
                          <button
                            className="danger"
                            disabled={status(share) !== 'Active' || busy === share.id}
                            onClick={() => void disable(share)}
                          >
                            <Link2Off size={16} />
                            Disable PDF link
                          </button>
                        </ActionMenu>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </main>
  );
}
