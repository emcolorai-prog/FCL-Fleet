/* Fuel, workshop and inventory actions: port of A.issueLPO, A.openLPO, A.newJob, A.breakdown,
   A.openJob, A.newBreakdown, A.openBreakdown, A.addPart, A.newPO (legacy actions.js) and the fuel
   planner (pages-fcl.js). Drawer bodies read the store, so they update live. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Badge, Icon, type IconName } from '../components/ui';
import { closeAll, openDrawer, openModal } from '../components/overlays/overlayStore';
import { openForm } from '../components/overlays/Overlays';
import { toast } from '../components/overlays/toast';
import type { Breakdown, GenericRec, JobCard } from '../data/types';
import { ago, date, money, now, num } from '../lib/format';
import { log, notify, update, useStore } from '../store/store';
import { openTrip } from './trips';
import { openVehicle } from './fleet';
import { newVehicle } from './admin';

export interface LpoPre { plate?: string; trip?: string; load?: string; km?: number }
export interface JobPre { plate?: string; breakdown?: boolean; type?: string }
export interface PoPre { supplier?: string; items?: string; amount?: number }

const db = () => useStore.getState().db;
const plus = (days: number) => { const x = new Date(); x.setDate(x.getDate() + days); return x.toISOString().slice(0, 10); };
const noData = (what: string, then?: () => void) => {
  toast('Add ' + what + ' first', 'This form needs ' + what + ' to choose from', 'warn');
  if (then) setTimeout(then, 300);
};
const maxNum = (base: number, ids: string[], from: number) => Math.max(base, ...ids.map((i) => +i.slice(from) || 0));
const kicon = (name: IconName, tone: string) => (
  <span className={'kpi-ic tone-' + tone} style={{ width: 44, height: 44, borderRadius: 12 }}><Icon name={name} size={22} /></span>
);
const KV = ({ items }: { items: [string, ReactNode, string?][] }) => (
  <div className="kv" style={{ marginBottom: 18 }}>
    {items.map(([k, v, cls]) => <div key={k}><div className="k">{k}</div><div className={'v ' + (cls || '')}>{v}</div></div>)}
  </div>
);
const link = (text: string, go: () => void) => <a href="#" onClick={(e) => { e.preventDefault(); go(); }}>{text}</a>;

export const MECHANICS = ['Unassigned', 'In-house mechanic', 'Tyre bay', 'Recovery team', 'Field mechanic', 'Outside workshop'];

/* ---------------- live form helpers ----------------
   openForm has no change hook, so calculators watch the form's DOM events and write values back
   through React's own input path. */
let writing = false;
function setField(form: HTMLFormElement, name: string, value: string) {
  const el = form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null;
  if (!el) return;
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  writing = true;
  try { el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })); } finally { writing = false; }
}
const fieldVal = (form: HTMLFormElement | null | undefined, name: string) => (form?.elements.namedItem(name) as HTMLInputElement | null)?.value ?? '';

function FormWatch({ render, onField, icon }: { render: (get: (n: string) => string) => ReactNode; onField?: (name: string, form: HTMLFormElement) => void; icon: IconName }) {
  const ref = useRef<HTMLDivElement>(null);
  const [form, setForm] = useState<HTMLFormElement | null>(null);
  const [, bump] = useState(0);
  useEffect(() => {
    const f = ref.current?.closest('form');
    if (!f) return;
    setForm(f);
    // React must finish handling the user's event before a calculator writes another field,
    // or it restores the field the user just changed.
    const h = (e: Event) => {
      const name = (e.target as HTMLInputElement).name;
      const mine = writing;
      setTimeout(() => { if (!mine) onField?.(name, f); bump((x) => x + 1); }, 0);
    };
    f.addEventListener('input', h);
    f.addEventListener('change', h);
    onField?.('', f);
    return () => { f.removeEventListener('input', h); f.removeEventListener('change', h); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={ref} className="suggest" style={{ margin: 0 }}>
      <Icon name={icon} size={18} style={{ flex: 'none' }} />
      <div>{form ? render((n) => fieldVal(form, n)) : null}</div>
    </div>
  );
}

/* ================= FUEL ================= */

const LOADS: Record<string, number> = { 'Loaded (≈ 30 t)': 0.5, 'Empty trailer': 0.3, 'Horse only': 0.2 };

export function fuelPlanner() {
  openForm({
    title: 'Fuel planner', icon: 'fuel', sub: 'Plan litres for a leg by load. Rates are editable until FCL agrees norms per truck.',
    fields: [
      { name: 'km', label: 'Distance (km)', type: 'number', value: 1900, required: true },
      { name: 'load', label: 'Load', type: 'select', options: Object.keys(LOADS), value: Object.keys(LOADS)[0] },
      { name: 'rate', label: 'Litres per km', type: 'number', step: '0.01', value: 0.5, hint: 'Defaults: loaded 0.50 · empty trailer 0.30 · horse only 0.20 L/km' },
      { name: 'reserve', label: 'Reserve (%)', type: 'number', value: 5 },
    ],
    intro: (
      <FormWatch icon="gauge"
        onField={(name, f) => { if (name === 'load') setField(f, 'rate', String(LOADS[fieldVal(f, 'load')] ?? 0.5)); }}
        render={(g) => { const l = Math.round((+g('km') || 0) * (+g('rate') || 0) * (1 + (+g('reserve') || 0) / 100)); return <><b>Planned:</b> {num(l)} L for this leg</>; }} />
    ),
    submit: 'Calculate',
    onSubmit: (x) => {
      const l = Math.round(x.km * (x.rate || 0) * (1 + (x.reserve || 0) / 100));
      openModal({
        title: 'Planned fuel', size: 'sm',
        body: <><div style={{ fontSize: 34, fontWeight: 800, fontFamily: 'var(--font-display)' }}>{num(l)} L</div><div className="muted">{num(x.km)} km × {x.rate} L/km + {x.reserve || 0}% reserve · {x.load}</div></>,
        foot: <><button className="btn" onClick={() => closeAll()}>Close</button><button className="btn primary" onClick={() => { closeAll(); issueLPO({ km: x.km, load: String(LOADS[x.load] ?? 0.5) }); }}><Icon name="fuel" size={15} />Issue LPO</button></>,
      });
    },
  });
}

export function issueLPO(pre: LpoPre = {}) {
  const d = db();
  if (!d.vehicles.length) return noData('vehicles', newVehicle);
  let touched = false;
  const sugOf = (f: HTMLFormElement) => Math.round((+fieldVal(f, 'km') || 0) * (+fieldVal(f, 'load') || 0.5));
  openForm({
    title: 'Issue digital LPO', icon: 'fuel', sub: 'The LPO QR code is sent to the station and the driver. Pumped litres are reconciled against GPS kilometres.',
    fields: [
      { name: 'plate', label: 'Truck', type: 'select', required: true, placeholder: 'Select truck', options: d.vehicles.slice(0, 300).map((v) => v.plate), value: pre.plate },
      { name: 'trip', label: 'Trip', type: 'select', placeholder: '— none —', options: d.trips.filter((t) => !['Delivered', 'Invoiced'].includes(t.status)).slice(0, 300).map((t) => t.id), value: pre.trip },
      { name: 'station', label: 'Station', type: 'select', required: true, options: d.stations.length ? d.stations.map((s) => s.name + ' · $' + s.price) : ['Puma Energy, Ubungo · $1.36', 'Lake Energy, Uyole · $1.38'], value: d.stations.length ? d.stations[0].name + ' · $' + d.stations[0].price : 'Puma Energy, Ubungo · $1.36' },
      { name: 'load', label: 'Load for this leg', type: 'select', options: [{ value: '0.5', label: 'Loaded · 0.5 L/km' }, { value: '0.3', label: 'Empty trailer · 0.3 L/km' }, { value: '0.2', label: 'Horse only · 0.2 L/km' }], value: pre.load || '0.5' },
      { name: 'km', label: 'Distance to next fill (km)', type: 'number', min: 1, value: pre.km || 600, hint: 'Suggested litres = km × rate for the load' },
      { name: 'litres', label: 'Litres', type: 'number', required: true, value: 300, min: 1, hint: 'Above 400 L needs fleet manager approval' },
      { name: 'odo', label: 'Odometer at fill (km)', type: 'number' },
      { name: 'valid', label: 'Valid until', type: 'date', value: plus(2) },
    ],
    intro: (
      <FormWatch icon="fuel"
        onField={(name, f) => {
          if (name === 'litres') { touched = true; return; }
          if (name && name !== 'load' && name !== 'km') return;
          const sug = sugOf(f);
          if (!touched && sug > 0 && String(sug) !== fieldVal(f, 'litres')) setField(f, 'litres', String(sug));
        }}
        render={(g) => {
          const rate = +g('load') || 0.5, km = +g('km') || 0, sug = Math.round(km * rate);
          return <><b>Fuel calculator:</b> {num(km)} km × {rate} L/km = <b>{num(sug)} L</b> suggested{sug > 400 ? <> · <span className="tx-amber strong">needs fleet manager approval</span></> : null}</>;
        }} />
    ),
    submit: 'Issue LPO',
    onSubmit: (x) => {
      const st = String(x.station).split(' · $');
      const id = '#' + (maxNum(2236, db().lpos.map((l) => l.id), 1) + 1);
      const status = x.litres > 400 ? 'Pending approval' : 'Sent';
      update((dd) => {
        const t = dd.trips.find((y) => y.id === x.trip);
        dd.lpos.unshift({
          id, plate: x.plate, trip: x.trip || '—', station: st[0], approved: x.litres, pumped: null, price: +st[1] || 1.38,
          load: x.load === '0.5' ? 'Loaded' : x.load === '0.3' ? 'Empty' : 'Horse only', km: x.km || null, odo: x.odo || null,
          valid: x.valid || null, status, issued: new Date().toISOString(), by: dd.me.name, driver: t ? t.driver : '',
        });
        if (t) { t.lpoCount = (t.lpoCount || 0) + 1; t.lpoLitres = (t.lpoLitres || 0) + x.litres; }
        log(dd, 'Issued LPO ' + id + ' · ' + x.litres + ' L', x.plate);
      }, 'LPO ' + id + (status === 'Sent' ? ' sent' : ' awaiting approval'), status === 'Sent' ? 'QR sent to ' + st[0] + ' and driver on WhatsApp' : 'Fleet manager notified for approval');
    },
  });
}

/* Decorative QR placeholder (same pattern as the legacy app). */
function FakeQr({ seed }: { seed: string }) {
  const cells: ReactNode[] = [];
  for (let i = 0; i < 21 * 21; i++) {
    const x = i % 21, y = Math.floor(i / 21);
    const corner = (x < 7 && y < 7) || (x > 13 && y < 7) || (x < 7 && y > 13);
    const on = corner ? x % 6 === 0 || y % 6 === 0 || (x % 6 > 1 && x % 6 < 5 && y % 6 > 1 && y % 6 < 5) || (x > 13 && (x - 14) % 6 === 0) : (x * 7 + y * 13 + seed.length * x) % 3 === 0;
    if (on) cells.push(<rect key={i} x={x} y={y} width="1" height="1" fill="#101828" />);
  }
  return <svg width="96" height="96" viewBox="0 0 21 21" style={{ background: '#fff', borderRadius: 8, padding: 6, border: '1px solid var(--border)' }}>{cells}</svg>;
}

const findLpo = (id: string) => db().lpos.find((x) => x.id === id);
const tankOf = (plate: string) => (db().vehicles.find((v) => v.plate === plate)?.tank as number | null) || 400;
function setLpoStatus(id: string, s: string, msg: string, sub?: string) {
  update((d) => { const l = d.lpos.find((x) => x.id === id); if (l) l.status = s; log(d, msg, 'LPO ' + id); }, msg, sub || 'LPO ' + id);
  closeAll();
}

function LpoBody({ id }: { id: string }) {
  const l = useStore((s) => s.db.lpos.find((x) => x.id === id));
  const tank = useStore((s) => (s.db.vehicles.find((v) => v.plate === l?.plate)?.tank as number | null) || 400);
  if (!l) return null;
  const over = l.pumped && l.pumped > tank;
  const trail: [string, boolean][] = [
    ['Requested · Operations', true],
    ['Approved · Fleet manager', !['Pending approval', 'Rejected'].includes(l.status)],
    ['Sent to station & driver on WhatsApp', ['Sent', 'Filled', 'On hold'].includes(l.status)],
    [l.status === 'On hold' ? 'Station receipt does not match' : 'Fuel pumped & receipt matched', ['Filled', 'On hold'].includes(l.status)],
  ];
  return (
    <>
      <KV items={[
        ['Truck · trip', <>{l.plate} · {l.trip}</>, 'mono'],
        ['Station', l.station],
        ['Approved', <>{num(l.approved)} L at ${l.price}</>],
        ['Pumped', l.pumped != null ? num(l.pumped) + ' L' : '—', over ? 'tx-red' : ''],
        ['Tank capacity', tank + ' L'],
        ['Value', money((l.pumped || l.approved) * l.price, 2)],
        ['Driver', l.driver || '—'],
        ['Issued by', <>{l.by} · {ago(l.issued)}</>],
      ]} />
      {l.status === 'On hold' ? (
        <div className="suggest" style={{ background: 'var(--red-bg)', borderColor: '#FECDCA' }}>
          <Icon name="alert" size={20} style={{ color: 'var(--red-tx)', flex: 'none' }} />
          <div><b>Why it was held:</b> {num(l.pumped)} L pumped into a {tank} L tank, and GPS shows the truck parked 2.1 km from the station at the fill time.</div>
        </div>
      ) : null}
      <div className="drawer-section">
        <h4>Approval trail</h4>
        <ol className="timeline">{trail.map(([s, done]) => <li key={s} className={done ? 'done' : ''}><span className="tl-dot" /><span className={done ? '' : 'muted'}>{s}</span></li>)}</ol>
      </div>
      <div className="drawer-section">
        <h4>QR code for station</h4>
        <div className="row" style={{ gap: 16 }}>
          <FakeQr seed={l.id} />
          <div className="small muted">Station scans this code to confirm the LPO. Single use, valid 48 h, bound to truck {l.plate}.</div>
        </div>
      </div>
    </>
  );
}

function recoverFromDriver(l: GenericRec) {
  const tank = tankOf(l.plate);
  const litres = (l.pumped || 0) - tank + 76;
  openForm({
    title: 'Recover from driver', icon: 'dollar',
    fields: [
      { name: 'litres', label: 'Litres to recover', type: 'number', value: litres },
      { name: 'amount', label: 'Amount (USD)', type: 'number', value: Math.round(litres * l.price) },
      { name: 'how', label: 'Recover via', type: 'select', options: ['Deduct from trip settlement', 'Deduct from salary (3 instalments)', 'Cash'], value: 'Deduct from trip settlement' },
    ],
    submit: 'Raise recovery',
    onSubmit: (x) => setLpoStatus(l.id, 'Rejected', 'Recovery of ' + money(x.amount) + ' raised'),
  });
}

function LpoFoot({ id }: { id: string }) {
  const l = useStore((s) => s.db.lpos.find((x) => x.id === id));
  if (!l) return null;
  return (
    <>
      {l.status === 'Pending approval' ? (
        <>
          <button className="btn primary" onClick={() => setLpoStatus(id, 'Sent', 'LPO approved and sent')}><Icon name="check" size={16} />Approve &amp; send</button>
          <button className="btn danger" onClick={() => setLpoStatus(id, 'Rejected', 'LPO rejected')}>Reject</button>
        </>
      ) : null}
      {l.status === 'On hold' ? (
        <>
          <button className="btn primary" onClick={() => { update((d) => log(d, 'Opened fuel investigation', 'LPO ' + id), 'Investigation FI-' + id.slice(1) + ' opened', 'Assigned to fleet manager · GPS trace and station CCTV requested'); closeAll(); }}><Icon name="search" size={16} />Open investigation</button>
          <button className="btn" onClick={() => recoverFromDriver(l)}>Recover from driver</button>
          <button className="btn" onClick={() => setLpoStatus(id, 'Filled', 'Discrepancy cleared')}>Clear</button>
        </>
      ) : null}
      <button className="btn" onClick={() => window.print()}><Icon name="printer" size={16} />Print</button>
    </>
  );
}

const LpoSub = ({ id }: { id: string }) => { const st = useStore((s) => s.db.lpos.find((x) => x.id === id)?.status); return st ? <Badge>{st}</Badge> : null; };

export function openLPO(id: string) {
  if (!findLpo(id)) return;
  openDrawer({ kicker: 'Digital LPO', title: 'LPO ' + id, lead: kicon('fuel', 'brand'), sub: <LpoSub id={id} />, body: <LpoBody id={id} />, foot: <LpoFoot id={id} /> });
}

/* ================= WORKSHOP ================= */

export function newJob(pre: JobPre = {}) {
  const d = db();
  if (!d.vehicles.length) return noData('vehicles', newVehicle);
  const bd = !!pre.breakdown;
  openForm({
    title: bd ? 'Report breakdown' : 'New job card', icon: bd ? 'alert' : 'wrench', tone: bd ? 'red' : 'brand',
    sub: bd ? 'Notifies the workshop and recovery team on WhatsApp within 5 minutes.' : 'Costs on this job card post to the truck P&L automatically.',
    fields: [
      { name: 'plate', label: 'Truck', type: 'select', required: true, placeholder: 'Select truck', options: d.vehicles.slice(0, 400).map((v) => v.plate), value: pre.plate },
      { name: 'type', label: 'Job type', type: 'select', options: ['Repair', 'Service', 'Preventive maintenance', 'Brakes', 'Clutch', 'Electrical', 'Tyres', 'Breakdown', 'Accident damage'], value: bd ? 'Breakdown' : pre.type || 'Repair' },
      { name: 'issue', label: 'Problem description', required: true, full: true, type: 'textarea', placeholder: bd ? 'e.g. Air leak, brakes locking — at Makambako weighbridge' : 'Describe the fault or service' },
      { name: 'location', label: bd ? 'Location' : 'Workshop', value: bd ? '' : 'Dar es Salaam main workshop', required: bd },
      { name: 'prio', label: 'Priority', type: 'select', options: ['Low', 'Medium', 'High', 'Critical'], value: bd ? 'High' : 'Medium' },
      { name: 'who', label: 'Assign to', type: 'select', options: MECHANICS, value: MECHANICS[0] },
      { name: 'est', label: 'Estimated cost (USD)', type: 'number' },
      { name: 'km', label: 'Odometer reading (km)', type: 'number', min: 0, hint: 'Used for service intervals and repeat-fault checks' },
      { name: 'release', label: 'Estimated release', type: 'date', value: plus(bd ? 2 : 1) },
      { name: 'photo', label: 'Photos', type: 'file', full: true, hint: 'Driver photos from the app are attached automatically' },
    ],
    submit: bd ? 'Report breakdown' : 'Create job card',
    onSubmit: (x) => {
      const id = 'JC-' + (maxNum(2301, db().jobCards.map((j) => j.id), 3) + 1);
      const isBd = x.type === 'Breakdown';
      update((dd) => {
        dd.jobCards.unshift({
          id, plate: x.plate, issue: x.issue + (x.location && bd ? ' · ' + x.location : ''), who: x.who, cost: x.est || null, ageH: 0, stage: 'Reported',
          prio: x.prio === 'Critical' ? 'High' : x.prio, type: x.type, km: x.km || null, release: x.release ? new Date(x.release + 'T17:00').toISOString() : null,
          opened: new Date().toISOString(), loc: bd ? x.location : x.location || '', source: 'FCL Fleet',
        });
        const v = dd.vehicles.find((y) => y.plate === x.plate);
        if (v) v.status = isBd ? 'Breakdown' : 'Workshop';
        log(dd, 'Created job card', id);
        notify(dd, 'workshop', isBd ? 'Breakdown reported' : 'Job card created', id + ' · ' + x.plate + ' · ' + x.issue, 'workshop');
      }, (isBd ? 'Breakdown reported · ' : 'Job card ') + id, isBd ? 'Recovery team and workshop alerted on WhatsApp' : 'Added to the workshop board');
    },
  });
}

/** Legacy A.breakdown: the job-card form in breakdown mode. */
export const reportBreakdownJob = () => newJob({ breakdown: true });

const JOB_STAGES = ['Reported', 'Diagnosed', 'Waiting parts', 'In repair', 'QC & release'];
const findJob = (id: string) => db().jobCards.find((x) => x.id === id);

function JobSub({ id }: { id: string }) {
  const j = useStore((s) => s.db.jobCards.find((x) => x.id === id));
  if (!j) return <Badge tone="green">Closed</Badge>;
  return <><Badge>{j.stage}</Badge><Badge tone={j.prio === 'High' ? 'red' : j.prio === 'Medium' ? 'amber' : 'gray'}>{j.prio + ' priority'}</Badge></>;
}

function JobBody({ id }: { id: string }) {
  const j = useStore((s) => s.db.jobCards.find((x) => x.id === id));
  if (!j) return <div className="muted">This job card is closed.</div>;
  const cur = JOB_STAGES.indexOf(j.stage);
  const c = j.cost as number | null;
  const lines: [string, number][] = [
    ['Parts issued from stores', c ? Math.round(c * 0.62) : 0],
    ['Labour (' + Math.max(1, Math.round(j.ageH / 6)) + ' h)', c ? Math.round(c * 0.24) : 0],
    ['Outside work', c ? Math.round(c * 0.14) : 0],
  ];
  return (
    <>
      <div className="kv" style={{ marginBottom: 18 }}>
        <div><div className="k">Truck</div><div className="v mono">{link(j.plate, () => openVehicle(j.plate))}</div></div>
        <div><div className="k">Assigned to</div><div className="v">{j.who || '—'}</div></div>
        <div className="full" style={{ gridColumn: '1/-1' }}><div className="k">Problem</div><div className="v">{j.issue}</div></div>
        <div><div className="k">Opened</div><div className="v">{j.opened ? ago(j.opened) : '—'}</div></div>
        <div><div className="k">Cost so far</div><div className="v">{c ? money(c) : '—'}</div></div>
      </div>
      <div className="drawer-section">
        <h4>Stage</h4>
        <ol className="timeline">
          {JOB_STAGES.map((s, i) => <li key={s} className={i < cur ? 'done' : i === cur ? 'now' : ''}><span className="tl-dot" /><span className={i === cur ? 'strong' : i > cur ? 'muted' : ''}>{s}</span></li>)}
        </ol>
      </div>
      <div className="drawer-section">
        <h4>Parts &amp; labour</h4>
        {lines.map(([n, v]) => <div key={n} className="list-row"><span className="grow">{n}</span><span className="strong num">{money(v)}</span></div>)}
      </div>
    </>
  );
}

function issueParts(j: JobCard) {
  const parts = db().parts;
  if (!parts.length) return toast('No stock items yet', 'Add stock items in Inventory & tyres first', 'warn');
  openForm({
    title: 'Issue parts to ' + j.id, icon: 'box',
    fields: [
      { name: 'part', label: 'Part', type: 'select', required: true, options: parts.map((p) => ({ value: p.sku, label: p.name + ' · ' + p.qty + ' in stock' })) },
      { name: 'qty', label: 'Quantity', type: 'number', value: 1, min: 1 },
    ],
    submit: 'Issue parts',
    onSubmit: (x) => {
      const qty = x.qty || 1;
      update((d) => {
        const p = d.parts.find((q) => q.sku === x.part);
        const jj = d.jobCards.find((y) => y.id === j.id);
        if (p) { p.qty = Math.max(0, p.qty - qty); if (jj) jj.cost = ((jj.cost as number) || 0) + Math.round((p.cost || 0) * qty); }
        log(d, 'Issued ' + qty + ' × ' + (p ? p.name : x.part), j.id);
      }, 'Parts issued', 'Stock and job card cost updated');
      closeAll();
    },
  });
}

function reassignJob(j: JobCard) {
  openForm({
    title: 'Reassign ' + j.id, icon: 'user',
    fields: [{ name: 'who', label: 'Mechanic', type: 'select', options: MECHANICS.concat(j.who && !MECHANICS.includes(j.who) ? [j.who] : []), value: j.who }],
    submit: 'Assign',
    onSubmit: (x) => { update((d) => { const y = d.jobCards.find((q) => q.id === j.id); if (y) y.who = x.who; log(d, 'Assigned job card to ' + x.who, j.id); }, 'Assigned to ' + x.who); closeAll(); },
  });
}

function JobFoot({ id }: { id: string }) {
  const j = useStore((s) => s.db.jobCards.find((x) => x.id === id));
  if (!j) return null;
  const i = JOB_STAGES.indexOf(j.stage);
  const next = JOB_STAGES[i + 1];
  return (
    <>
      {j.stage !== 'QC & release' ? (
        <button className="btn primary" onClick={() => { update((d) => { const y = d.jobCards.find((q) => q.id === id); if (y) y.stage = next || 'Reported'; log(d, 'Moved job card to ' + (next || 'Reported'), id); }, id + ' → ' + (next || 'Reported')); closeAll(); }}>
          <Icon name="arrowRight" size={16} />Move to {next || 'Reported'}
        </button>
      ) : (
        <button className="btn primary" onClick={() => {
          update((d) => {
            const k = d.jobCards.findIndex((q) => q.id === id);
            if (k >= 0) d.jobCards.splice(k, 1);
            const v = d.vehicles.find((y) => y.plate === j.plate);
            if (v) v.status = 'Idle';
            log(d, 'Released truck from workshop', id);
          }, j.plate + ' released to operations', 'Job card ' + id + ' closed · cost posted to truck P&L');
          closeAll();
        }}><Icon name="check" size={16} />Release truck</button>
      )}
      <button className="btn" onClick={() => issueParts(j)}><Icon name="box" size={16} />Issue parts</button>
      <button className="btn" onClick={() => reassignJob(j)}><Icon name="user" size={16} />Assign</button>
    </>
  );
}

export function openJob(id: string) {
  const j = findJob(id);
  if (!j) return;
  openDrawer({ kicker: 'Job card · ' + (j.type || 'Repair'), title: j.id, lead: kicon('wrench', 'amber'), sub: <JobSub id={id} />, body: <JobBody id={id} />, foot: <JobFoot id={id} /> });
}

/** Marks a workshop job as done and the truck as available (Workshop · "Release truck"). */
export function releaseFromWorkshop(j: JobCard) {
  update((d) => {
    const y = d.jobCards.find((q) => q.id === j.id);
    if (y) y.stage = 'Closed';
    const v = d.vehicles.find((q) => q.plate === j.plate);
    if (v) { v.status = 'Idle'; v.oos = null; }
    log(d, 'Released from workshop', j.plate);
  }, j.plate + ' released', 'Available for dispatch');
}

/* ================= BREAKDOWNS ================= */

const BD_STEPS = ['Reported', 'Mechanic en route', 'Repairing on site', 'Waiting parts', 'Towing to workshop', 'Back on road'];
const bdHours = (b: Breakdown) => (b.status !== 'Back on road' ? Math.max(0, Math.round((now() - new Date(b.reported).getTime()) / 36e5)) : b.downH);

function BdSub({ id }: { id: string }) {
  const b = useStore((s) => s.db.breakdowns.find((x) => x.id === id));
  if (!b) return null;
  const open = b.status !== 'Back on road';
  return <><Badge tone={open ? 'red' : 'green'}>{b.status}</Badge><span className="small muted">{bdHours(b)} h off the road</span></>;
}

function BdBody({ id }: { id: string }) {
  const b = useStore((s) => s.db.breakdowns.find((x) => x.id === id));
  if (!b) return null;
  const open = b.status !== 'Back on road';
  const at = BD_STEPS.indexOf(b.status);
  const updates = b.updates as { text: string; t: string }[] | undefined;
  return (
    <>
      <div className="kv" style={{ marginBottom: 18 }}>
        <div><div className="k">Truck</div><div className="v mono">{link(b.plate, () => openVehicle(b.plate))}</div></div>
        <div><div className="k">Trip</div><div className="v mono">{b.trip ? link(b.trip, () => openTrip(b.trip)) : '—'}</div></div>
        <div><div className="k">Reason</div><div className="v">{b.reason}</div></div>
        <div><div className="k">Location</div><div className="v">{b.location}</div></div>
        <div><div className="k">Load</div><div className="v">{b.load || '—'}</div></div>
        <div><div className="k">Mechanic</div><div className="v">{b.mechanic || '—'}</div></div>
        <div><div className="k">Reported</div><div className="v">{date(b.reported, true)}</div></div>
        <div><div className="k">{open ? 'Est. back on road' : 'Back on road'}</div><div className="v">{b.resolved ? date(b.resolved, true) : b.etd ? date(b.etd, true) : '—'}</div></div>
        <div><div className="k">Supervisor</div><div className="v">{b.supervisor || '—'}</div></div>
        <div><div className="k">Job card</div><div className="v mono">{b.jobCard ? link(b.jobCard, () => openJob(b.jobCard)) : '—'}</div></div>
      </div>
      {updates ? (
        <div className="drawer-section">
          <h4>Updates</h4>
          {updates.length ? (
            <ol className="timeline">{updates.map((u, i) => <li key={i} className="done"><span className="tl-dot" /><div className="grow"><div>{u.text}</div><div className="small muted">{date(u.t, true)}</div></div></li>)}</ol>
          ) : <div className="muted small">No dated updates recorded.</div>}
          {!open && b.via ? <div className="small muted" style={{ marginTop: 8 }}><Icon name="checkCircle" size={13} /> Closed: {b.via}</div> : null}
          <div className="small muted" style={{ marginTop: 6 }}><Icon name="info" size={13} /> {b.source} — verify before acting.</div>
        </div>
      ) : (
        <div className="drawer-section">
          <h4>Progress</h4>
          <ol className="timeline">
            {BD_STEPS.map((s, i) => <li key={s} className={i < at || !open ? 'done' : i === at ? 'now' : ''}><span className="tl-dot" /><span className={i > at && open ? 'muted' : ''}>{s}</span></li>)}
          </ol>
        </div>
      )}
    </>
  );
}

function updateBreakdown(b: Breakdown) {
  openForm({
    title: 'Update breakdown ' + b.id, icon: 'wrench',
    fields: [
      { name: 'status', label: 'Status', type: 'select', options: BD_STEPS.slice(0, 5), value: BD_STEPS.includes(b.status) ? b.status : 'Reported' },
      { name: 'mechanic', label: 'Mechanic(s)', value: b.mechanic === 'Unassigned' ? '' : b.mechanic, required: true },
      { name: 'etd', label: 'Estimated back on road', type: 'datetime-local' },
      { name: 'note', label: 'Comment', type: 'textarea', full: true },
    ],
    submit: 'Save',
    onSubmit: (x) => {
      update((d) => {
        const y = d.breakdowns.find((q) => q.id === b.id);
        if (!y) return;
        y.status = x.status; y.mechanic = x.mechanic;
        if (x.etd) y.etd = new Date(x.etd).toISOString();
        if (x.note && Array.isArray(y.updates)) y.updates.push({ text: x.note, t: new Date().toISOString() });
        log(d, 'Breakdown update: ' + x.status, b.id);
      }, b.id + ' updated', x.status + ' · ' + x.mechanic);
      closeAll();
    },
  });
}

function backOnRoad(b: Breakdown) {
  const hrs = bdHours(b);
  const resolved = new Date().toISOString();
  update((d) => {
    const y = d.breakdowns.find((q) => q.id === b.id);
    if (!y) return;
    y.status = 'Back on road'; y.resolved = resolved; y.downH = hrs;
    const v = d.vehicles.find((q) => q.plate === y.plate);
    if (v && v.status === 'Breakdown') v.status = y.trip ? 'On trip' : 'Idle';
    const t = y.trip ? d.trips.find((q) => q.id === y.trip) : undefined;
    if (t) { t.tstatus = y.load === 'Empty' ? 'Moving empty' : 'Moving loaded'; t.statusAt = resolved; }
    log(d, 'Back on road', b.id);
  }, b.plate + ' back on road', 'Downtime ' + hrs + ' h · driver and customer notified');
  closeAll();
}

function BdFoot({ id }: { id: string }) {
  const b = useStore((s) => s.db.breakdowns.find((x) => x.id === id));
  if (!b) return null;
  if (b.status === 'Back on road') return <button className="btn" onClick={() => window.print()}><Icon name="printer" size={15} />Print</button>;
  return (
    <>
      <button className="btn" onClick={() => updateBreakdown(b)}><Icon name="edit" size={15} />Update</button>
      {b.jobCard ? null : <button className="btn" onClick={() => { closeAll(); newJob({ plate: b.plate, breakdown: true }); }}><Icon name="wrench" size={15} />Open job card</button>}
      <button className="btn primary" onClick={() => backOnRoad(b)}><Icon name="checkCircle" size={15} />Mark back on road</button>
    </>
  );
}

export function openBreakdown(id: string) {
  const b = db().breakdowns.find((x) => x.id === id);
  if (!b) return;
  openDrawer({ kicker: 'Breakdown', title: b.id, lead: kicon('alert', 'red'), sub: <BdSub id={id} />, body: <BdBody id={id} />, foot: <BdFoot id={id} /> });
}

export function newBreakdown(pre: { plate?: string } = {}) {
  const d = db();
  if (!d.vehicles.length) return noData('vehicles', newVehicle);
  openForm({
    title: 'Report breakdown', icon: 'alert', tone: 'red', sub: 'Creates a breakdown record and a job card, and alerts the recovery team.',
    fields: [
      { name: 'plate', label: 'Truck', type: 'select', required: true, placeholder: 'Select truck', options: d.vehicles.slice(0, 400).map((v) => v.plate), value: pre.plate },
      { name: 'reason', label: 'Reason', required: true, placeholder: 'e.g. Gearbox not engaging' },
      { name: 'location', label: 'Location', required: true },
      { name: 'load', label: 'Load', type: 'select', options: ['Loaded', 'Empty'], value: 'Loaded' },
      { name: 'mechanic', label: 'Mechanic(s)', type: 'select', options: MECHANICS, value: MECHANICS[0] },
      { name: 'etd', label: 'Estimated back on road', type: 'datetime-local' },
      { name: 'photo', label: 'Photos', type: 'file', full: true },
    ],
    submit: 'Report breakdown',
    onSubmit: (x) => {
      const cur = db();
      const jid = 'JC-' + (maxNum(2301, cur.jobCards.map((j) => j.id), 3) + 1);
      const bid = 'BD-' + (maxNum(640, cur.breakdowns.map((b) => b.id), 3) + 1);
      const at = new Date().toISOString();
      update((dd) => {
        const v = dd.vehicles.find((q) => q.plate === x.plate);
        const t = dd.trips.find((q) => q.plate === x.plate && ['In transit', 'At border', 'Loading'].includes(q.status));
        dd.jobCards.unshift({ id: jid, plate: x.plate, issue: x.reason + ' · ' + x.location, who: x.mechanic, cost: null, ageH: 0, stage: 'Reported', prio: 'High', type: 'Breakdown', opened: at, loc: x.location, source: 'FCL Fleet' });
        dd.breakdowns.unshift({
          id: bid, plate: x.plate, trip: t ? t.id : '', reason: x.reason, location: x.location, reported: at, etd: x.etd ? new Date(x.etd).toISOString() : null,
          mechanic: x.mechanic, load: x.load, status: 'Reported', resolved: null, downH: 0, supervisor: v ? v.supervisor || '' : '', jobCard: jid,
        });
        if (v) v.status = 'Breakdown';
        if (t) { t.tstatus = 'Stopped – breakdown'; t.statusAt = at; }
        log(dd, 'Reported breakdown', bid);
        notify(dd, 'workshop', 'Breakdown reported', bid + ' · ' + x.plate + ' at ' + x.location, 'workshop');
      }, 'Breakdown ' + bid + ' reported', jid + ' opened · recovery team alerted on WhatsApp');
    },
  });
}

/* ================= STORES ================= */

export const PART_CATS = ['Brakes', 'Filters', 'Tyres', 'Transmission', 'Lubricants', 'Electrical', 'Engine', 'Suspension', 'Axle', 'Air system'];

export function addPart() {
  openForm({
    title: 'Add stock item', icon: 'box',
    fields: [
      { name: 'name', label: 'Part name', required: true },
      { name: 'sku', label: 'SKU / part number', required: true },
      { name: 'cat', label: 'Category', type: 'select', options: PART_CATS, value: PART_CATS[0] },
      { name: 'qty', label: 'Opening quantity', type: 'number', value: 0 },
      { name: 'reorder', label: 'Reorder level', type: 'number', value: 5 },
      { name: 'cost', label: 'Unit cost (USD)', type: 'number' },
      { name: 'bin', label: 'Bin location' },
      { name: 'supplier', label: 'Preferred supplier' },
    ],
    submit: 'Add item',
    onSubmit: (x) => {
      if (db().parts.some((p) => p.sku === x.sku)) { toast('SKU ' + x.sku + ' already exists', 'Use Adjust stock on the existing item', 'warn'); return false; }
      update((d) => {
        d.parts.unshift({ id: x.sku, sku: x.sku, name: x.name, cat: x.cat, qty: x.qty || 0, reorder: x.reorder || 0, use: 0, cost: x.cost || 0, bin: x.bin, supplier: x.supplier });
        log(d, 'Added stock item', x.sku);
      }, 'Stock item added', x.name);
    },
  });
}

export function newPO(pre: PoPre = {}) {
  const vatOf = (amount: number, mode: string) => { const net = mode === 'incl' ? amount / 1.18 : amount; const vat = mode === 'none' ? 0 : net * 0.18; return { net, vat }; };
  openForm({
    title: 'New purchase order', icon: 'cart', sub: 'POs above $2,000 need Fleet manager + MD approval.',
    fields: [
      { name: 'supplier', label: 'Supplier', required: true, placeholder: 'Supplier name', value: pre.supplier },
      { name: 'items', label: 'Items', required: true, value: pre.items, full: true },
      { name: 'amount', label: 'Amount (USD)', type: 'number', required: true, value: pre.amount },
      { name: 'vat', label: 'VAT', type: 'select', options: [{ value: 'excl', label: 'Exclusive · add 18%' }, { value: 'incl', label: 'Inclusive · 18% already in amount' }, { value: 'none', label: 'No VAT (exempt / zero-rated)' }], value: 'excl' },
      { name: 'date', label: 'Required by', type: 'date', value: plus(5) },
      { name: 'note', label: 'Notes to supplier', full: true },
    ],
    intro: (
      <FormWatch icon="receipt" render={(g) => {
        const { net, vat } = vatOf(+g('amount') || 0, g('vat'));
        return <>Net <b>{money(net, 2)}</b> · VAT 18% <b>{money(vat, 2)}</b> · Total <b>{money(net + vat, 2)}</b>{net + vat > 2000 ? <> · <span className="tx-amber strong">needs MD approval</span></> : null}</>;
      }} />
    ),
    submit: 'Create PO',
    onSubmit: (x) => {
      const { net, vat } = vatOf(x.amount, x.vat);
      const amount = Math.round((net + vat) * 100) / 100;
      const id = 'PO-' + (maxNum(1187, db().purchaseOrders.map((p) => p.id), 3) + 1);
      update((d) => {
        d.purchaseOrders.unshift({ id, supplier: x.supplier, items: x.items, amount, net: Math.round(net * 100) / 100, vat: Math.round(vat * 100) / 100, vatMode: x.vat, note: x.note, required: x.date || null, status: amount > 2000 ? 'Pending approval' : 'Ordered', date: new Date().toISOString() });
        log(d, 'Created ' + id, x.supplier);
      }, id + (amount > 2000 ? ' sent for approval' : ' sent to ' + x.supplier));
    },
  });
}
