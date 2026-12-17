/* Trips & dispatch: FCL view (transit report, active trips, completed trips, status history).
   Port of the FCL trips view and X.transit in pages-fcl.js. */
import { Badge, Btn, Card, Chips, Empty, Icon, Kpis, PageHead, Seg, SrcNote, Tabs } from '../components/ui';
import { TableCard } from '../components/ui/DataTable';
import { toast } from '../components/overlays/toast';
import { csvDownload } from '../actions/common';
import { assignSupervisor, checkpointView, messageDriver, openTrip, showOnMap, updateStatus } from '../actions/trips';
import { FCL_RULE } from '../data/buildFcl';
import type { Trip, Vehicle } from '../data/types';
import { ago, date, money, num } from '../lib/format';
import { ACTIVE, CheckpointMini, DayBadge, Forecast, tripDay, tstatTone } from '../lib/trips';
import { isFcl, setUi, useStore } from '../store/store';
import { newTrip } from '../actions/admin';
import { newVoucher } from '../actions/biz';

const TABS = ['transit', 'active', 'done', 'trend'];

export function Trips() {
  const db = useStore((s) => s.db);
  const ui = useStore((s) => s.ui);
  if (!isFcl(db)) return <><PageHead section="Operations" title="Trips" /><div className="card"><Empty icon="route" title="No FCL data loaded" text="Trips come from FCL's tracking report and Finance register. Load the FCL snapshot (Settings → Data) or connect the database." /></div></>;
  const all = db.trips;
  const act = all.filter((t) => ACTIVE.includes(t.status));
  const done = all.filter((t) => t.status === 'Delivered');
  const tab = TABS.includes(ui.tripTab) ? ui.tripTab : 'transit';
  return (
    <>
      <PageHead section="Operations" title="Trips"
        sub={act.length + ' active trips from the tracking report · ' + num(done.length) + ' completed trips in the Finance register'}
        actions={
          <>
            <Btn icon="download" onClick={() => csvDownload('fcl-trips.csv', all, [{ key: 'id', label: 'Trip' }, { key: 'plate', label: 'Truck' }, { key: 'direction', label: 'Leg' }, { key: 'customer', label: 'Client' }, { key: 'route', label: 'Route' }, { key: 'cargo', label: 'Cargo' }, { key: 'status', label: 'Status' }, { key: 'day', label: 'Trip days' }, { key: 'health', label: 'Health' }, { key: 'revenue', label: 'Revenue' }, { key: 'profit', label: 'Core profit' }])}>Export</Btn>
            <Btn icon="plus" cls="primary" onClick={() => newTrip()}>New trip ticket</Btn>
          </>
        } />
      <Kpis items={[
        { label: 'Active trips', value: act.length, icon: 'route', tone: 'blue', sub: act.filter((t) => t.direction === 'Going').length + ' going · ' + act.filter((t) => t.direction === 'Return').length + ' return' },
        { label: 'On track (≤ day 44)', value: act.filter((t) => t.health === 'On track').length, icon: 'checkCircle', tone: 'green' },
        { label: 'Watch (day 45–60)', value: act.filter((t) => t.health === 'Watch').length, icon: 'clock', tone: 'amber' },
        { label: 'Overdue (> day 60)', value: act.filter((t) => t.health === 'Overdue' || t.health === 'Urgent').length, icon: 'alert', tone: 'red' },
        { label: 'Waiting for documents', value: act.filter((t) => /documents|clearance|queue/.test(t.tstatus || '')).length, icon: 'file', tone: 'purple', sub: 'e-seal, gate pass, clearance' },
      ]} />
      <div style={{ marginBottom: 14 }}><SrcNote>{FCL_RULE.text} Trip day is counted from the trip start date in the tracking report.</SrcNote></div>
      <Tabs active={tab} onPick={(x) => setUi({ tripTab: x })}
        items={[{ id: 'transit', label: 'Transit report', count: act.length, icon: 'navigation' }, { id: 'active', label: 'Active trips', count: act.length }, { id: 'done', label: 'Completed (Finance)', count: done.length }, { id: 'trend', label: 'Status history', icon: 'chart' }]} />
      {tab === 'transit' ? <Transit act={act} /> : null}
      {tab === 'active' ? <ActiveTrips act={act} /> : null}
      {tab === 'done' ? <DoneTrips done={done} /> : null}
      {tab === 'trend' ? <StatusHistory /> : null}
    </>
  );
}

const tripMenu = (t: Trip) => [
  { label: 'Open trip', icon: 'eye' as const, on: () => openTrip(t.id) },
  { label: 'Checkpoint ticket', icon: 'flag' as const, on: () => checkpointView(t) },
  { label: 'Update status', icon: 'edit' as const, on: () => updateStatus(t) },
  { label: 'Show on map', icon: 'map' as const, on: () => showOnMap(t.plate) },
];

/* ---------- transit report: Going / Return, transit status, checkpoint day ---------- */
export function Transit({ act }: { act: Trip[] }) {
  const dir = useStore((s) => s.ui.trDir) || 'Going';
  const vehicles = useStore((s) => s.db.vehicles);
  const byPlate = new Map<string, Vehicle>(vehicles.map((v) => [v.plate, v]));
  const veh = (t: Trip) => byPlate.get(t.plate);
  const rows = act.filter((t) => (t.direction || 'Going') === dir);
  const late = (t: Trip) => { const td = tripDay(t); return td.day != null && td.day > td.target; };
  const grp = (t: Trip) => (/^Stopped/.test(t.tstatus || '') ? 'stopped' : /queue|clearance|documents|Waiting/.test(t.tstatus || '') ? 'waiting' : 'moving');
  const counts = { moving: rows.filter((t) => grp(t) === 'moving').length, waiting: rows.filter((t) => grp(t) === 'waiting').length, stopped: rows.filter((t) => grp(t) === 'stopped').length, late: rows.filter(late).length };
  const exportRows = () => csvDownload('transit-' + dir.toLowerCase() + '.csv', rows.map((t) => ({ ...t, sup: veh(t)?.supervisor || '', tday: tripDay(t).day })),
    [{ key: 'id', label: 'Trip' }, { key: 'plate', label: 'Truck' }, { key: 'driver', label: 'Driver' }, { key: 'sup', label: 'Supervisor' }, { key: 'customer', label: 'Customer' }, { key: 'cargo', label: 'Cargo' }, { key: 'near', label: 'Location' }, { key: 'tstatus', label: 'Transit status' }, { key: 'why', label: 'Remarks' }, { key: 'tday', label: 'Trip day' }]);
  return (
    <>
      <div className="row wrap" style={{ gap: 10, marginBottom: 14 }}>
        <Seg active={dir} onPick={(x) => setUi({ trDir: x })}
          items={[{ id: 'Going', label: 'Going · ' + act.filter((t) => (t.direction || 'Going') === 'Going').length }, { id: 'Return', label: 'Return · ' + act.filter((t) => t.direction === 'Return').length }]} />
        <Badge tone="blue">{counts.moving} moving</Badge>
        <Badge tone="amber">{counts.waiting} waiting</Badge>
        <Badge tone="red">{counts.stopped} stopped</Badge>
        <Badge tone={counts.late ? 'red' : 'green'}>{counts.late} past target day</Badge>
      </div>
      <TableCard id="transit" rows={rows} pageSize={12} exportable={false}
        title={'Transit report · ' + dir} sub={'Live GPS position with the tracking report status · ' + FCL_RULE.text}
        actions={<button className="btn sm" onClick={exportRows}><Icon name="download" size={14} />Export</button>}
        search={['id', 'plate', 'driver', 'customer', 'near', 'tstatus', 'cargo', (t) => veh(t)?.supervisor]} searchPlaceholder="Search truck, driver, location, status…"
        onRow={(t) => checkpointView(t)} defaultSort="day" defaultDir="desc"
        filter={{ options: [{ id: 'all', label: 'All' }, { id: 'late', label: 'Past target' }, { id: 'waiting', label: 'Waiting' }, { id: 'stopped', label: 'Stopped' }, { id: 'border', label: 'At border' }], fn: (t, f) => (f === 'late' ? late(t) : f === 'border' ? t.status === 'At border' : grp(t) === f) }}
        bulk={[
          { label: 'Assign supervisor', icon: 'users', on: (ids) => assignSupervisor(rows.filter((t) => ids.includes(t.id)).map((t) => t.plate)) },
          { label: 'Send WhatsApp update', icon: 'message', on: (ids) => toast('Update sent to ' + ids.length + ' drivers', 'WhatsApp broadcast') },
        ]}
        columns={[
          { key: 'plate', label: 'Truck · trailer', render: (t) => <><div className="mono strong">{t.plate}</div><div className="cell-sub">{t.trailer || 'trailer not on file'}</div></> },
          { key: 'driver', label: 'Driver', render: (t) => <><div className="cell-main">{t.driver || '—'}</div><div className="cell-sub">{veh(t)?.supervisor || 'No supervisor'}</div></> },
          { key: 'customer', label: 'Customer · cargo', render: (t) => <><div className="cell-main">{t.customer}</div><div className="cell-sub">{t.cargo}{t.weight ? ' · ' + t.weight + ' t' : ''}</div></> },
          { key: 'near', label: 'Current location', render: (t) => <><div className="cell-main">{t.near || '—'}</div><div className="cell-sub">updated {ago(t.statusAt || t.created)}</div></> },
          { key: 'tstatus', label: 'Transit status', render: (t) => <><Badge tone={tstatTone(t.tstatus)}>{t.tstatus || t.status}</Badge>{t.why && t.why !== 'On plan' ? <div className="cell-sub" style={{ maxWidth: 220, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={t.why}>{t.why}</div> : null}</> },
          { key: 'day', label: 'Trip day', sortVal: (t) => tripDay(t).day || 0, render: (t) => <DayBadge t={t} /> },
          { key: 'eta', label: 'ETA', sortVal: (t) => String(t.eta || ''), render: (t) => (t.eta ? <><div className="cell-main" title={t.etaText}>{date(t.eta)}</div><div className="cell-sub">{(t.etaTo ? t.etaTo + ' · ' : '') + (t.etaBy || 'WhatsApp')}</div></> : <span className="muted">—</span>) },
          { key: 'cps', label: 'Checkpoints', sort: false, csv: false, render: (t) => <CheckpointMini t={t} /> },
          { key: 'late', label: 'Health', sortVal: (t) => t.late, render: (t) => <Forecast t={t} /> },
        ]}
        rowMenu={(t) => [
          { label: 'Checkpoint ticket', icon: 'flag', on: () => checkpointView(t) },
          { label: 'Update status', icon: 'edit', on: () => updateStatus(t) },
          { label: 'Open trip', icon: 'eye', on: () => openTrip(t.id) },
          { label: 'Show on map', icon: 'map', on: () => showOnMap(t.plate) },
          { label: 'Raise expense voucher', icon: 'receipt', on: () => newVoucher({ trip: t.id }) },
          { label: 'Message driver', icon: 'message', on: () => messageDriver(t.driver || 'driver', t.id) },
        ]} />
    </>
  );
}

function ActiveTrips({ act }: { act: Trip[] }) {
  return (
    <TableCard id="fcl-active" rows={act} pageSize={12} search={['id', 'plate', 'driver', 'customer', 'route', 'cargo', 'near', 'why']} onRow={(t) => openTrip(t.id)} defaultSort="day" defaultDir="desc"
      filter={{ options: [{ id: 'all', label: 'All' }, { id: 'Going', label: 'Going' }, { id: 'Return', label: 'Return' }, { id: 'over', label: 'Past day 60' }], fn: (t, f) => (f === 'over' ? (t.day ?? 0) > 60 : t.direction === f) }}
      columns={[
        { key: 'id', label: 'Trip', render: (t) => <><div className="strong" style={{ whiteSpace: 'nowrap' }} title={t.id}>Trip #{t.id.split('-').pop()}</div><div className="cell-sub" style={{ whiteSpace: 'nowrap' }}>{t.created ? 'started ' + date(t.created) : 'no start date'}</div></> },
        { key: 'plate', label: 'Truck · driver', render: (t) => <><div className="mono strong">{t.plate}</div><div className="cell-sub">{t.driver || '—'}</div></> },
        { key: 'customer', label: 'Client · cargo', render: (t) => <><div className="cell-main">{t.customer}</div><div className="cell-sub">{t.cargo}</div></> },
        { key: 'route', label: 'Route', render: (t) => <><div className="cell-main">{t.route}</div><div className="cell-sub">{t.direction}</div></> },
        { key: 'near', label: 'Near (GPS)' },
        { key: 'day', label: 'Trip day', sortVal: (t) => t.day || 0, render: (t) => <DayBadge t={t} /> },
        { key: 'health', label: 'Health', render: (t) => <Forecast t={t} /> },
        { key: 'tstatus', label: 'Status', render: (t) => <Badge tone={tstatTone(t.tstatus)}>{t.tstatus}</Badge> },
      ]}
      rowMenu={tripMenu} />
  );
}

const YEARS = ['2026', '2025', '2024', '2023', 'all'];
const inYear = (t: Trip, y: string) => y === 'all' || (t.created || t.delivered || '').startsWith(y);

function DoneTrips({ done }: { done: Trip[] }) {
  const yr = useStore((s) => s.ui.finYear) || '2026';
  const rows = done.filter((t) => inYear(t, yr));
  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <Chips active={yr} onPick={(x) => setUi({ finYear: x })} items={YEARS.map((y) => ({ id: y, label: y === 'all' ? 'All years' : y, count: done.filter((t) => inYear(t, y)).length }))} />
      </div>
      <TableCard id="fcl-done" rows={rows} pageSize={12} search={['id', 'plate', 'customer', 'route', 'cargo']} onRow={(t) => openTrip(t.id)} defaultSort="created" defaultDir="desc"
        title="Completed trips" sub="Finance Fleet_Operations register · revenue and core profit per trip (currency unconfirmed)"
        columns={[
          { key: 'id', label: 'Trip', render: (t) => <span className="mono strong" style={{ whiteSpace: 'nowrap' }}>{t.id}</span> },
          { key: 'plate', label: 'Truck', render: (t) => <span className="mono">{t.plate}</span> },
          { key: 'customer', label: 'Client' },
          { key: 'route', label: 'Destination', render: (t) => (t.fin && t.fin.outDest) || '—', csv: (t) => (t.fin && t.fin.outDest) || '' },
          { key: 'created', label: 'Start', render: (t) => date(t.created) },
          { key: 'delivered', label: 'End', render: (t) => date(t.delivered) },
          { key: 'day', label: 'Days', align: 'right' },
          { key: 'revenue', label: 'Revenue', align: 'right', render: (t) => money(t.revenue) },
          { key: 'profit', label: 'Core profit', align: 'right', render: (t) => <span className={'strong ' + ((t.profit ?? 0) < 0 ? 'tx-red' : '')}>{money(t.profit)}</span> },
        ]} />
    </>
  );
}

const TREND_KEYS: [string, string][] = [['ON TRACK', 'var(--c4)'], ['WATCH', 'var(--c2)'], ['OVERDUE', 'var(--c5)'], ['URGENT', '#912018'], ['WORKSHOP', 'var(--c6)'], ['READY FOR LOADING', 'var(--c7)'], ['RESCUE', 'var(--c3)']];

function StatusHistory() {
  const tr = (useStore((s) => s.F?.trackerTrend) || []) as [string, Record<string, number>][];
  const meta = useStore((s) => s.F?.meta);
  const note = <div style={{ marginTop: 14 }}><SrcNote>Daily history from the tracking report imports up to 24 Nov 2026.{meta?.excel?.trips ? ' Trips now come from FCL\'s Excel Trip Tracker (as of ' + date(meta.excel.trips.asOf) + '), carried on by live GPS.' : ' GPS positions to 3 Dec 2026.'}</SrcNote></div>;
  if (!tr.length) return <><div className="card"><Empty icon="chart" title="No tracking report history" text="The export has no daily tracking report snapshots." /></div>{note}</>;
  const total = (c: Record<string, number>) => Object.values(c).reduce((a, b) => a + b, 0);
  const mx = Math.max(...tr.map(([, c]) => total(c)));
  return (
    <>
      <Card title="Fleet status per tracking report" sub={tr.length + ' report days · ' + date(tr[0][0]) + ' to ' + date(tr[tr.length - 1][0]) + ' · status as written by the ops team'}>
        <div className="trend-legend">{TREND_KEYS.map(([k, c]) => <span key={k}><i style={{ background: c }} />{k.charAt(0) + k.slice(1).toLowerCase()}</span>)}</div>
        <div className="mini-stack">
          {tr.map(([day, c]) => (
            <div key={day} className="col" style={{ height: (total(c) / mx) * 100 + '%' }}
              data-tip={date(day) + '\n' + TREND_KEYS.filter(([k]) => c[k]).map(([k]) => k.toLowerCase() + ': ' + c[k]).join('\n')}>
              {TREND_KEYS.map(([k, col]) => (c[k] ? <span key={k} style={{ height: (c[k] / total(c)) * 100 + '%', background: col }} /> : null))}
            </div>
          ))}
        </div>
        <div className="row-between small muted" style={{ marginTop: 6 }}><span>{date(tr[0][0])}</span><span>{date(tr[tr.length - 1][0])}</span></div>
      </Card>
      {note}
    </>
  );
}
