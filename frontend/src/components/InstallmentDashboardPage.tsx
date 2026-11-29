import { useEffect, useState } from 'react';
import { useRefreshKey } from '../services/liveRefresh';
import { documentAPI, emiAPI, paymentAPI } from '../services/api';
import type { EMI, Payment, Product } from '../types/index';
import { Empty, errorText } from './ShopUI';
import InstallmentDashboard from './InstallmentDashboard';

export default function InstallmentDashboardPage() {
  const [emis, setEmis] = useState<EMI[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const refresh = useRefreshKey();
  useEffect(() => {
    Promise.all([
      paymentAPI.getAll(),
      emiAPI.getAll(),
      documentAPI.getProducts().catch(() => ({ data: [] as Product[] })),
    ])
      .then(([p, e, pr]) => {
        setPayments(p.data);
        setEmis(e.data);
        setProducts(pr.data);
      })
      .catch((e) => setError(errorText(e)))
      .finally(() => setLoading(false));
  }, [refresh]);
  return (
    <main className="shop-page">
      <div className="shop-page-header">
        <h1>Installment dashboard</h1>
        <p>Upcoming dues, overdue accounts, collections and profit at a glance.</p>
      </div>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      {loading ? (
        <Empty>Loading installments…</Empty>
      ) : (
        <InstallmentDashboard emis={emis} payments={payments} products={products} />
      )}
    </main>
  );
}
