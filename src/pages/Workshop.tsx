/* Workshop & breakdowns: port of the FCL workshop view and X.breakdowns (pages-fcl.js).
   Breakdowns (WhatsApp/GPS leads), trucks in the workshop now, the ops team's manual breakdown
   tracker, and causes & hotspots. */
import { Badge, Btn, Card, Kpis, PageHead, Tabs } from '../components/ui';
import { TableCard } from '../components/ui/DataTable';
import { HBars } from '../components/charts/Charts';
import { openModal } from '../components/overlays/overlayStore';
import { confirm } from '../components/overlays/Overlays';
import { newBreakdown, newJob, openBreakdown, openJob, releaseFromWorkshop } from '../actions/ops';
import { openVehicle } from '../actions/fleet';
import { go } from '../app/nav';
import type { Breakdown, JobCard } from '../data/types';
import { date, now, sum } from '../lib/format';
import { isFcl, setUi, useStore } from '../store/store';

const TABS = ['bd', 'now', 'log', 'causes'];

export function Workshop() {
  const tabUi = useStore((s) => s.ui.wsTab);
  const jobCards = useStore((s) => s.db.jobCards);
  const bds = useStore((s) => s.db.breakdowns) || [];
  const tab = TABS.includes(tabUi) ? tabUi : 'bd';
  const open = jobCards.filter((j) => j.stage !== 'Closed');
  const log = jobCards.filter((j) => /^Breakdown tracker/.test(String(j.source || '')));
  return (
    <>
      <PageHead section="Operations" title="Breakdowns & repairs"
        sub={open.length + ' trucks in repair · ' + bds.filter((b) => b.status !== 'Back on road').length + ' open breakdown leads'}
        actions={<><Btn icon="alert" onClick={() => newBreakdown()}>Report breakdown</Btn><Btn icon="plus" cls="primary" onClick={() => newJob()}>New job card</Btn></>} />
      <Tabs active={tab} onPick={(x) => setUi({ wsTab: x })} items={[
        { id: 'bd', label: 'Breakdowns', count: bds.length, icon: 'alert' },
        { id: 'now', label: 'In workshop now', count: open.length, icon: 'wrench' },
        { id: 'log', label: 'Breakdown tracker', count: log.length },
        { id: 'causes', label: 'Causes & hotspots', icon: 'chart' },
      ]} />
      {tab === 'bd' ? <Breakdowns /> : null}
      {tab === 'now' ? <InWorkshop rows={open} /> : null}
      {tab === 'log' ? <Tracker rows={log} /> : null}
      {tab === 'causes' ? <Causes log={log} bds={bds} /> : null}
    </>
  );
}

/* ---- breakdown register (X.breakdowns) ---- */
export function Breakdowns() {
  const list = useStore((s) => s.db.breakdowns) || [];
  const fcl = useStore((s) => isFcl(s.db));
  const open = list.filter((b) => b.status !== 'Back on road');
  const since30 = now() - 30 * 864e5;
  const res30 = list.filter((b) => b.status === 'Back on road' && b.resolved && Date.parse(b.resolved) >= since30);
  const locs: Record<string, number> = {};
  list.filter((b) => Date.parse(b.reported) >= since30).forEach((b) => { locs[b.location] = (locs[b.location] || 0) + 1; });
  const topLoc = Object.entries(locs).filter((x) => x[0] !== '—').sort((a, b) => b[1] - a[1])[0];
  return (
    <>
      <Kpis items={[
        { label: 'Open breakdowns', value: open.length, icon: 'alert', tone: 'red', sub: fcl ? 'WhatsApp / GPS leads' : 'on the road now' },
        { label: 'Resolved (30 days)', value: res30.length, icon: 'checkCircle', tone: 'green' },
        { label: 'Avg downtime (30 days)', value: res30.length ? Math.round(sum(res30, (b) => b.downH) / res30.length) + ' h' : '—', icon: 'clock', tone: 'amber' },
        { label: 'Most frequent location', value: topLoc ? topLoc[0] : '—', icon: 'pin', tone: 'blue', sub: topLoc ? topLoc[1] + ' in 30 days' : '' },
      ]} />
      <TableCard<Breakdown> id="bd" rows={list} pageSize={12} search={['id', 'plate', 'reason', 'location', 'mechanic']} searchPlaceholder="Search truck, reason, location…" onRow={(b) => openBreakdown(b.id)}
        filter={{ options: [{ id: 'all', label: 'All' }, { id: 'open', label: 'Open' }, { id: 'closed', label: 'Back on road' }], fn: (b, f) => (f === 'open' ? b.status !== 'Back on road' : b.status === 'Back on road') }}
        title="Breakdown register"
        sub={fcl ? 'From WhatsApp ops groups and the GPS backstop · last 90 days and all open — machine-extracted, verify before acting' : 'Reason, location, mechanic, load, downtime and back-on-road time'}
        actions={<Btn icon="plus" iconSize={14} cls="sm primary" onClick={() => newBreakdown()}>Report breakdown</Btn>}
        empty={{ icon: 'alert', title: 'No breakdowns recorded', text: 'Breakdowns reported here or picked up from WhatsApp and GPS appear in this register.' }}
        columns={[
          { key: 'id', label: 'ID', render: (b) => <span className="mono strong">{b.id}</span> },
          { key: 'plate', label: 'Truck', render: (b) => <span className="mono">{b.plate}</span> },
          { key: 'reason', label: 'Reason', render: (b) => <><div className="cell-main" style={{ maxWidth: 300, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={b.reason}>{b.reason}</div><div className="cell-sub">{b.location}{b.load && b.load !== '—' ? ' · ' + b.load : ''}</div></> },
          { key: 'reported', label: 'Reported', render: (b) => <span className="nowrap">{date(b.reported, true)}</span> },
          { key: 'downH', label: 'Downtime', align: 'right', render: (b) => <span className={b.downH > 72 ? 'tx-red strong' : b.downH > 24 ? 'tx-amber strong' : ''}>{b.downH >= 48 ? Math.round(b.downH / 24) + ' d' : b.downH + ' h'}</span> },
          { key: 'mechanic', label: 'Mechanic / owner', render: (b) => <span className="small">{b.mechanic || '—'}</span> },
          { key: 'status', label: 'Status', render: (b) => <Badge tone={b.status === 'Back on road' ? 'green' : 'red'}>{b.status}</Badge> },
        ]}
        rowMenu={(b) => [
          { label: 'Open', icon: 'eye', on: () => openBreakdown(b.id) },
          { label: 'Open truck', icon: 'truck', on: () => openVehicle(b.plate) },
          { label: 'Show on map', icon: 'map', on: () => { setUi({ mapFocus: b.plate }); go('tracking'); } },
        ]} />
    </>
  );
}

function InWorkshop({ rows }: { rows: JobCard[] }) {
  return (
    <TableCard<JobCard> id="fcl-ws" rows={rows} pageSize={15} search={['plate', 'issue', 'loc']} onRow={(j) => openVehicle(j.plate)} defaultSort="ageH" defaultDir="desc"
      title="Trucks in the workshop" sub="From the tracking report and the breakdown tracker"
      empty={{ icon: 'wrench', title: 'No trucks in the workshop', text: 'Trucks with an open job card or marked out of service appear here.' }}
      columns={[
        { key: 'plate', label: 'Truck', render: (j) => <span className="mono strong">{j.plate}</span> },
        { key: 'issue', label: 'Issue', render: (j) => <><div className="cell-main" style={{ maxWidth: 340, whiteSpace: 'normal' }}>{j.issue}</div><div className="cell-sub">{j.type}</div></> },
        { key: 'loc', label: 'Where', render: (j) => j.loc || '—' },
        { key: 'opened', label: 'Since', render: (j) => (j.opened ? date(j.opened) : '—') },
        { key: 'ageH', label: 'Days', align: 'right', render: (j) => <span className={j.ageH > 30 * 24 ? 'tx-red strong' : j.ageH > 7 * 24 ? 'tx-amber strong' : ''}>{Math.round(j.ageH / 24)}</span> },
        { key: 'stage', label: 'Stage', render: (j) => <Badge>{j.stage}</Badge> },
        { key: 'source', label: 'Source', render: (j) => <span className="small muted">{j.source}</span> },
      ]}
      rowMenu={(j) => [
        { label: 'Open truck', icon: 'truck', on: () => openVehicle(j.plate) },
        ...(j.id.startsWith('JC-') ? [{ label: 'Open job card', icon: 'wrench' as const, on: () => openJob(j.id) }] : []),
        { label: 'Release truck', icon: 'checkCircle', on: () => confirm({ title: 'Release ' + j.plate + '?', text: 'Marks the repair as done and the truck as available.', yes: 'Release', onYes: () => releaseFromWorkshop(j) }) },
      ]} />
  );
}

function trackerModal(j: JobCard) {
  const kv: [string, string][] = [
    ['Description', j.issue], ['Root cause', j.cause || '—'], ['First action', j.action || '—'],
    ['Date fixed', j.fixed ? date(j.fixed) : '—'], ['Days down', j.daysDown != null ? String(j.daysDown) : '—'], ['Status', j.status || j.stage],
    // the Excel tracker's own columns
    ...(j.ref ? ([['Breakdown Ref', j.ref], ['Where', j.where || '—'], ['Trip Ref', j.tripRef || '—'], ['Expected fix', j.expected ? date(j.expected) : '—'], ['Paid by', j.paidBy || '—'], ['Flag', j.flag || '—'],
      ...(j.check || j.checkNote ? [['Tracker check', [j.check, j.checkNote].filter(Boolean).join(' · ')]] : [])] as [string, string][]) : []),
  ];
  const upd = (j.upd || []) as [string | null, string][];
  openModal({
    title: j.plate + ' · ' + j.type, sub: (j.opened ? date(j.opened) : '') + ' · ' + (j.loc || ''),
    body: (
      <>
        <div className="kv">{kv.map(([k, v]) => <div key={k}><div className="k">{k}</div><div className="v" style={{ fontWeight: 500 }}>{v}</div></div>)}</div>
        {upd.length ? (
          <div className="drawer-section" style={{ marginTop: 14 }}>
            <h4>Updates</h4>
            <ol className="timeline">{upd.map((u, i) => <li key={i} className="done"><span className="tl-dot" /><div className="grow"><div>{u[1]}</div><div className="small muted">{u[0] ? date(u[0]) : ''}</div></div></li>)}</ol>
          </div>
        ) : null}
      </>
    ),
  });
}

function Tracker({ rows }: { rows: JobCard[] }) {
  return (
    <TableCard<JobCard> id="fcl-bdlog" rows={rows} pageSize={12} search={['plate', 'issue', 'loc', 'type', 'cause']} defaultSort="opened" defaultDir="desc"
      title="Breakdown tracker" sub="FCL Breakdown Tracker (Excel) · category, root cause, days down, who pays"
      filter={{ options: [{ id: 'all', label: 'All' }, { id: 'open', label: 'Open' }, { id: 'Closed', label: 'Resolved' }], fn: (j, f) => (f === 'open' ? j.stage !== 'Closed' : j.stage === 'Closed') }}
      onRow={trackerModal}
      empty={{ icon: 'clipboard', title: 'No tracker entries', text: "Entries from the ops team's manual breakdown tracker appear here." }}
      columns={[
        { key: 'opened', label: 'Reported', render: (j) => <><div>{j.opened ? date(j.opened) : '—'}</div>{j.ref ? <div className="cell-sub mono">{j.ref}</div> : null}</> },
        { key: 'plate', label: 'Truck', render: (j) => <><span className="mono strong">{j.plate}</span>{j.where ? <div className="cell-sub">{j.where}</div> : null}</> },
        { key: 'type', label: 'Category', render: (j) => <Badge tone="gray" nodot>{j.type}</Badge> },
        { key: 'issue', label: 'Description', render: (j) => <span className="small" style={{ display: 'inline-block', maxWidth: 320, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={j.issue}>{j.issue}</span> },
        { key: 'loc', label: 'Location', render: (j) => j.loc || '—' },
        { key: 'daysDown', label: 'Days down', align: 'right', render: (j) => (j.daysDown != null ? j.daysDown : '—') },
        { key: 'stage', label: 'Status', render: (j) => <><Badge tone={j.stage === 'Closed' ? 'green' : 'amber'}>{j.status || (j.stage === 'Closed' ? 'Resolved' : j.stage)}</Badge>{j.flag && /too long|past/i.test(j.flag) ? <div className="cell-sub tx-red">{String(j.flag).toLowerCase()}</div> : null}</> },
        { key: 'paidBy', label: 'Paid by', render: (j) => j.paidBy || <span className="muted">—</span> },
      ]} />
  );
}

function Causes({ log, bds }: { log: JobCard[]; bds: Breakdown[] }) {
  const count = <T,>(arr: T[], key: (x: T) => string | null | undefined) => {
    const m: Record<string, number> = {};
    arr.forEach((x) => { const k = key(x); if (k) m[k] = (m[k] || 0) + 1; });
    return Object.entries(m).sort((a, b) => b[1] - a[1]);
  };
  const cat = count(log, (j) => j.type);
  const loc = count(bds, (b) => (b.location && b.location !== '—' ? b.location : null)).slice(0, 10);
  const trk = count(bds, (b) => b.plate).slice(0, 10);
  const dd = log.filter((j) => j.daysDown != null);
  const none = <div className="muted small">No data yet.</div>;
  return (
    <div className="grid g-3">
      <Card title="By category" sub={'Breakdown tracker · ' + log.length + ' entries · avg ' + (dd.length ? (sum(dd, (j) => j.daysDown) / dd.length).toFixed(1) : '—') + ' days down'}>
        {cat.length ? <HBars cols="minmax(120px,190px) minmax(0,1fr) 40px" items={cat.map(([k, v]) => ({ label: k, value: v }))} /> : none}
      </Card>
      <Card title="Hotspot locations" sub="Breakdown leads, last 90 days">
        {loc.length ? <HBars cols="minmax(110px,170px) minmax(0,1fr) 40px" items={loc.map(([k, v]) => ({ label: k, value: v, color: 'var(--c2)' }))} /> : none}
      </Card>
      <Card title="Trucks with most breakdowns" sub="Last 90 days">
        {trk.length ? <HBars cols="90px minmax(0,1fr) 40px" items={trk.map(([k, v]) => ({ label: k, value: v, color: 'var(--c5)', mono: true }))} /> : none}
      </Card>
    </div>
  );
}
