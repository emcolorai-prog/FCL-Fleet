/* "Spent today / this week / this month" (Hassan, 11 Dec), on Receipts & expenses (every saved expense)
   and on the WhatsApp groups page (only what was picked up from the groups). See src/lib/spend.ts. */
import { useMemo, useState } from 'react';
import { Icon, type IconName } from '../components/ui';
import { openVehicle } from '../actions/fleet';
import { TYPE_META, useReceipts } from '../lib/receipts';
import { PERIOD_LABEL, eatDay, fmtCur, periodRange, spendIn, spentByTruck, type CurTotals, type Period, type Spend } from '../lib/spend';
import { setUi } from '../store/store';

const PERIODS: Period[] = ['day', 'week', 'month'];
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const dm = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const rangeText = (p: Period, s: Spend) => (p === 'day' ? dm(s.to) : p === 'month' ? new Date(s.to + 'T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' }) : dm(s.from) + ' – ' + dm(s.to));
const mainOf = (t: CurTotals, cur: string) => t.find(([c]) => c === cur)?.[1] || 0;

export function SpendCard({ only, title, sub, start = 'day' }: { only?: 'groups'; title: string; sub: string; start?: Period }) {
  const all = useReceipts();
  const [p, setP] = useState<Period>(start);
  const [more, setMore] = useState(false);
  const today = eatDay();
  const S = useMemo(() => Object.fromEntries(PERIODS.map((k) => [k, spendIn(all, ...periodRange(k, today), only)])) as Record<Period, Spend>, [all, today, only]);
  const s = S[p];
  const main = s.total[0]?.[0] || 'TZS';
  const maxT = Math.max(1, ...s.byType.map((x) => mainOf(x.total, main)));
  const maxK = Math.max(1, ...s.byTruck.map((x) => mainOf(x.total, main)));

  return (
    <section className="card sp">
      <div className="sp-head">
        <div className="sp-ic"><Icon name="dollar" size={20} /></div>
        <div style={{ minWidth: 0 }}><h3>{title}</h3><div className="small muted">{sub}</div></div>
      </div>
      <div className="sp-tiles" role="tablist" aria-label="Period">
        {PERIODS.map((k) => {
          const x = S[k];
          const [head, ...rest] = x.total;
          return (
            <button key={k} role="tab" aria-selected={p === k} className={'sp-tile' + (p === k ? ' on' : '')} onClick={() => setP(k)}>
              <span className="sp-p">{PERIOD_LABEL[k]}<i>{rangeText(k, x)}</i></span>
              <b>{head ? (head[0] === '?' ? '' : head[0] + ' ') + fmt(head[1]) : '0'}</b>
              <em>{rest.length ? '+ ' + fmtCur(rest) : x.n ? 'all in one currency' : 'nothing spent'}</em>
              <small>{x.n} expense{x.n === 1 ? '' : 's'}{only ? ' picked up' : x.groupsN ? ' · ' + x.groupsN + ' from the WhatsApp groups' : ''}</small>
            </button>
          );
        })}
      </div>
      {s.n ? (
        <div className="sp-body">
          <div>
            <div className="sp-h">By category <span>{main}</span></div>
            {s.byType.map((x) => (
              <div key={x.type} className="sp-row" style={{ ['--tc' as string]: TYPE_META[x.type].color }}>
                <span className="rc-tag"><Icon name={TYPE_META[x.type].icon as IconName} size={11} />{x.type}</span>
                <i><s style={{ width: (mainOf(x.total, main) / maxT) * 100 + '%' }} /></i>
                <b title={fmtCur(x.total)}>{fmtCur(x.total)}</b>
              </div>
            ))}
          </div>
          <div>
            <div className="sp-h">By truck <span>{s.byTruck.length} truck{s.byTruck.length === 1 ? '' : 's'}</span></div>
            {s.byTruck.slice(0, more ? undefined : 8).map((x) => (
              <div key={x.plate} className="sp-row">
                <button className="plate-chip" onClick={() => openVehicle(x.plate)}>{x.plate}</button>
                <i><s style={{ width: (mainOf(x.total, main) / maxK) * 100 + '%' }} /></i>
                <b title={fmtCur(x.total)}>{fmtCur(x.total)}</b>
              </div>
            ))}
            {s.byTruck.length > 8 ? <button className="linklike small" style={{ marginTop: 4 }} onClick={() => setMore(!more)}>{more ? 'Show the top 8 only' : 'Show all ' + s.byTruck.length + ' trucks'}</button> : null}
            {!s.byTruck.length ? <div className="xs muted">No truck named on these expenses.</div> : null}
          </div>
        </div>
      ) : <div className="sp-empty small muted">Nothing {only ? 'picked up from the groups' : 'spent'} {p === 'day' ? 'today' : p === 'week' ? 'this week' : 'this month'} yet.</div>}
      {s.incomeN || s.waiting ? (
        <div className="sp-foot">
          {s.incomeN ? <span className="sp-in"><Icon name="arrowDown" size={13} />Money in {PERIOD_LABEL[p].toLowerCase()}: <b>{fmtCur(s.income)}</b> · {s.incomeN} FCL receipt{s.incomeN === 1 ? '' : 's'} to customers, not counted as spent</span> : null}
          {s.waiting ? <span className="sp-wait"><Icon name="info" size={13} />{s.waiting} picked up and waiting in Needs checking: not counted until saved</span> : null}
        </div>
      ) : null}
    </section>
  );
}

/** Truck file, Overview: what was spent on this truck today, this week, this month and in all
    (Hassan, 11 Dec: "why does the amount spent not show here"). Saved expenses only. */
export function TruckSpentStrip({ plate }: { plate: string }) {
  const all = useReceipts();
  const today = eatDay();
  const cols = useMemo(() => {
    const at = (from: string, to: string) => spentByTruck(all, from, to).get(plate) || { total: [], n: 0 };
    return [
      ...PERIODS.map((k) => ({ label: PERIOD_LABEL[k], ...at(...periodRange(k, today)) })),
      { label: 'All saved', ...at('0000-01-01', '9999-12-31') },
    ];
  }, [all, plate, today]);
  const waiting = all.filter((r) => !r.checked && r.lines.some((l) => l.plate === plate)).length;
  const income = all.filter((r) => r.checked && r.kind === 'income' && r.lines.some((l) => l.plate === plate)).length;
  return (
    <div className="tsp">
      <div className="tw-sumh">
        <b><Icon name="dollar" size={15} /> Spent on this truck</b>
        <button className="linklike small" onClick={() => setUi({ vehTab: 'pl' })}>See every expense →</button>
      </div>
      <div className="tsp-row">
        {cols.map((c) => {
          const [head, ...rest] = c.total;
          return (
            <button key={c.label} className={'tsp-tile' + (head ? '' : ' none')} onClick={() => setUi({ vehTab: 'pl' })}>
              <span>{c.label}</span>
              <b>{head ? (head[0] === '?' ? '' : head[0] + ' ') + fmt(head[1]) : '0'}</b>
              <small>{rest.length ? '+ ' + fmtCur(rest) : c.n ? c.n + ' expense line' + (c.n === 1 ? '' : 's') : 'nothing spent'}</small>
            </button>
          );
        })}
      </div>
      {waiting || income ? (
        <div className="tsp-foot small">
          {waiting ? <span className="sp-wait"><Icon name="info" size={13} />{waiting} waiting in Needs checking, not counted yet</span> : null}
          {income ? <span className="sp-in"><Icon name="arrowDown" size={13} />{income} money-in receipt{income === 1 ? '' : 's'}, not counted as spent</span> : null}
        </div>
      ) : null}
    </div>
  );
}
