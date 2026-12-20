import { useMemo, useState } from 'react';
import { CalendarPlus } from 'lucide-react';
import { useShopData } from '../../data/shopData';
import { openPromises, visitWhen } from '../../domain/visits';
import { money } from '../../components/ShopUI';
import { EmptyState, Skeleton } from '../../ui';
import { PlanVisitDialog, PromiseCard, VisitCard } from './VisitList';
import { dayKey } from '../../domain/installments';

type Tab = 'today' | 'upcoming' | 'promises' | 'done';

/** Field visits: today's route (including missed ones), upcoming visits, open promises to pay and what was done. */
export default function VisitsPage() {
  const { visits, loading, error } = useShopData(['visits']);
  const [tab, setTab] = useState<Tab>('today');
  const [planning, setPlanning] = useState(false);
  const [who, setWho] = useState('');
  const groups = useMemo(() => {
    const mine = who ? visits.filter((v) => (v.assigned_to || '') === who) : visits;
    const byDate = (a: { planned_date: string }, b: { planned_date: string }) => a.planned_date.localeCompare(b.planned_date);
    return {
      today: mine.filter((v) => ['overdue', 'today'].includes(visitWhen(v))).sort(byDate),
      upcoming: mine.filter((v) => visitWhen(v) === 'upcoming').sort(byDate),
      promises: openPromises(mine),
      done: mine
        .filter((v) => v.status !== 'Planned')
        .sort((a, b) => String(b.done_at || b.planned_date).localeCompare(String(a.done_at || a.planned_date)))
        .slice(0, 100),
    };
  }, [visits, who]);
  const staff = [...new Set(visits.map((v) => v.assigned_to).filter(Boolean))] as string[];
  const todayKey = dayKey(new Date());
  const collectedToday = visits
    .filter((v) => v.status === 'Done' && String(v.done_at || '').slice(0, 10) === todayKey)
    .reduce((s, v) => s + Number(v.amount_collected || 0), 0);
  const missed = groups.today.filter((v) => visitWhen(v) === 'overdue').length;
  const tabs: Array<[Tab, string, number, boolean?]> = [
    ['today', 'Today', groups.today.length, missed > 0],
    ['upcoming', 'Upcoming', groups.upcoming.length],
    ['promises', 'Promises', groups.promises.length],
    ['done', 'Done', groups.done.length],
  ];

  return (
    <div className="shop-page">
      {planning && <PlanVisitDialog onClose={() => setPlanning(false)} />}
      <header className="shop-page-header">
        <div>
          <h1>Visits</h1>
          <p>
            Collection, delivery and service trips to customers.
            {collectedToday ? ` Collected on visits today: ${money(collectedToday)}.` : ''}
          </p>
        </div>
        <div className="flex gap-2 items-center">
          {staff.length > 0 && (
            <select aria-label="Visits for" value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="">Everyone</option>
              {staff.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          )}
          <button className="shop-primary" onClick={() => setPlanning(true)}>
            <CalendarPlus size={18} /> Plan visit
          </button>
        </div>
      </header>
      <div className="ui-tabs" role="tablist">
        {tabs.map(([id, label, count, alert]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
            {label}
            <em className={alert ? 'ui-bad' : ''}>{count}</em>
          </button>
        ))}
      </div>
      {error && <p className="text-red-700">{error}</p>}
      {loading && !visits.length ? (
        <Skeleton rows={5} />
      ) : tab === 'promises' ? (
        groups.promises.length ? (
          <div className="ui-cards">
            {groups.promises.map((v) => (
              <PromiseCard key={v.id} visit={v} />
            ))}
          </div>
        ) : (
          <EmptyState title="No open promises">When a customer promises to pay on a visit, it shows here until the date.</EmptyState>
        )
      ) : groups[tab].length ? (
        <div className="ui-cards">
          {groups[tab].map((v) => (
            <VisitCard key={v.id} visit={v} />
          ))}
        </div>
      ) : (
        <EmptyState title={tab === 'today' ? 'No visits today' : tab === 'upcoming' ? 'Nothing planned' : 'No visits done yet'}>
          Plan a visit from here, a customer, or an overdue installment.
        </EmptyState>
      )}
    </div>
  );
}
