/* Command centre: FCL live-data dashboard. Port of the FCL dashboard view (pages-fcl.js). */
import { Link } from 'react-router';
import { Card, Clip, Empty, Icon, Kpis, Legend, PageHead, Btn } from '../components/ui';
import { DataTable } from '../components/ui/DataTable';
import { AreaChart, BarChart, Donut } from '../components/charts/Charts';
import { openMenu } from '../components/overlays/overlayStore';
import { csvDownload, openDataSources, openNotifs } from '../actions/common';
import { openTrip } from '../actions/trips';
import { go } from '../app/nav';
import { LiveClock } from '../shell/Shell';
import { ago, date, greet, kd, money, monthLabel, num, share, sum } from '../lib/format';
import { ACTIVE, DayBadge, MAP_COLORS, STATUS_COLORS, mapStatus } from '../lib/trips';
import { isFcl, setTable, setUi, useStore } from '../store/store';
import { useMemo } from 'react';
import { openDrawer } from '../components/overlays/overlayStore';
import { openBreakdown } from '../actions/ops';
import { COST_KEYS, buildTickets, dayNum, defaultTargets, finTrips, loadStageOverrides } from '../lib/tickets';
import { FCL_RULE } from '../data/buildFcl';
import type { Trip } from '../data/types';
import type { IconName } from '../components/ui/Icon';
import { SpendCard } from './Spend';

const monthKey = (t: Trip) => (t.delivered || t.created || '').slice(0, 7);

export function Dashboard() {
  const db = useStore((s) => s.db);
  const F = useStore((s) => s.F);
  const gpsOn = useStore((s) => !!s.ui.gpsLive);
  if (!isFcl(db) || !F) {
    return (
      <>
        <PageHead section="Overview" title={greet()} sub={<LiveClock />} />
        <div className="card"><Empty icon="database" title="No data loaded" text="This workspace has no FCL snapshot. Add vehicles and drivers, or connect your systems." /></div>
      </>
    );
  }
  const meta = F.meta;
  const vs = db.vehicles;
  const gpsLive = gpsOn;
  const act = db.trips.filter((t) => ACTIVE.includes(t.status));
  const c = (s: string) => vs.filter((v) => v.status === s).length;
  const working = c('On trip') + c('Loading') + c('At border');
  const moving = vs.filter((v) => mapStatus(v) === 'Moving').length;
  const over = act.filter((t) => t.health === 'Overdue' || t.health === 'Urgent');
  const finRows = db.trips.filter((t) => t.fin);
  const fin26 = finRows.filter((t) => monthKey(t) >= '2026-01');
  const rev26 = sum(fin26, (t) => t.revenue), pr26 = sum(fin26, (t) => t.profit);
  const asOf = gpsLive
    ? `Live · GPS, trips, workshop and WhatsApp counted to today · Finance register to ${date(meta.financeLastImport)}`
    : `Data as of ${date(meta.snapshot, true)} · tracking report ${date(meta.trackerLast)}`;

  const exportMenu = (el: HTMLElement) =>
    openMenu(el, [
      { label: 'Board pack (print / PDF)', icon: 'file', on: () => window.print() },
      { label: 'Active trips (CSV)', icon: 'download', on: () => csvDownload('fcl-active-trips.csv', act, [{ key: 'id', label: 'Trip' }, { key: 'plate', label: 'Truck' }, { key: 'direction', label: 'Leg' }, { key: 'customer', label: 'Client' }, { key: 'route', label: 'Route' }, { key: 'day', label: 'Trip day' }, { key: 'health', label: 'Health' }, { key: 'tstatus', label: 'Status' }, { key: 'near', label: 'Near' }, { key: 'why', label: 'Remarks' }]) },
    ]);

  return (
    <>
      <PageHead section="Overview" title={greet() + ', FCL'} sub={<><LiveClock /> · {meta.company} · {asOf}</>}
        actions={<><Btn icon="database" onClick={openDataSources}>Data sources</Btn><Btn icon="download" onClick={(e) => exportMenu(e.currentTarget)}>Export</Btn></>} />
      <Kpis items={[
        { label: 'Trucks working', value: share(working, vs.length) + '%', icon: 'gauge', tone: 'purple', sub: working + ' of ' + vs.length + ' trucks', onClick: () => go('fleet') },
        { label: 'Active trips', value: act.length, icon: 'route', tone: 'blue', sub: act.filter((t) => t.direction === 'Going').length + ' going · ' + act.filter((t) => t.direction === 'Return').length + ' return', onClick: () => go('trips') },
        { label: 'Past day 60', value: over.length, icon: 'clock', tone: 'red', sub: act.filter((t) => t.health === 'Watch').length + ' more on watch (45–60)', onClick: () => { setUi({ tripTab: 'active' }); go('trips'); } },
        { label: 'Moving now (GPS)', value: moving, icon: 'navigation', tone: 'green', sub: vs.filter((v) => mapStatus(v) === 'At border').length + ' inside a border zone', onClick: () => go('tracking') },
        { label: 'Off the road', value: c('Workshop') + c('Breakdown'), icon: 'wrench', tone: 'amber', sub: c('Workshop') + ' workshop · ' + c('Breakdown') + ' breakdown', onClick: () => go('workshop') },
        { label: 'Revenue 2026 (Finance)', value: kd(rev26), icon: 'dollar', tone: 'brand', sub: share(pr26, rev26) + '% core margin · ' + fin26.length + ' trips', onClick: () => go('finance') },
      ]} />
      <QuickFind />
      <SpendCard title="Spent on the trucks: today, this week and this month" sub="Every saved expense, from Receipts & expenses and the WhatsApp groups, for all trucks. Tap a period; each currency is counted on its own." />
      <div className="grid g-main" style={{ marginBottom: 16 }}>
        <TransitCard />
        <TicketsCard />
      </div>
      <div className="grid g-2" style={{ marginBottom: 16 }}>
        <BreakdownsCard />
        <MovingCard />
      </div>
      <div className="grid g-main-r" style={{ marginBottom: 16 }}>
        <FleetCard />
        <AgeCard act={act} />
      </div>
      <div className="grid g-main" style={{ marginBottom: 16 }}>
        <WatchCard act={act} />
        <ExceptionsCard />
      </div>
      <div className="grid g-main" style={{ marginBottom: 16 }}>
        <RevenueCard finRows={finRows} />
        <CostSplitCard />
      </div>
      <div className="grid g-main">
        <GpsCard />
        <BorderCard />
      </div>
    </>
  );
}

function FleetCard() {
  const vs = useStore((s) => s.db.vehicles);
  const c = (s: string) => vs.filter((v) => v.status === s).length;
  const offline = vs.filter((v) => v.gps === 'Offline').length;
  return (
    <Card title="Fleet status" sub={vs.length + ' trucks · ' + vs.filter((v) => v.gps === 'Online').length + ' reporting GPS'}
      actions={<Link to="/tracking" className="btn sm ghost"><Icon name="map" size={14} />Live map</Link>}>
      <Donut center={vs.length} centerSub="trucks" segments={Object.keys(STATUS_COLORS).map((s) => ({
        label: s, value: c(s), color: STATUS_COLORS[s],
        onClick: () => { setTable('fleet', { filter: s, page: 1 }); go('fleet'); },
      }))} />
      <div className="kv three" style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
        <div><div className="k">Distance, last 24 h</div><div className="v">{num(sum(vs, (v) => v.km24))} km</div></div>
        <div><div className="k">In HQ yard</div><div className="v">{vs.filter((v) => v.inYard).length}</div></div>
        <div><div className="k">GPS silent &gt; 6 h</div><div className={'v ' + (offline ? 'tx-red' : '')}>{offline}</div></div>
      </div>
    </Card>
  );
}

const AGE_BUCKETS: [string, number, number][] = [['0–14', 0, 14], ['15–29', 15, 29], ['30–44', 30, 44], ['45–60', 45, 60], ['61–100', 61, 100], ['100+', 101, 9999]];

function AgeCard({ act }: { act: Trip[] }) {
  const inB = (dir: string, b: [string, number, number]) => act.filter((t) => t.direction === dir && t.day != null && t.day >= b[1] && t.day <= b[2]).length;
  return (
    <Card title="Round-trip age of active trips" sub="Days since trip start · FCL rule: target 44, allowed 60"
      actions={<Link className="btn sm ghost" to="/trips">Transit report <Icon name="arrowRight" size={14} /></Link>}>
      <BarChart labels={AGE_BUCKETS.map((b) => b[0] + ' d')} height={230} format={(n) => Math.round(n)}
        series={[
          { name: 'Going', color: 'var(--c1)', values: AGE_BUCKETS.map((b) => inB('Going', b)) },
          { name: 'Return', color: 'var(--c4)', values: AGE_BUCKETS.map((b) => inB('Return', b)) },
        ]} />
      <Legend items={[['Going (sulphur & reagents out)', 'var(--c1)'], ['Return (copper back to Dar)', 'var(--c4)']]} />
    </Card>
  );
}

function WatchCard({ act }: { act: Trip[] }) {
  const watch = act.filter((t) => (t.day ?? 0) > 44).sort((a, b) => (b.day ?? 0) - (a.day ?? 0));
  return (
    <Card title="Trips past target day" sub={watch.length + ' of ' + act.length + ' active trips beyond day 44'} cls="flush" raw
      actions={<Link className="btn sm ghost" to="/trips">All trips <Icon name="arrowRight" size={14} /></Link>}>
      <div style={{ marginTop: 12 }}>
        <DataTable id="dash-over" rows={watch.slice(0, 12)} tools={false} noPaging compact onRow={(t) => openTrip(t.id)}
          empty={{ icon: 'checkCircle', title: 'All trips within target' }}
          columns={[
            { key: 'plate', label: 'Truck', render: (t) => <span className="mono strong">{t.plate}</span> },
            { key: 'direction', label: 'Leg', render: (t) => <span className="small">{t.direction}</span> },
            { key: 'near', label: 'Where', render: (t) => <span className="small">{t.near}</span> },
            { key: 'day', label: 'Day', render: (t) => <DayBadge t={t} /> },
            { key: 'why', label: 'Tracker remark', render: (t) => <Clip text={t.why} /> },
          ]} />
      </div>
    </Card>
  );
}

const MODT: Record<string, [string, string]> = { trips: ['TRIPS', 'tone-blue'], gps: ['GPS', 'tone-blue'], compliance: ['COMPLY', 'tone-red'], ai: ['DATA', 'tone-brand'], workshop: ['WORKSHOP', 'tone-amber'] };

function ExceptionsCard() {
  const list = useStore((s) => s.db.notifications).filter((n) => !n.resolved).slice(0, 6);
  return (
    <Card title="Exceptions" sub="Alerts and automatic checks" actions={<button className="btn sm ghost" onClick={(e) => openNotifs(e.currentTarget)}>View all</button>}>
      {list.map((n) => {
        const t = MODT[n.mod] || ['INFO', 'tone-gray'];
        return (
          <div key={n.id} className="list-row" style={{ alignItems: 'flex-start', cursor: 'pointer' }} onClick={() => go(n.route)}>
            <span className={'tag ' + t[1]} style={{ minWidth: 74, justifyContent: 'center' }}>{t[0]}</span>
            <div className="grow">
              <div className="strong small">{n.title}</div>
              <div style={{ lineHeight: 1.45 }} className="small">{n.text}</div>
              <div className="xs muted" style={{ marginTop: 2 }}>{ago(n.time)}</div>
            </div>
          </div>
        );
      })}
    </Card>
  );
}

function RevenueCard({ finRows }: { finRows: Trip[] }) {
  const months: Record<string, { r: number; p: number }> = {};
  finRows.forEach((t) => {
    const k = monthKey(t);
    if (k < '2025-06' || k > '2026-11') return;
    const o = (months[k] = months[k] || { r: 0, p: 0 });
    o.r += t.revenue || 0;
    o.p += t.profit || 0;
  });
  const mk = Object.keys(months).sort();
  return (
    <Card title="Revenue and core profit by month" sub="Finance trip register, by trip end month · currency unconfirmed (indicates USD)"
      actions={<Link className="btn sm ghost" to="/finance">Finance <Icon name="arrowRight" size={14} /></Link>}>
      {mk.length ? (
        <>
          <Legend style={{ marginBottom: 8 }} items={[['Revenue', 'var(--c1)'], ['Core profit', 'var(--c4)', { height: 3 }]]} />
          <BarChart labels={mk.map(monthLabel)} format={(n) => money(n, 'k')}
            series={[
              { name: 'Revenue', color: 'var(--c1)', values: mk.map((k) => Math.round(months[k].r)) },
              { name: 'Core profit', type: 'line', color: 'var(--c4)', values: mk.map((k) => Math.round(months[k].p)) },
            ]} />
          <div className="small muted">November is partial — Finance import stopped on 22 Nov.</div>
        </>
      ) : <Empty icon="chart" title="No finance data" sm />}
    </Card>
  );
}

/** Loaded trucks by customer (going and return). */
export function LoadedByClient({ act }: { act: Trip[] }) {
  const by: Record<string, { going: number; ret: number }> = {};
  act.forEach((t) => { const c = (by[t.customer] = by[t.customer] || { going: 0, ret: 0 }); if (t.direction === 'Return') c.ret++; else c.going++; });
  const rows = Object.entries(by).sort((a, b) => b[1].going + b[1].ret - (a[1].going + a[1].ret)).slice(0, 8);
  const mx = Math.max(1, ...rows.map((r) => r[1].going + r[1].ret));
  return (
    <Card title="Loaded trucks by customer" sub={act.length + ' trucks on active trips · going and return'}
      actions={<Link className="btn sm ghost" to="/trips">Transit report <Icon name="arrowRight" size={14} /></Link>}>
      {rows.length ? (
        <>
          <Legend style={{ marginBottom: 8 }} items={[['Going', 'var(--c1)'], ['Return', 'var(--c4)']]} />
          {rows.map(([c, v]) => (
            <div key={c} className="hbar" style={{ gridTemplateColumns: 'minmax(110px,170px) minmax(0,1fr) 64px', cursor: 'pointer' }} onClick={() => go('trips')}>
              <span className="strong" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c}</span>
              <div className="track" style={{ display: 'flex' }}>
                <span style={{ width: (v.going / mx) * 100 + '%', background: 'var(--c1)', borderRadius: '6px 0 0 6px' }} />
                <span style={{ width: (v.ret / mx) * 100 + '%', background: 'var(--c4)', borderRadius: '0 6px 6px 0' }} />
              </div>
              <span className="right num"><b>{v.going + v.ret}</b> <span className="muted small">{v.going}/{v.ret}</span></span>
            </div>
          ))}
        </>
      ) : <Empty icon="truck" title="No loaded trucks" sm />}
    </Card>
  );
}

function GpsCard() {
  const gd = (useStore((s) => s.F?.gpsDaily) || []).slice(-30);
  return (
    <Card title="Distance driven per day" sub="All tracked trucks, from GPS · last 30 days">
      <AreaChart height={210} format={(n) => num(n)} labels={gd.map((x) => x[0].slice(8) + '/' + x[0].slice(5, 7))}
        series={[
          { name: 'km', color: 'var(--c1)', values: gd.map((x) => x[1]) },
          { name: 'Trucks moving > 20 km', color: 'var(--c3)', values: gd.map((x) => x[2] * 100), dash: true },
        ]} />
      <Legend items={[['Kilometres', 'var(--c1)'], ['Trucks moving (×100)', 'var(--c3)']]} />
    </Card>
  );
}

/** Border dwell times and trucks inside each border zone now. */
export function BorderCard() {
  const st = useStore((s) => s.F?.borderStats) || {};
  const vs = useStore((s) => s.db.vehicles).filter((v) => v.border);
  const zones: [string, { n?: number; avg?: number; max?: number }, string][] = [['Tunduma / Nakonde', st.Tunduma || {}, 'Tunduma'], ['Kasumbalesa / Sakania', st['Kasumbalesa/Sakania'] || {}, 'Kasumbalesa/Sakania']];
  return (
    <Card title="Border dwell" sub="Time inside border geofences, from GPS · last 30 days">
      {zones.map(([n, s, key]) => {
        const now = vs.filter((v) => v.border === key);
        return (
          <div key={key} className="list-row" style={{ alignItems: 'flex-start' }}>
            <span className="kpi-ic tone-purple"><Icon name="flag" size={16} /></span>
            <div className="grow">
              <div className="strong">{n}</div>
              <div className="small muted">{s.n || 0} crossings · average {s.avg ? Math.round(s.avg) + ' h' : '—'} · longest {s.max ? Math.round(s.max / 24) + ' d' : '—'}</div>
              <div className="small" style={{ marginTop: 4 }}>
                {now.length ? (
                  <>Inside now: {now.map((v, i) => (
                    <span key={v.id}>
                      {i ? ', ' : ''}
                      <a href="#" className="mono" onClick={(e) => { e.preventDefault(); setUi({ mapFocus: v.plate }); go('tracking'); }}>{v.plate}</a>{' '}
                      <span className="muted">({ago(v.borderSince).replace(' ago', '')})</span>
                    </span>
                  ))}</>
                ) : <span className="muted">No trucks inside now</span>}
              </div>
            </div>
            <span className="strong" style={{ fontSize: 20 }}>{now.length}</span>
          </div>
        );
      })}
      <div className="small muted" style={{ marginTop: 8 }}>The Tunduma and Nakonde geofences overlap, so they are counted together.</div>
    </Card>
  );
}

/* ---------- live map, trip tickets and trip costs (command centre) ---------- */
/* ---------- trucks on the road by status, open breakdowns, moving now (command centre) ---------- */
const TS_TONE = (s: string) => (/accident|incident/i.test(s) ? '#DC2626' : /breakdown/i.test(s) ? MAP_COLORS.Breakdown : /workshop/i.test(s) ? MAP_COLORS.Workshop : /moving/i.test(s) ? MAP_COLORS.Moving : /queue|clearance|border/i.test(s) ? MAP_COLORS['At border'] : /load|documents|offload/i.test(s) ? MAP_COLORS.Loading : /stopped|parked/i.test(s) ? MAP_COLORS.Stopped : MAP_COLORS['GPS silent']);

function tripList(title: string, trips: Trip[]) {
  openDrawer({
    kicker: 'Trucks on the road', title, sub: trips.length + ' trucks · from the tracking report and GPS',
    body: (
      <div className="dl-list">
        {trips.sort((a, b) => (b.day || 0) - (a.day || 0)).map((t) => (
          <button key={t.id} className="dl-row" onClick={() => openTrip(t.id)}>
            <div className="grow">
              <div className="row-between"><span className="mono strong">{t.plate}</span><DayBadge t={t} /></div>
              <div className="small muted">{t.route}</div>
              <div className="xs faint">{t.driver ? t.driver + ' · ' : ''}near {t.near || '—'}{t.why && t.why !== 'On plan' ? ' · ' + t.why : ''}</div>
            </div>
          </button>
        ))}
      </div>
    ),
  });
}

/** Active trips split Going / Return and grouped by where they are stuck, like the transit report. */
function TransitCard() {
  const trips = useStore((s) => s.db.trips);
  const act = trips.filter((t) => ACTIVE.includes(t.status) && (t.direction === 'Going' || t.direction === 'Return'));
  const col = (dir: 'Going' | 'Return', label: string) => {
    const list = act.filter((t) => t.direction === dir);
    const by: Record<string, Trip[]> = {};
    list.forEach((t) => { (by[t.tstatus || 'Not reported'] ??= []).push(t); });
    const rows = Object.entries(by).sort((a, b) => b[1].length - a[1].length);
    return (
      <div className="tr-col">
        <div className="tr-head" role="button" tabIndex={0} onClick={() => tripList(label, list)}><span>{label}</span><b>{list.length} trucks</b></div>
        {rows.map(([k, ts]) => (
          <div key={k} className="tr-row" role="button" tabIndex={0} onClick={() => tripList(label + ' · ' + k, ts)} onKeyDown={(e) => e.key === 'Enter' && tripList(label + ' · ' + k, ts)}>
            <i style={{ background: TS_TONE(k) }} /><span className="grow">{k}</span><b>{ts.length}</b>
          </div>
        ))}
        {!rows.length ? <div className="small muted" style={{ padding: '8px 0' }}>None</div> : null}
      </div>
    );
  };
  return (
    <Card title="Trucks on the road by status" sub={act.length + ' active trips · tracking report + GPS · click a line to see the trucks'}
      actions={<Link className="btn sm ghost" to="/trips">All trips <Icon name="arrowRight" size={14} /></Link>}>
      <div className="tr-grid">
        {col('Going', 'Going · to the mine')}
        {col('Return', 'Return · back to Dar')}
      </div>
    </Card>
  );
}

/** Open breakdowns, newest first. */
function BreakdownsCard() {
  const bds = useStore((s) => s.db.breakdowns);
  const open = bds.filter((b) => b.status !== 'Back on road').sort((a, b) => (a.reported < b.reported ? 1 : -1));
  return (
    <Card title={<>Open breakdowns <span className="muted" style={{ fontWeight: 500 }}>({open.length})</span></>} sub="From WhatsApp reports and GPS · click one to open it"
      actions={<Link className="btn sm ghost" to="/workshop">View all <Icon name="arrowRight" size={14} /></Link>}>
      <div className="dl-scroll">
        {open.slice(0, 30).map((b) => (
          <button key={b.id} className="dl-card" onClick={() => openBreakdown(String(b.id))}>
            <div className="row-between"><span className="mono strong">{b.plate}</span><span className="dl-pill red">{b.downH >= 48 ? Math.round(b.downH / 24) + ' d down' : b.downH + ' h down'}</span></div>
            <div className="small dl-clamp">{b.reason || 'Breakdown reported'}</div>
            <div className="xs faint">{b.location && b.location !== '—' ? b.location + ' · ' : ''}{date(b.reported, true)}</div>
          </button>
        ))}
        {!open.length ? <Empty icon="checkCircle" title="No open breakdowns" sm /> : null}
      </div>
    </Card>
  );
}

/** Trucks moving right now with their trip, driver and speed; click to follow it on the Live map. */
function MovingCard() {
  const db = useStore((s) => s.db);
  const F = useStore((s) => s.F)!;
  const moving = db.vehicles.filter((v) => (v.speed || 0) > 5).sort((a, b) => (b.speed || 0) - (a.speed || 0));
  const tripOf = (plate: string) => db.trips.find((t) => t.plate === plate && ACTIVE.includes(t.status));
  return (
    <Card title={<>Moving now <span className="dl-live"><i />{moving.length} trucks</span></>} sub={'Trakzee GPS · last fix ' + ago(F.meta.gpsTo) + ' · click to follow on the Live map'}
      actions={<Link className="btn sm ghost" to="/tracking">Live map <Icon name="arrowRight" size={14} /></Link>}>
      <div className="dl-scroll">
        {moving.map((v) => {
          const t = tripOf(v.plate);
          const drv = t?.driver || F.assets.find((a: { id: unknown }) => a.id === v.aid)?.gps?.driver;
          return (
            <button key={v.id} className="dl-card" onClick={() => { setUi({ mapFocus: v.plate, mapOnly: false }); go('tracking'); }}>
              <div className="row-between"><span><span className="mono strong">{v.plate}</span>{t ? <span className="xs faint"> · {t.direction}</span> : null}</span><span className="dl-pill blue">{v.speed} km/h</span></div>
              <div className="small dl-route">{t ? t.route : 'No active trip'}</div>
              <div className="xs faint">{drv ? drv + ' · ' : ''}near {v.near ? v.near.name : '—'} · {ago(v.lastPing)}</div>
            </button>
          );
        })}
        {!moving.length ? <Empty icon="navigation" title="No trucks moving" sm /> : null}
      </div>
    </Card>
  );
}

function TicketsCard() {
  const F = useStore((s) => s.F)!;
  const db = useStore((s) => s.db);
  const live = useStore((s) => !!s.ui.gpsLive);
  const tickets = useMemo(() => buildTickets({ F, vehicles: db.vehicles, breakdowns: db.breakdowns, targets: { ...defaultTargets(F), ...loadStageOverrides() }, snapDay: dayNum(F.meta.snapshot)!, trips: db.trips, today: dayNum(new Date().toISOString())!, live }), [F, db.vehicles, db.breakdowns, db.trips, live]);
  const open = tickets.filter((t) => t.day != null && t.close == null);
  const n = (c: string) => open.filter((t) => t.colour === c).length;
  const parts: [string, number, string][] = [['On plan', n('green'), 'var(--green)'], ['Watch', n('amber'), 'var(--amber)'], ['Late', n('red'), 'var(--red)']];
  const stuck: Record<string, { n: number; d: number }> = {};
  open.forEach((t) => { if (t.cur == null) return; const s = t.stages[t.cur]; const k = s.def.label; const r = (stuck[k] = stuck[k] || { n: 0, d: 0 }); r.n++; r.d += s.days || 0; });
  const top = Object.entries(stuck).sort((a, b) => b[1].n - a[1].n).slice(0, 5);
  const avgDelay = open.length ? Math.round(open.reduce((a, t) => a + (t.delay || 0), 0) / open.length) : 0;
  return (
    <Card title="Trip tickets" sub={open.length + ' round trips open · FCL target day ' + FCL_RULE.target + ', allowed ' + FCL_RULE.allowed}
      actions={<Link className="btn sm ghost" to="/tickets">Open <Icon name="arrowRight" size={14} /></Link>}>
      <div className="tkc-big"><b>{avgDelay > 0 ? '+' + avgDelay : avgDelay}</b><span>days average delay against plan</span></div>
      <div className="tkc-bar">{parts.filter((p) => p[1]).map(([l, v, c]) => <span key={l} style={{ flex: v, background: c }} title={l + ': ' + v} />)}</div>
      <div className="tkc-leg">{parts.map(([l, v, c]) => <span key={l}><i style={{ background: c }} />{l} <b>{v}</b></span>)}</div>
      <div className="tkc-sub">Where open trips are now</div>
      {top.map(([k, r]) => (
        <div key={k} className="tkc-row" onClick={() => go('tickets')} role="button" tabIndex={0}>
          <span className="grow">{k}</span><span className="muted small">{Math.round(r.d / r.n)} d avg</span><b>{r.n}</b>
        </div>
      ))}
      <div className="tkc-foot"><Icon name="navigation" size={13} /> {tickets.filter((t) => t.gpsAhead).length} trucks are further on by GPS than the tracking report (last update {date(F.meta.trackerLast)})</div>
    </Card>
  );
}

const COST_COL: Record<string, string> = { fuel: '#2E90FA', driver: '#7A5AF8', border: '#F79009', road: '#12B76A', repairs: '#F04438', overweight: '#EE46BC', penalty: '#B42318', other: '#98A2B3', tyres: '#06AED4', unsplit: '#667085' };
function CostSplitCard() {
  const F = useStore((s) => s.F)!;
  const rows = useMemo(() => finTrips(F).filter((x) => x.cost > 0 && (x.end || '') >= '2026-01'), [F]);
  const tot: Record<string, number> = {}; COST_KEYS.forEach(([k]) => { tot[k] = rows.reduce((a, x) => a + (x.split[k] || 0), 0); });
  const all = Object.values(tot).reduce((a, b) => a + b, 0) || 1;
  const mx = Math.max(1, ...Object.values(tot));
  return (
    <Card title="Where trip money goes, 2026" sub={rows.length + ' closed trips with costs · Finance'}
      actions={<button className="btn sm ghost" onClick={() => { setUi({ tkTab: 'closed' }); go('tickets'); }}>Trip costs <Icon name="arrowRight" size={14} /></button>}>
      <div className="tkc-big"><b>{kd(all)}</b><span>trip costs · {kd(all / Math.max(1, rows.length))} per round trip</span></div>
      {COST_KEYS.filter(([k]) => tot[k] > 0).sort((a, b) => tot[b[0]] - tot[a[0]]).map(([k, l]) => (
        <div key={k} className="hbar" style={{ gridTemplateColumns: '96px minmax(0,1fr) 92px' }}>
          <span className="small strong">{l}</span>
          <div className="track"><span style={{ width: (tot[k] / mx) * 100 + '%', background: COST_COL[k] }} /></div>
          <span className="right num small"><b>{kd(tot[k])}</b> <span className="muted">{Math.round((tot[k] / all) * 100)}%</span></span>
        </div>
      ))}
      <div className="tkc-foot">Currency not stated by Finance (indicates USD).</div>
    </Card>
  );
}

/* "What do you want to see?": the questions people ask most, one click to the answer. */
const QUICK: { q: string; a: string; icon: IconName; to: string; tone: string }[] = [
  { q: 'Where are my trucks?', a: 'Live map', icon: 'map', to: 'tracking', tone: 'blue' },
  { q: 'Which trips are late?', a: 'Trip tickets', icon: 'flag', to: 'tickets', tone: 'red' },
  { q: 'What has each truck cost?', a: 'Truck costs', icon: 'receipt', to: 'costs', tone: 'amber' },
  { q: 'What is broken down?', a: 'Breakdowns & repairs', icon: 'wrench', to: 'workshop', tone: 'purple' },
  { q: 'What did WhatsApp say?', a: 'WhatsApp agents', icon: 'whatsapp', to: 'agents', tone: 'green' },
  { q: 'Any insurance or fines due?', a: 'Insurance & fines', icon: 'shield', to: 'compliance', tone: 'gray' },
];
function QuickFind() {
  return (
    <section className="qf" aria-label="Quick find">
      <div className="qf-head">What do you want to see?</div>
      <div className="qf-grid">
        {QUICK.map((x) => (
          <button key={x.to} className="qf-item" onClick={() => go(x.to)}>
            <span className={'kpi-ic tone-' + x.tone}><Icon name={x.icon} size={17} /></span>
            <span className="qf-txt"><b>{x.q}</b><span>{x.a}</span></span>
            <Icon name="chevronRight" size={15} />
          </button>
        ))}
      </div>
    </section>
  );
}
