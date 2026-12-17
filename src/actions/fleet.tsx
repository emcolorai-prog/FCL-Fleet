/* Truck and driver drawers, and the fleet edits they open (port of A.openVehicle, A.editVehicle,
   A.openDriver and A.assignSupervisor in actions.js). Drawer bodies read the store, so they update live. */
import { useRef, type ReactNode } from 'react';
import { Avatar, Badge, Empty, Icon, Score, Tabs } from '../components/ui';
import { BarChart } from '../components/charts/Charts';
import { closeAll, openDrawer, openMenu } from '../components/overlays/overlayStore';
import { confirm, openForm } from '../components/overlays/Overlays';
import { toast } from '../components/overlays/toast';
import { BRANCHES } from '../data/reference';
import type { DocumentRec, Driver, Vehicle } from '../data/types';
import { ago, avColor, date, daysFrom, money, num } from '../lib/format';
import { Forecast } from '../lib/trips';
import { LiveMap, type LiveMapApi, type MapBase, type MapTheme } from '../components/map/LiveMap';
import { log, setUi, update, useStore } from '../store/store';
import { messageDriver, openTrip, showOnMap } from './trips';
import { issueLPO, newJob, openBreakdown } from './ops';
import { TruckFuel } from './fuel';
import { fuelRecs } from '../lib/fuel';
import { checkWaDoc, issueAdvance, openDocFile, renewDoc, uploadDoc } from './biz';
import { newTrip } from './admin';
import { go } from '../app/nav';
import { openTruckCost, truckCosts } from '../pages/TruckCosts';
import { TruckReceipts } from '../pages/Receipts';
import { TruckNotes, TruckWaSummary, useTruckNotes } from '../pages/TruckWa';
import { TruckSpentStrip } from '../pages/Spend';

export { assignSupervisor } from './trips';

/** A document picked up from a WhatsApp group: the kept PDF, who sent it, and whether a person checked it. */
function waDocRow(x: DocumentRec) {
  const wa = (x.wa || {}) as { who?: string; g?: string; t?: number };
  const dl = x.expiry ? daysFrom(x.expiry) : null;
  const badge = x.renewal === 'Needs checking' ? <Badge tone="amber">Needs checking</Badge>
    : dl == null ? <Badge tone="gray">No expiry</Badge>
    : <Badge tone={dl < 0 ? 'red' : dl <= 30 ? 'amber' : 'green'}>{dl < 0 ? 'Expired' : dl <= 30 ? dl + ' days left' : 'Valid'}</Badge>;
  return (
    <div key={x.id} className="list-row">
      <Icon name="file" size={16} />
      <div className="grow">
        <div className="strong">{x.name}</div>
        <div className="small muted">
          {x.note || 'PDF'} · from WhatsApp{wa.who ? ' · ' + wa.who : ''}{wa.t ? ' · ' + date(new Date(wa.t).toISOString()) : ''}
          {(x.also as string[] | undefined)?.length ? ' · also on ' + (x.also as string[]).join(', ') : ''}{x.expiry ? ' · expires ' + date(x.expiry) : ''}
        </div>
      </div>
      {badge}
      <button className="btn xs" onClick={() => openDocFile(x)}>Open</button>
      <button className="btn xs" onClick={() => checkWaDoc(x)}>{x.renewal === 'Needs checking' ? 'Check' : 'Edit'}</button>
    </div>
  );
}

const docTone = (s: string) => (s === 'Valid' ? 'green' : s === 'Expired' ? 'red' : 'amber');

/** Small KPI tile used in drawers. */
const Tile = ({ k, v }: { k: string; v: ReactNode }) => (
  <div className="kpi" style={{ padding: 12 }}><div className="small muted">{k}</div><div className="strong" style={{ fontSize: 17 }}>{v}</div></div>
);
const Kv = ({ k, children, cls = '' }: { k: string; children: ReactNode; cls?: string }) => (
  <div><div className="k">{k}</div><div className={'v ' + cls}>{children}</div></div>
);
/** Link-styled anchor that runs an action instead of navigating. */
const Act = ({ on, children }: { on: () => void; children: ReactNode }) => (
  <a href="#" onClick={(e) => { e.preventDefault(); on(); }}>{children}</a>
);


/* ================= coaching ================= */

function bookCoaching(d: Driver) {
  const inDays = (n: number) => { const x = new Date(); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
  openForm({
    title: 'Book coaching session', icon: 'calendar', submit: 'Book',
    fields: [
      { name: 'date', label: 'Date', type: 'date', value: inDays(3) },
      { name: 'topic', label: 'Topic', type: 'select', options: ['Harsh braking', 'Fuel-efficient driving', 'Fatigue management', 'Border procedures'] },
    ],
    onSubmit: (x) => {
      update((db) => log(db, 'Booked coaching: ' + x.topic + ' on ' + x.date, d.id), 'Coaching booked', d.name + ' notified on WhatsApp');
    },
  });
}

/* ================= vehicles ================= */

export function editVehicle(v: Vehicle) {
  const drivers = useStore.getState().db.drivers;
  openForm({
    title: 'Edit ' + v.plate, icon: 'edit', submit: 'Save',
    fields: [
      { name: 'status', label: 'Status', type: 'select', options: ['On trip', 'Loading', 'At border', 'Idle', 'Workshop', 'Breakdown'], value: v.status },
      { name: 'trailer', label: 'Trailer', value: v.trailer },
      { name: 'branch', label: 'Branch', type: 'select', options: BRANCHES.map((b) => b.name), value: v.branch },
      { name: 'odometer', label: 'Odometer (km)', type: 'number', value: v.odometer },
      { name: 'driver', label: 'Assigned driver', type: 'select', placeholder: '— none —', options: drivers.slice(0, 300).map((d) => ({ value: d.id, label: d.name + ' · ' + d.id })), value: v.driverId },
    ],
    onSubmit: (d) => {
      update((db) => {
        const x = db.vehicles.find((y) => y.id === v.id);
        if (!x) return;
        Object.assign(x, { status: d.status, trailer: d.trailer || null, branch: d.branch, odometer: d.odometer === '' ? null : d.odometer, driverId: d.driver || null });
        log(db, 'Edited vehicle', v.plate);
      }, v.plate + ' updated');
    },
  });
}

function retireVehicle(v: Vehicle) {
  confirm({
    title: 'Retire ' + v.plate + '?', text: 'The vehicle is removed from active fleet lists. Its history is kept for reports and audit.', danger: true, yes: 'Retire vehicle',
    onYes: () => {
      closeAll();
      update((db) => {
        db.vehicles = db.vehicles.filter((x) => x.id !== v.id);
        log(db, 'Retired vehicle', v.plate);
      }, v.plate + ' retired', 'History kept for 7 years', 'warn');
    },
  });
}

const vehicleMenu = (el: HTMLElement, v: Vehicle) =>
  openMenu(el, [
    { label: 'Edit vehicle', icon: 'edit', on: () => editVehicle(v) },
    { label: 'Show on map', icon: 'map', on: () => showOnMap(v.plate) },
    { label: 'Route playback (24 h)', icon: 'play', on: () => { showOnMap(v.plate); toast('Playback', 'Replaying last 24 h for ' + v.plate, 'info'); } },
    {
      label: 'Immobilise (remote)', icon: 'lock',
      on: () => confirm({ title: 'Immobilise ' + v.plate + '?', text: 'Sends a cut-off command to the GPS unit at the next safe stop. Use only for theft or unauthorised use.', danger: true, yes: 'Send command',
        onYes: () => { update((db) => log(db, 'Sent immobiliser command', v.plate)); toast('Command queued', 'Engine will be disabled at next stop with speed 0', 'warn'); } }),
    },
    '-',
    { label: 'Retire vehicle', icon: 'trash', danger: true, on: () => retireVehicle(v) },
  ]);

const useVehicle = (plate: string) => useStore((s) => s.db.vehicles.find((v) => v.plate === plate));

function VehicleSub({ plate }: { plate: string }) {
  const v = useVehicle(plate);
  if (!v) return <Badge tone="gray">Retired</Badge>;
  return <><Badge>{v.status}</Badge><Badge tone={docTone(v.docs)}>{(v.aid ? 'Insurance: ' : 'Docs: ') + v.docs}</Badge></>;
}

function VehicleTabs({ plate }: { plate: string }) {
  const v = useVehicle(plate);
  const tab = useStore((s) => s.ui.vehTab) || 'overview';
  const db = useStore((s) => s.db);
  const waCount = useTruckNotes(plate).length;
  const fuelCount = useStore((s) => fuelRecs(s.db.lpos).filter((r) => r.plate === plate && r.status !== 'Cancelled').length);
  if (!v) return null;
  const vdocs = db.documents.filter((x) => x.owner === plate || (v.trailer && x.owner === v.trailer));
  const jobs = db.jobCards.filter((j) => j.plate === plate);
  const bds = (db.breakdowns || []).filter((b) => b.plate === plate);
  return (
    <Tabs active={tab} onPick={(x) => setUi({ vehTab: x })} items={[
      { id: 'overview', label: 'Overview' },
      { id: 'docs', label: v.aid ? 'Insurance' : 'Documents', count: vdocs.length },
      { id: 'service', label: v.aid ? 'Breakdowns & repairs' : 'Service history', count: v.aid ? jobs.length + bds.length : jobs.length },
      { id: 'fuel', label: 'Fuel', count: fuelCount },
      { id: 'pl', label: v.aid ? 'Costs & P&L' : 'P&L' },
      ...(v.aid ? [{ id: 'wa', label: 'WhatsApp', count: waCount }] : []),
    ]} />
  );
}

function VehicleBody({ plate }: { plate: string }) {
  const v = useVehicle(plate);
  const db = useStore((s) => s.db);
  const tab = useStore((s) => s.ui.vehTab) || 'overview';
  if (!v) return <Empty icon="truck" title="Vehicle retired" sm />;
  if (tab === 'fuel') return <TruckFuel plate={plate} />;
  const d = db.drivers.find((x) => x.id === v.driverId);
  const trip = db.trips.find((t) => t.plate === plate && !['Delivered', 'Invoiced', 'Cancelled'].includes(t.status));
  const vdocs = db.documents.filter((x) => x.owner === plate || (v.trailer && x.owner === v.trailer));
  const jobs = db.jobCards.filter((j) => j.plate === plate);
  const bds = (db.breakdowns || []).filter((b) => b.plate === plate);
  const tyres = db.tyres.filter((t) => t.plate === plate || (v.trailer && t.plate === v.trailer));
  const docRow = (x: (typeof vdocs)[number], fcl: boolean) => {
    if (x.source === 'whatsapp') return waDocRow(x);
    const dl = daysFrom(x.expiry);
    return (
      <div key={x.id} className="list-row">
        <Icon name={fcl ? 'shield' : 'file'} size={16} />
        <div className="grow">
          <div className="strong">{x.name}</div>
          <div className="small muted">
            {fcl ? <>Cover note {x.note || '—'} · expires {date(x.expiry)} · premium {x.premium ? x.cur + ' ' + num(x.premium) : '—'}</> : <>{x.owner} · expires {date(x.expiry)}</>}
          </div>
        </div>
        <Badge tone={dl < 0 ? 'red' : dl <= 30 ? 'amber' : 'green'}>{dl < 0 ? 'Expired' : dl <= 30 ? dl + ' days left' : 'Valid'}</Badge>
        {fcl ? null : <button className="btn xs" onClick={() => renewDoc(x)}>Renew</button>}
      </div>
    );
  };

  /* ---------- FCL truck (from the fcl-ops export) ---------- */
  if (v.aid) {
    if (tab === 'docs')
      return vdocs.length ? (
        <>{vdocs.map((x) => docRow(x, true))}<div className="small muted" style={{ marginTop: 10 }}>Upload road licence and permit documents to track their expiry.</div></>
      ) : <Empty icon="file" title="No documents" sm />;
    if (tab === 'service')
      return jobs.length || bds.length ? (
        <>
          {jobs.map((j) => (
            <div key={j.id} className="list-row">
              <Icon name="wrench" size={16} />
              <div className="grow"><div className="strong">{j.issue}</div><div className="small muted">{j.type} · {j.opened ? date(j.opened) : '—'}{j.daysDown != null ? ' · ' + j.daysDown + ' days down' : ''}</div></div>
              <Badge>{j.stage}</Badge>
            </div>
          ))}
          {bds.slice(0, 12).map((b) => (
            <div key={b.id} className="list-row" style={{ cursor: 'pointer' }} onClick={() => openBreakdown(b.id)}>
              <Icon name="alert" size={16} />
              <div className="grow"><div className="strong">{b.reason}</div><div className="small muted">{b.id} · {b.location} · {date(b.reported, true)} · {b.downH} h</div></div>
              <Badge tone={b.status === 'Reported' ? 'red' : 'green'}>{b.status === 'Reported' ? 'Open' : 'Resolved'}</Badge>
            </div>
          ))}
        </>
      ) : <Empty icon="wrench" title="No breakdowns or job cards" sm />;
    if (tab === 'wa') return <TruckNotes plate={plate} />;
    if (tab === 'pl') {
      const fin = db.trips.filter((x) => x.plate === plate && x.fin).sort((a, b) => ((a.created || '') < (b.created || '') ? 1 : -1));
      const months: Record<string, { rev: number; profit: number }> = {};
      fin.forEach((x) => {
        const m = (x.delivered || x.created || '').slice(0, 7);
        if (!m || m < '2025-12') return;
        const o = (months[m] = months[m] || { rev: 0, profit: 0 });
        o.rev += x.revenue || 0;
        o.profit += x.profit || 0;
      });
      const keys = Object.keys(months).sort();
      return (
        <>
          <TruckSpend plate={plate} />
          <TruckReceipts plate={plate} />
          <div className="kv three" style={{ marginBottom: 16 }}>
            <Tile k="Trips in Finance register" v={fin.length} />
            <Tile k="Revenue (all)" v={money(fin.reduce((a, x) => a + (x.revenue || 0), 0), 'k')} />
            <Tile k="Core profit (all)" v={money(fin.reduce((a, x) => a + (x.profit || 0), 0), 'k')} />
          </div>
          {keys.length ? (
            <>
              <BarChart labels={keys.map((k) => k.slice(2))} height={200} format={(n) => money(n, 'k')}
                series={[{ name: 'Revenue', color: 'var(--c1)', values: keys.map((k) => Math.round(months[k].rev)) }, { name: 'Profit', color: 'var(--c4)', values: keys.map((k) => Math.round(months[k].profit)) }]} />
              <div className="small muted">By trip end month, 2026 · currency to be confirmed by Finance</div>
            </>
          ) : null}
          <div style={{ marginTop: 12 }}>
            {fin.slice(0, 8).map((x) => (
              <div key={x.id} className="list-row" style={{ cursor: 'pointer' }} onClick={() => openTrip(x.id)}>
                <span className="mono strong">{x.id}</span>
                <span className="grow muted small">{date(x.created)} → {date(x.delivered)} · {x.customer}</span>
                <span className="num strong">{money(x.revenue)}</span>
                <span className={'num ' + ((x.profit || 0) < 0 ? 'tx-red' : 'tx-green')}>{money(x.profit)}</span>
              </div>
            ))}
          </div>
        </>
      );
    }
    return (
      <>
        <TruckSpentStrip plate={plate} />
        {v.liveNote ? <div className="suggest" style={{ marginBottom: 14, alignItems: 'center' }}><Icon name="navigation" size={16} /><div className="grow small"><b>{v.status}</b> · {v.liveNote}</div></div> : null}
        <TruckWaSummary plate={plate} />
        <div className="kv three" style={{ marginBottom: 20 }}>
          <Tile k="Last GPS fix" v={v.lastPing ? ago(v.lastPing) : 'No GPS unit'} />
          <Tile k="Speed now" v={v.speed != null ? v.speed + ' km/h' : '—'} />
          <Tile k="Position" v={v.near ? 'Near ' + v.near.name + (v.near.km > 15 ? ' (' + v.near.km + ' km)' : '') : '—'} />
          <Tile k="Distance 24 h" v={v.km24 != null ? num(v.km24) + ' km' : '—'} />
          <Tile k="Distance 7 days" v={v.km7 != null ? num(v.km7) + ' km' : '—'} />
          <Tile k="Distance 30 days" v={v.km30 != null ? num(v.km30) + ' km' : '—'} />
        </div>
        {v.lat != null && v.lng != null ? <TruckMap v={v} /> : null}
        <div className="drawer-section">
          <h4>Assignment</h4>
          <div className="kv">
            <Kv k="Driver (Trakzee)">{d ? <Act on={() => openDriver(d.id)}>{d.name}</Act> : '—'}</Kv>
            <Kv k="Current trip">{trip ? <><Act on={() => openTrip(trip.id)}>{trip.id}</Act> · {trip.route}</> : '—'}</Kv>
            <Kv k="Owner">{v.owner || '—'}</Kv>
            <Kv k="Supervisor">{v.supervisor || 'Not assigned'}</Kv>
            <Kv k="Trailer" cls="muted">{v.trailer || 'Pairing not on file'}</Kv>
            <Kv k="GPS"><Badge>{v.gps}</Badge>{v.inYard ? <> <Badge tone="blue">In HQ yard</Badge></> : null}{v.border ? <> <Badge tone="purple">{'At ' + v.border}</Badge></> : null}</Kv>
          </div>
          {v.oos ? <div className="suggest" style={{ marginTop: 12, background: 'var(--amber-bg)' }}><Icon name="alert" size={18} /><div><b>Out of service.</b> {v.oos}</div></div> : null}
        </div>
        <div className="drawer-section">
          <h4>Compliance</h4>
          <div className="kv">
            <Kv k="Insurance (TIRA)">{v.ins ? <>{v.ins.insurer} · to {date(v.ins.end)} <Badge tone={docTone(v.docs)}>{v.docs}</Badge></> : '—'}</Kv>
            <Kv k="Police fines">{v.fine ? <>{v.fine.has ? <span className="tx-red strong">TZS {num(v.fine.amount)} unpaid</span> : <Badge tone="green">None</Badge>} <span className="small muted">checked {ago(v.fine.checked)}</span></> : '—'}</Kv>
          </div>
        </div>
        <TruckMaster aid={v.aid} />
        <div className="drawer-section">
          <h4>Details to add</h4>
          <div className="small muted">{[v.model === 'Make / model not on file' ? 'Make & model' : '', 'chassis / VIN', v.trailer ? '' : 'trailer pairing', 'fuel norm (km/L)', 'road licence & permits'].filter(Boolean).join(' · ')}.</div>
        </div>
      </>
    );
  }

  /* ---------- truck entered in the app ---------- */
  if (tab === 'docs')
    return vdocs.length ? <>{vdocs.map((x) => docRow(x, false))}</> : <Empty icon="file" title="No documents yet" sm actions={<button className="btn sm" onClick={() => uploadDoc({ owner: v.plate })}>Upload document</button>} />;
  if (tab === 'service')
    return jobs.length ? (
      <>
        {jobs.map((j) => (
          <div key={j.id} className="list-row">
            <Icon name="wrench" size={16} />
            <div className="grow"><div className="strong">{j.id} · {j.issue}</div><div className="small muted">{j.who} · opened {ago(j.opened)}</div></div>
            <Badge>{j.stage}</Badge>
            <span className="strong num">{j.cost ? money(j.cost) : '—'}</span>
          </div>
        ))}
      </>
    ) : <Empty icon="wrench" title="No job cards" text="Service history will appear here." sm />;
  if (tab === 'pl')
    return (
      <>
        <div className="muted small" style={{ marginBottom: 10 }}>Last 6 months · profit by month</div>
        <BarChart labels={['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']} height={220} format={(n) => money(n, 'k')}
          series={[
            { name: 'Revenue', color: 'var(--c1)', values: [0.82, 0.95, 0.9, 1.05, 0.98, 1].map((x) => Math.round((v.revenueMtd || 0) * x)) },
            { name: 'Cost', color: 'var(--c2)', values: [0.8, 0.9, 0.95, 0.92, 1.02, 1].map((x) => Math.round((v.costMtd || 0) * x)) },
          ]} />
      </>
    );
  return (
    <>
      <div className="kv three" style={{ marginBottom: 20 }}>
        <Tile k="Odometer" v={num(v.odometer) + ' km'} />
        <Tile k="Next service" v={v.nextService ? 'in ' + num(v.nextService) + ' km' : 'In workshop'} />
        <Tile k="Fuel economy" v={(v.kpl ?? '—') + ' km/L'} />
        <Tile k="Revenue MTD" v={money(v.revenueMtd)} />
        <Tile k="Cost MTD" v={money(v.costMtd)} />
        <Tile k="Profit MTD" v={<span className={(v.profitMtd || 0) < 0 ? 'tx-red' : 'tx-green'}>{money(v.profitMtd)}</span>} />
      </div>
      <div className="drawer-section">
        <h4>Assignment</h4>
        <div className="kv">
          <Kv k="Driver">{d ? <Act on={() => openDriver(d.id)}>{d.name} · {d.id}</Act> : '—'}</Kv>
          <Kv k="Current trip">{trip ? <><Act on={() => openTrip(trip.id)}>{trip.id}</Act> · {trip.route}</> : '—'}</Kv>
          <Kv k="Trailer" cls="mono">{v.trailer || '—'}</Kv>
          <Kv k="Branch">{v.branch}</Kv>
          <Kv k="GPS"><Badge>{v.gps}</Badge> <span className="small muted">ping {ago(v.lastPing)}</span></Kv>
          <Kv k="Chassis / VIN" cls="mono small">{v.chassis || '—'}</Kv>
        </div>
      </div>
      <div className="drawer-section">
        <h4>Tyres</h4>
        {tyres.length ? tyres.map((t) => (
          <div key={t.id} className="list-row">
            <Icon name="tyre" size={16} />
            <span className="grow"><span className="strong">{t.pos}</span> · <span className="muted">{t.brand}</span></span>
            <span className={t.tread < 4 ? 'tx-red strong' : ''}>{t.tread} mm</span>
            <Badge>{t.action}</Badge>
          </div>
        )) : <div className="muted small">No tyre records linked yet.</div>}
      </div>
    </>
  );
}

export function openVehicle(plate: string) {
  const v = useStore.getState().db.vehicles.find((x) => x.plate === plate);
  if (!v) return;
  setUi({ vehTab: 'overview' });
  openDrawer({
    kicker: v.aid ? 'Truck file · ' + (v.owner || 'FCL') : 'Truck file · ' + v.model + ' · ' + (v.year ?? ''),
    title: v.plate, wide: true,
    lead: <span className="kpi-ic tone-brand" style={{ width: 44, height: 44, borderRadius: 12 }}><Icon name="truck" size={22} /></span>,
    sub: <VehicleSub plate={plate} />,
    tabs: <VehicleTabs plate={plate} />,
    body: <VehicleBody plate={plate} />,
    headActions: <button className="icon-btn" title="More" aria-label="More actions" onClick={(e) => vehicleMenu(e.currentTarget, useStore.getState().db.vehicles.find((x) => x.plate === plate) || v)}><Icon name="moreH" size={18} /></button>,
    foot: (
      <>
        <button className="btn primary" onClick={() => newTrip({ plate: v.plate })}><Icon name="route" size={16} />Assign trip</button>
        <button className="btn" onClick={() => newJob({ plate: v.plate })}><Icon name="wrench" size={16} />New job card</button>
        <button className="btn" onClick={() => issueLPO({ plate: v.plate })}><Icon name="fuel" size={16} />Issue LPO</button>
        <button className="btn" onClick={() => uploadDoc({ owner: v.plate })}><Icon name="upload" size={16} />Upload document</button>
      </>
    ),
  });
}

/** The truck as FCL's own files describe it: Finance's Truck_Master (purchase, trailer, dangler) and the trip cost book's registration date. */
function TruckMaster({ aid }: { aid: string }) {
  const a = useStore((s) => (s.F?.assets as any[] | undefined)?.find((x) => String(x.id) === String(aid)));
  if (!a || !(a.price || a.bought || a.registered || a.trailerPrice || a.capacity)) return null;
  const buy = (price: number | null, bought: number | null, built: number | null) => [price ? money(price) : '', bought ? 'bought ' + bought : '', built ? 'built ' + built : ''].filter(Boolean).join(' · ') || '—';
  return (
    <div className="drawer-section">
      <h4>Purchase &amp; registration</h4>
      <div className="kv">
        <Kv k="Type · capacity">{[a.truckType, a.capacity ? a.capacity + ' t' : ''].filter(Boolean).join(' · ') || '—'}</Kv>
        <Kv k="Registered">{a.registered ? date(a.registered) : '—'}</Kv>
        <Kv k="Truck">{buy(a.price, a.bought, a.built)}</Kv>
        <Kv k={'Trailer' + (a.trailer ? ' ' + a.trailer : '')}>{buy(a.trailerPrice, a.trailerBought, a.trailerBuilt)}{a.trailerOwner ? <span className="muted"> · {a.trailerOwner}</span> : null}</Kv>
        {a.dangler || a.danglerPrice ? <Kv k={'Dangler' + (a.dangler ? ' ' + a.dangler : '')}>{buy(a.danglerPrice, a.danglerBought, a.danglerBuilt)}{a.danglerOwner ? <span className="muted"> · {a.danglerOwner}</span> : null}</Kv> : null}
      </div>
      <div className="small muted" style={{ marginTop: 6 }}>From Finance&apos;s Truck_Master (prices in USD as Finance states them) and the trip cost book.</div>
    </div>
  );
}

/* ================= drivers ================= */

const useDriver = (id: string) => useStore((s) => s.db.drivers.find((d) => d.id === id));

function completeRecord(d: Driver) {
  openForm({
    title: 'Complete driver record · ' + d.name, icon: 'user', size: 'lg', submit: 'Save',
    fields: [
      { name: 'name', label: 'Full legal name', value: d.name, required: true },
      { name: 'phone', label: 'Phone / WhatsApp', placeholder: '+255 7…', value: d.phone },
      { name: 'licNo', label: 'Licence number', value: d.licNo },
      { name: 'licExpiry', label: 'Licence expiry', type: 'date', value: d.licExpiry ? String(d.licExpiry).slice(0, 10) : '' },
      { name: 'passport', label: 'Passport number', value: d.passport },
      { name: 'ppExpiry', label: 'Passport expiry', type: 'date', value: d.ppExpiry ? String(d.ppExpiry).slice(0, 10) : '' },
    ],
    onSubmit: (x) => {
      update((db) => {
        const r = db.drivers.find((y) => y.id === d.id);
        if (!r) return;
        r.name = x.name;
        r.phone = x.phone || null;
        r.licNo = x.licNo || null;
        // Dates as YYYY-MM-DD: the Supabase column is a date.
        r.licExpiry = x.licExpiry || null;
        r.passport = x.passport || null;
        r.ppExpiry = x.ppExpiry || null;
        log(db, 'Completed driver record', d.id);
      }, 'Driver record saved', x.name);
    },
  });
}

function changeDriverStatus(d: Driver) {
  openForm({
    title: 'Change status', icon: 'edit', submit: 'Save',
    fields: [{ name: 'st', label: 'Status', type: 'select', options: ['Available', 'On trip', 'Resting', 'On leave', 'Suspended'], value: d.status }],
    onSubmit: (x) => update((db) => {
      const r = db.drivers.find((y) => y.id === d.id);
      if (r) r.status = x.st;
      log(db, 'Changed driver status to ' + x.st, d.id);
    }, 'Driver status updated'),
  });
}

function DriverSub({ id }: { id: string }) {
  const d = useDriver(id);
  if (!d) return null;
  return d.source
    ? <><Badge tone={/Active/.test(d.status) ? 'green' : 'gray'}>{d.status}</Badge><span className="small muted">From {d.source}</span></>
    : <><Badge>{d.status}</Badge><span className="small muted">{d.licClass}</span></>;
}

function DriverBody({ id }: { id: string }) {
  const d = useDriver(id);
  const allTrips = useStore((s) => s.db.trips);
  if (!d) return <Empty icon="user" title="Driver not found" sm />;
  const trips = allTrips.filter((t) => t.driverId === id).slice(0, 8);
  if (d.source)
    return (
      <>
        <div className="kv three" style={{ marginBottom: 20 }}>
          <Tile k="Last seen driving" v={ago(d.lastSeen)} />
          <Tile k="Days driven (90 d)" v={d.daysDriven ?? '—'} />
          <Tile k="Trucks driven (90 d)" v={d.trucksDriven ?? '—'} />
        </div>
        <div className="drawer-section">
          <h4>Assignment</h4>
          <div className="kv">
            <Kv k="Current truck" cls="mono">{d.plate ? <Act on={() => openVehicle(d.plate!)}>{d.plate}</Act> : '—'}</Kv>
            <Kv k="Last truck seen on" cls="mono">{d.lastTruck || '—'}</Kv>
            <Kv k="First seen (in 90-day GPS window)">{date(d.joined)}</Kv>
            <Kv k="Current trip">{trips[0] ? <Act on={() => openTrip(trips[0].id)}>{trips[0].id}</Act> : '—'}</Kv>
          </div>
        </div>
        <div className="drawer-section">
          <h4>Driver register — {d.phone && d.licNo ? 'on file' : 'not on file yet'}</h4>
          {([['Full legal name', d.name], ['Phone / WhatsApp', d.phone], ['Licence number, class and expiry', d.licNo ? d.licNo + (d.licExpiry ? ' · to ' + date(d.licExpiry) : '') : null], ['Passport number and expiry', d.passport ? d.passport + (d.ppExpiry ? ' · to ' + date(d.ppExpiry) : '') : null], ['Employment status', null]] as [string, string | null][]).map(([label, val], i) => (
            <div key={label} className="list-row">
              <Icon name="file" size={15} />
              <span className="grow">{label}{val && i > 0 ? <span className="muted small"> · {val}</span> : null}</span>
              {val && i > 0 ? <Badge tone="green">On file</Badge> : <Badge tone="amber">Missing</Badge>}
            </div>
          ))}
          <div className="small muted" style={{ marginTop: 8 }}>Name spelling comes from the Trakzee driver field and may vary. HR's Driver Documents Checklist is the suggested source.</div>
        </div>
      </>
    );
  return (
    <>
      <div className="kv three" style={{ marginBottom: 20 }}>
        <Tile k="Safety score" v={d.score != null ? <Score n={d.score} /> : '—'} />
        <Tile k="On-time" v={d.ontime != null ? Math.round(d.ontime * 100) + '%' : '—'} />
        <Tile k="km / L" v={d.kpl ?? '—'} />
        <Tile k="Harsh events (30 d)" v={d.harsh ?? '—'} />
        <Tile k="Trips (30 d)" v={d.trips30 ?? '—'} />
        <Tile k="Advance outstanding" v={money(d.advance)} />
      </div>
      <div className="drawer-section">
        <h4>Details</h4>
        <div className="kv">
          <Kv k="Phone / WhatsApp">{d.phone || '—'}</Kv>
          <Kv k="Licence no." cls="mono">{d.licNo || '—'}</Kv>
          <Kv k="Licence expiry" cls={d.licExpiry && daysFrom(d.licExpiry) <= 30 ? 'tx-red' : ''}>{d.licExpiry ? date(d.licExpiry) + ' · ' + daysFrom(d.licExpiry) + ' days' : '—'}</Kv>
          <Kv k="Medical expiry">{date(d.medExpiry)}</Kv>
          <Kv k="Assigned truck" cls="mono">{d.plate ? <Act on={() => openVehicle(d.plate!)}>{d.plate}</Act> : '—'}</Kv>
          <Kv k="Hours since rest" cls={d.rest >= 9 ? 'tx-red' : ''}>{d.rest != null ? d.rest + ' h' : 'Rested'}</Kv>
          <Kv k="Branch">{d.branch}</Kv>
          <Kv k="Joined">{date(d.joined)}</Kv>
        </div>
      </div>
      <div className="drawer-section">
        <h4>Recent trips</h4>
        {trips.length ? trips.map((t) => (
          <div key={t.id} className="list-row" style={{ cursor: 'pointer' }} onClick={() => openTrip(t.id)}>
            <span className="mono strong">{t.id}</span><span className="grow muted">{t.route}</span><Forecast t={t} />
          </div>
        )) : <div className="muted small">No trips yet.</div>}
      </div>
    </>
  );
}

function DriverFoot({ id }: { id: string }) {
  const d = useDriver(id);
  if (!d) return null;
  if (d.source)
    return (
      <>
        <button className="btn primary" onClick={() => completeRecord(d)}><Icon name="edit" size={16} />Complete record</button>
        {d.plate ? <button className="btn" onClick={() => showOnMap(d.plate!)}><Icon name="map" size={16} />Show truck on map</button> : null}
      </>
    );
  return (
    <>
      <button className="btn primary" onClick={() => messageDriver(d.name)}><Icon name="message" size={16} />Message</button>
      <button className="btn" onClick={() => issueAdvance({ driver: d.id })}><Icon name="dollar" size={16} />Issue advance</button>
      <button className="btn" onClick={() => bookCoaching(d)}><Icon name="calendar" size={16} />Book coaching</button>
      <button className="btn" onClick={() => changeDriverStatus(d)}><Icon name="edit" size={16} />Change status</button>
    </>
  );
}

export function openDriver(id: string) {
  const d = useStore.getState().db.drivers.find((x) => x.id === id);
  if (!d) return;
  openDrawer({
    kicker: (d.source ? 'Driver · ' : 'Driver profile · ') + d.id,
    title: d.name,
    lead: <Avatar name={d.name} cls="lg" color={avColor(d.name)} />,
    sub: <DriverSub id={id} />,
    body: <DriverBody id={id} />,
    foot: <DriverFoot id={id} />,
  });
}

/** The truck's last GPS position (and 24 h trail) on a real map: the same styles as the Live map
    (satellite by default, the choice shared with it), close enough to see the place. */
function TruckMap({ v }: { v: Vehicle }) {
  const appTheme = useStore((s) => s.prefs.theme) === 'light' ? 'light' : 'dark';
  const ui = useStore((s) => s.ui);
  const mapRef = useRef<LiveMapApi>(null);
  const base: MapBase = ui.mapBase || 'satellite';
  const theme: MapTheme = ui.mapTheme || appTheme;
  const style = base === 'satellite' ? 'Satellite' : theme === 'dark' ? 'Dark' : 'Map';
  return (
    <div className="drawer-section">
      <h4>Where it is now</h4>
      <div className={'map-wrap mini-drawer ' + (base === 'satellite' ? 'dark sat' : theme)}>
        <LiveMap ref={mapRef} vehicles={[v]} filter="all" focus={v.plate} theme={theme} base={base} labels={ui.mapLabels !== false} fences height={300} focusZoom={15} only onPick={() => undefined} />
        <div className="map-style" role="group" aria-label="Map style">
          {(['Map', 'Satellite', 'Dark'] as const).map((k) => (
            <button key={k} className={style === k ? 'on' : ''} aria-pressed={style === k}
              onClick={() => setUi(k === 'Satellite' ? { mapBase: 'satellite' } : { mapBase: 'street', mapTheme: k === 'Dark' ? 'dark' : 'light' })}>{k}</button>
          ))}
        </div>
        <div className="map-ctrl">
          <button title="Zoom in" aria-label="Zoom in" onClick={() => mapRef.current?.zoomIn()}><Icon name="plus" size={16} /></button>
          <button title="Zoom out" aria-label="Zoom out" onClick={() => mapRef.current?.zoomOut()}><Icon name="minus" size={16} /></button>
          <button title="Back to the truck" aria-label="Back to the truck" onClick={() => mapRef.current?.latest()}><Icon name="pin" size={15} /></button>
        </div>
      </div>
      <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
        <span className="small muted grow">{v.lat!.toFixed(4)}, {v.lng!.toFixed(4)} · GPS fix {ago(v.lastPing)} · line = route in the last 24 h, coloured by speed</span>
        <button className="btn xs" onClick={() => showOnMap(v.plate)}>Open on Live map</button>
        <a className="btn xs" target="_blank" rel="noopener noreferrer" href={`https://www.google.com/maps?q=${v.lat},${v.lng}`}>Google Maps</a>
      </div>
    </div>
  );
}

/* ---------- truck file: spend summary and WhatsApp ---------- */
function TruckSpend({ plate }: { plate: string }) {
  const F = useStore((s) => s.F);
  const db = useStore((s) => s.db);
  if (!F) return null;
  const owners = Object.fromEntries(db.vehicles.map((x) => [x.plate, x.owner || '']));
  const r = truckCosts(F, db.breakdowns || [], owners, 'all').find((x) => x.plate === plate);
  if (!r || !r.n) return null;
  const top = Object.entries(r.split).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])[0];
  return (
    <div className="suggest" style={{ marginBottom: 16, alignItems: 'center' }}>
      <Icon name="receipt" size={18} />
      <div className="grow"><b>{money(r.cost, 'k')} spent</b> on this truck over {r.n} round trips{top ? <> · most on <b>{top[0] === 'unsplit' ? 'not itemised' : top[0]}</b></> : null}{r.finesN ? <> · {r.finesN} fines</> : null}</div>
      <button className="btn sm" onClick={() => openTruckCost(r, 'all years')}>Cost breakdown</button>
      <button className="btn sm" onClick={() => { closeAll(); go('costs'); }}>Compare trucks</button>
    </div>
  );
}

