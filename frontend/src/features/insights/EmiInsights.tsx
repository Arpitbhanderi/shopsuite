import { useMemo } from 'react';
import { useShopData } from '../../data/shopData';
import { useUIStore } from '../../store/index';
import { emiAnalytics } from '../../domain/analytics';
import { EmptyState, EntityLink, Skeleton } from '../../ui';
import { Amount, Columns, LedgerFigure, LedgerStrip, Panel, ShareRows, percent, rupees, shortRupees } from './Charts';

// Installment insights: what is owed, what is late and how late, how well this
// month is being collected, what falls due next, and which plans need a visit.
// Replaces the old Installment dashboard (its address opens this page).

const dayLabel = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
};

export default function EmiInsights() {
  const { emis, payments, visits, loading, error, reload } = useShopData(['emis', 'payments', 'visits']);
  const setCurrentPage = useUIStore((s) => s.setCurrentPage);
  const a = useMemo(() => emiAnalytics(emis, payments, visits), [emis, payments, visits]);

  if (loading && !emis.length)
    return (
      <main className="shop-page ins-page">
        <Skeleton rows={6} />
      </main>
    );

  const today = new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
  const worstAge = [...a.aging].reverse().find((b) => b.amount > 0);
  const busiestWeek = [...a.forecast.weeks].sort((x, y) => y.amount - x.amount)[0];
  const lastFull = a.months[a.months.length - 2];
  const thisMonth = a.opened[a.opened.length - 1];

  return (
    <main className="shop-page ins-page">
      <header className="shop-page-header">
        <div>
          <h1>Installments</h1>
          <p>
            As of {today}. {a.plans.ongoing} running {a.plans.ongoing === 1 ? 'plan' : 'plans'}, {a.plans.completed}{' '}
            completed, {a.plans.defaulted} marked defaulted.
          </p>
        </div>
        <div className="shop-actions">
          <button className="shop-secondary" onClick={() => setCurrentPage('collections')}>
            Open overdue list
          </button>
        </div>
      </header>
      {error && (
        <div role="alert" className="ui-alert">
          <span>{`Installments could not load: ${error}. Check the connection, then try again.`}</span>
          <button className="shop-secondary" onClick={() => void reload()}>
            Try again
          </button>
        </div>
      )}

      {error && !emis.length ? null : !emis.length ? (
        <EmptyState title="No installment plans yet">
          Sell on shop installments from a bill, or add a plan in Collect, Plans.
        </EmptyState>
      ) : (
        <>
          <LedgerStrip label="Key figures">
            <LedgerFigure
              label="Still to collect"
              note={<small className="ins-change">{percent(a.book.progress)} of all installments paid</small>}
            >
              <Amount value={a.book.outstanding} total />
            </LedgerFigure>
            <LedgerFigure
              label="Overdue"
              tone={a.overdue.amount > 0 ? 'bad' : undefined}
              note={
                <small className="ins-change">
                  {a.overdue.count} installments, {a.overdue.customers}{' '}
                  {a.overdue.customers === 1 ? 'customer' : 'customers'}
                </small>
              }
            >
              <Amount value={a.overdue.amount} />
            </LedgerFigure>
            <LedgerFigure
              label="Collected this month"
              note={<small className="ins-change">{rupees(a.month.stillToCome)} more due by month end</small>}
            >
              <Amount value={a.month.collected} />
            </LedgerFigure>
            <LedgerFigure
              label="Paid on time this month"
              tone={a.month.efficiency !== null && a.month.efficiency < 0.7 ? 'warn' : undefined}
              note={
                <small className="ins-change">
                  {rupees(a.month.paidOfDueSoFar)} of {rupees(a.month.dueSoFar)} due so far
                </small>
              }
            >
              {percent(a.month.efficiency)}
            </LedgerFigure>
            <LedgerFigure
              label="Defaulted"
              tone={a.defaults.plans ? 'bad' : undefined}
              note={
                <small className="ins-change">
                  {a.defaults.plans} {a.defaults.plans === 1 ? 'plan' : 'plans'}, {percent(a.defaults.rate, 1)} of all
                  plans
                </small>
              }
            >
              <Amount value={a.defaults.outstanding} />
            </LedgerFigure>
          </LedgerStrip>

          <div className="ins-grid">
            <Panel
              wide
              title={
                busiestWeek?.amount
                  ? `${rupees(a.forecast.next30)} falls due in the next 30 days; the heaviest week starts ${dayLabel(busiestWeek.from)}`
                  : 'Nothing falls due in the next 12 weeks'
              }
              detail={`Unpaid installments by week, from today. Next 7 days ${rupees(a.forecast.next7)}, next 90 days ${rupees(a.forecast.next90)}. The darker part is on AutoPay, which Razorpay collects itself.`}
            >
              <Columns
                name="Installments due by week"
                valueLabel="Due"
                partLabel="On AutoPay"
                data={a.forecast.weeks.map((w, i) => ({
                  key: w.from,
                  label: i === 0 ? 'This week' : dayLabel(w.from),
                  value: w.amount,
                  part: w.autopay,
                  title: `Week of ${dayLabel(w.from)} to ${dayLabel(w.to)}: ${rupees(w.amount)} from ${w.count} installments, ${rupees(w.autopay)} on AutoPay`,
                }))}
              />
            </Panel>

            <Panel
              wide
              title={
                lastFull?.efficiency !== null && lastFull?.efficiency !== undefined
                  ? `Last month, ${percent(lastFull.efficiency)} of what fell due was paid`
                  : 'Due and collected, month by month'
              }
              detail="For each of the last 12 months: installments that fell due, and money received that month (by the day it was received, whichever installment it paid)."
            >
              <Columns
                name="Installments due and collected by month"
                valueLabel="Fell due"
                pairLabel="Received"
                data={a.months.map((m) => ({
                  key: m.key,
                  label: m.label,
                  value: m.due,
                  pair: m.collected,
                  emphasis: m.current,
                  title: `${m.label}: ${rupees(m.due)} fell due, ${rupees(m.collected)} received, ${percent(m.efficiency)} of the dues paid`,
                }))}
              />
            </Panel>

            <Panel
              title={
                worstAge
                  ? `${rupees(a.aging.find((b) => b.key === '90+')?.amount || 0)} is more than 90 days late`
                  : 'Nothing is overdue'
              }
              detail={`How long overdue installments have waited. ${percent(a.overdue.shareOfOutstanding)} of what is still owed is already late.`}
            >
              <ShareRows
                empty="No overdue installments."
                rows={a.aging.map((b) => ({
                  key: b.key,
                  label: `${b.label} (${b.count})`,
                  value: b.amount,
                  share: b.share,
                  tone: b.min > 60 ? 'bad' : b.min > 30 ? 'warn' : undefined,
                }))}
              />
            </Panel>

            <Panel title="Who owes the most" detail="Overdue amount by customer, across all their plans.">
              {a.topCustomers.length ? (
                <ol className="ins-list">
                  {a.topCustomers.slice(0, 8).map((c) => (
                    <li key={c.id}>
                      <EntityLink kind="customer" id={c.id}>
                        {c.name}
                      </EntityLink>
                      <span>
                        {rupees(c.amount)}
                        <small>
                          {c.count} late, oldest {c.oldestDays} days
                        </small>
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="ins-empty">No one is overdue.</p>
              )}
            </Panel>

            <Panel
              wide
              title={
                a.atRisk.length
                  ? `${a.atRisk.length} ${a.atRisk.length === 1 ? 'plan needs' : 'plans need'} a visit`
                  : 'No plan is at risk'
              }
              detail="Plans with two or more installments late, or one more than 60 days late, that are not yet marked defaulted. Largest overdue first."
            >
              {a.atRisk.length ? (
                <div className="shop-table-wrap">
                  <table className="shop-table ins-table">
                    <thead>
                      <tr>
                        <th>Plan</th>
                        <th className="num">Overdue</th>
                        <th className="num">Late</th>
                        <th className="num">Oldest</th>
                        <th className="num">Still owed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {a.atRisk.slice(0, 15).map((r) => (
                        <tr key={r.plan.id}>
                          <td>
                            <EntityLink kind="plan" id={r.plan.id}>
                              {r.plan.customer_name}
                            </EntityLink>
                            <small>{r.plan.product_name}</small>
                          </td>
                          <td className="num">{rupees(r.overdueAmount)}</td>
                          <td className="num">{r.overdueCount}</td>
                          <td className="num">{r.oldestDays} days</td>
                          <td className="num">{rupees(r.outstanding)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {a.atRisk.length > 15 && (
                    <p className="ins-empty">{a.atRisk.length - 15} more are in Collect, Overdue.</p>
                  )}
                </div>
              ) : (
                <p className="ins-empty">Every late plan is one installment behind and less than 60 days late.</p>
              )}
            </Panel>

            <Panel
              title={
                a.modes[0] ? `${a.modes[0].mode} brings in ${percent(a.modes[0].share)}` : 'How installments are paid'
              }
              detail="All paid installments, by how they were paid."
            >
              <ShareRows
                empty="No installments paid yet."
                rows={a.modes
                  .slice(0, 6)
                  .map((m) => ({ key: m.mode, label: `${m.mode} (${m.count})`, value: m.amount, share: m.share }))}
              />
            </Panel>

            <Panel title="Paying on time" detail="Paid installments with a received date recorded.">
              <dl className="ins-facts">
                <div>
                  <dt>Paid on or before the due date</dt>
                  <dd>{percent(a.timeliness.onTimeRate)}</dd>
                </div>
                <div>
                  <dt>When late, paid this many days late on average</dt>
                  <dd>{a.timeliness.averageDaysLate ? `${a.timeliness.averageDaysLate} days` : 'None late'}</dd>
                </div>
                <div>
                  <dt>Promises to pay kept</dt>
                  <dd>
                    {percent(a.promises.keptRate)}
                    <small>
                      {a.promises.kept} kept, {a.promises.broken} missed, {a.promises.waiting} not due yet
                    </small>
                  </dd>
                </div>
                <div>
                  <dt>Late fees</dt>
                  <dd>
                    {rupees(a.lateFees.due)} due
                    <small>
                      {rupees(a.lateFees.paid)} paid, {rupees(a.lateFees.waived)} waived
                    </small>
                  </dd>
                </div>
              </dl>
            </Panel>

            <Panel
              title={
                a.finishing.length
                  ? `${a.finishing.length} ${a.finishing.length === 1 ? 'plan finishes' : 'plans finish'} in the next 60 days`
                  : 'No plan finishes in the next 60 days'
              }
              detail="Good customers to offer their next purchase on installments."
            >
              {a.finishing.length ? (
                <ol className="ins-list">
                  {a.finishing.slice(0, 8).map((f) => (
                    <li key={f.plan.id}>
                      <EntityLink kind="plan" id={f.plan.id}>
                        {f.plan.customer_name}
                      </EntityLink>
                      <span>
                        {dayLabel(f.last)}
                        <small>
                          {f.left} left, {rupees(f.remaining)}
                        </small>
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="ins-empty">Nothing ends soon.</p>
              )}
            </Panel>

            <Panel
              title={`${thisMonth?.count || 0} new ${thisMonth?.count === 1 ? 'plan' : 'plans'} this month`}
              detail="Plans opened each month and the amount financed on them."
            >
              <Columns
                name="New plans by month"
                height={120}
                format={shortRupees}
                valueLabel="Financed"
                data={a.opened.map((o) => ({
                  key: o.key,
                  label: o.label,
                  value: o.financed,
                  title: `${o.label}: ${o.count} plans, ${rupees(o.financed)} financed`,
                }))}
              />
            </Panel>
          </div>
        </>
      )}
    </main>
  );
}
