/* Trip drawers and dialogs: trip ticket, checkpoint ticket, transit status update, edit, supervisor
   assignment, message driver. Port of A.openTrip / checkpointView / updateStatus / editTrip /
   assignSupervisor / messageDriver / setTripStage in the legacy actions.js. */
import { useState, type ReactNode } from 'react';
import type { Draft } from 'immer';
import { Badge, Icon, Progress } from '../components/ui';
import { closeAll, closeOverlay, closeTop, openDrawer, openMenu, openModal } from '../components/overlays/overlayStore';
import { confirm, openForm } from '../components/overlays/Overlays';
import { toast } from '../components/overlays/toast';
import { go } from '../app/nav';
import { FCL_RULE } from '../data/buildFcl';
import type { Db, Trip } from '../data/types';
import { ago, date, money, num, uid } from '../lib/format';
import { CheckpointStrip, DayBadge, Forecast, STAGES, checkpoints, dwellText, tstatTone } from '../lib/trips';
import { log, notify, setUi, update, useStore } from '../store/store';
import { openDriver, openVehicle } from './fleet';
import { issueLPO } from './ops';
import { invoiceForTrip, newVoucher } from './biz';

export const TSTAT = ['Moving loaded', 'Moving empty', 'Waiting to load', 'Loading', 'Loaded – waiting for documents', 'Waiting for clearance', 'In queue at border', 'Waiting to offload', 'Offloaded', 'Stopped – breakdown', 'Stopped – workshop', 'Stopped – accident', 'Stopped – driver issue', 'Stopped – overweight'];
export const REASONS = ['Border queue', 'Customs documents pending', 'Late loading at customer', 'Breakdown', 'Weighbridge / overweight', 'Driver issue', 'Road works / detour', 'Police check', 'Waiting for fuel', 'Customer not ready to offload', 'Other'];

const findTrip = (id: string) => useStore.getState().db.trips.find((t) => t.id === id);
const useTrip = (id: string) => useStore((s) => s.db.trips.find((t) => t.id === id));
const showOnMap = (plate: string) => { closeAll(); setUi({ mapFocus: plate }); go('tracking'); };
const titleWords = (s: string) => s.replace(/([a-z])([a-z]*)/gi, (_m, a: string, b: string) => a.toUpperCase() + b.toLowerCase());

/** Moves a trip entered in the app to a stage (0–5), updating truck and driver. Call inside update(). */
export function setTripStage(d: Draft<Db>, t: Draft<Trip>, stage: number) {
  t.stage = stage;
  const v = d.vehicles.find((x) => x.plate === t.plate);
  t.status = stage <= 0 ? 'Scheduled' : stage === 1 ? 'Loading' : stage === 2 ? 'In transit' : stage === 3 ? (['mbeya', 'mwanza', 'arusha'].includes(t.path) ? 'In transit' : 'At border') : stage === 4 ? 'Delivered' : 'Invoiced';
  if (stage >= 4) {
    t.progress = 1;
    t.delivered = new Date().toISOString();
    if (v) v.status = 'Idle';
    const dr = d.drivers.find((x) => x.id === t.driverId);
    if (dr) { dr.status = 'Resting'; dr.plate = null; }
  } else if (v) v.status = ({ Loading: 'Loading', 'In transit': 'On trip', 'At border': 'At border', Scheduled: 'Loading' } as Record<string, string>)[t.status];
  t.progress = Math.max(t.progress, [0, 0.02, 0.15, 0.6, 1, 1][stage]);
}

/* ---------------- trip drawer ---------------- */

const KV = ({ k, children, full }: { k: ReactNode; children: ReactNode; full?: boolean }) => (
  <div style={full ? { gridColumn: '1/-1' } : undefined}><div className="k">{k}</div><div className="v">{children}</div></div>
);
const Lnk = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <a href="#" onClick={(e) => { e.preventDefault(); onClick(); }}>{children}</a>
);

/** Trip from FCL's tracking report or Finance register. */
function FclTripBody({ t }: { t: Trip }) {
  const veh = useStore((s) => s.db.vehicles.find((v) => v.plate === t.plate));
  const dt = (t.dates || {}) as Record<string, string | null>;
  const f = t.fin;
  const ST: [string, string | null][] = [['Arrived at loading point', dt.atLoading], ['Loaded', dt.loaded], ['Exit port', dt.exitPort], ['Trip start', dt.start], ['Offloaded (outbound)', dt.offloaded], ['POD received', dt.pod], ['Arrived at mine (return load)', dt.atMine], ['Loaded at mine', dt.loadedMine], ['E-seal documents', dt.eseal], ['Escort exit from mine', dt.escortExit], ['Offloaded (return)', dt.offloadedRet]];
  const lastDone = ST.reduce((k, s, i) => (s[1] ? i : k), -1);
  const m2 = (n: number | null | undefined) => (n == null ? '—' : money(n));
  const open = t.status !== 'Delivered';
  return (
    <>
      <div className="drawer-section">
        <div className="kv">
          <KV k="Truck"><span className="mono"><Lnk onClick={() => openVehicle(t.plate)}>{t.plate}</Lnk></span> <span className="muted small">trailer not on file</span></KV>
          <KV k="Driver (GPS)">{t.driverId ? <Lnk onClick={() => openDriver(t.driverId)}>{t.driver}</Lnk> : t.driver || '—'}</KV>
          <KV k="Route">{t.route}</KV>
          <KV k="Client · cargo">{t.customer} · {t.cargo}{t.weight ? ' · ' + t.weight + ' t' : ''}</KV>
          {open ? (
            <>
              <KV k="Trip day (FCL rule)"><DayBadge t={t} /> <Forecast t={t} /></KV>
              <KV k="Transit status"><Badge tone={tstatTone(t.tstatus)}>{t.tstatus || '—'}</Badge></KV>
              <KV k="ETA (WhatsApp)">{t.eta ? <>{date(t.eta)}{t.etaTo ? ' · ' + t.etaTo : ''} <span className="small muted" title={t.etaText}>· {t.etaBy || 'group'}, {ago(t.etaAt)}</span></> : '—'}</KV>
              <KV k="Position (GPS)">Near {t.near} <span className="small muted">· {ago(t.statusAt)}</span>{veh?.gps === 'Offline' ? <> <Badge tone="red">GPS silent</Badge></> : null}</KV>
              <KV k="Tracker location">{t.trackerLoc ? titleWords(t.trackerLoc) : '—'}{t.daysAtLoc != null ? <span className="small muted"> · {t.daysAtLoc} d there</span> : null}</KV>
              <KV k={'Tracker remarks (' + date(t.trackerAt) + ')'} full><span style={{ fontWeight: 500 }}>{t.why || '—'}</span></KV>
            </>
          ) : (
            <>
              <KV k="Started · ended">{date(t.created)} → {date(t.delivered)}</KV>
              <KV k="Duration">{t.day != null ? t.day + ' days' : '—'}</KV>
            </>
          )}
        </div>
      </div>
      {open ? (
        <>
          <div className="drawer-section">
            <div className="row-between" style={{ marginBottom: 8 }}>
              <h4 style={{ margin: 0 }}>Checkpoints</h4>
              <button className="btn xs" onClick={() => checkpointView(t)}><Icon name="eye" size={13} />Checkpoint ticket</button>
            </div>
            <CheckpointStrip t={t} />
          </div>
          <div className="drawer-section">
            <h4>Trip stages (tracking report)</h4>
            <ol className="timeline">
              {ST.map((s, i) => (
                <li key={s[0]} className={s[1] ? 'done' : i === lastDone + 1 ? 'now' : ''}>
                  <span className="tl-dot" />
                  <div className="row-between grow"><span className={s[1] ? '' : 'muted'}>{s[0]}</span><span className="small muted">{s[1] ? date(s[1]) : '—'}</span></div>
                </li>
              ))}
            </ol>
          </div>
        </>
      ) : null}
      <div className="drawer-section">
        <h4>Trip P&amp;L (Finance register)</h4>
        {f || t.revenue != null ? (
          <>
            <div className="kv three">
              {([['Revenue', m2(f ? f.rev : t.revenue)], ['Core profit', m2(f ? f.profit : t.profit)], ['Profit / day', f && f.ppd != null ? money(f.ppd) : '—']] as const).map(([k, v]) => (
                <div key={k} className="kpi" style={{ padding: 12 }}><div className="small muted">{k}</div><div className="strong" style={{ fontSize: 18 }}>{v}</div></div>
              ))}
            </div>
            {f ? (
              <div className="kv" style={{ marginTop: 12 }}>
                {([
                  ['Outward', [f.outClient, f.outDest, f.outCargo, f.outTons ? f.outTons + ' t' : '', f.outRate ? '@ ' + f.outRate + '/t' : ''].filter(Boolean).join(' · ') || '—'],
                  ['Return', [f.retClient || f.retClientRaw, f.retCargo, f.retTons ? f.retTons + ' t' : '', f.retRate ? '@ ' + f.retRate + '/t' : ''].filter(Boolean).join(' · ') || '—'],
                  ...(f.roundRate != null || f.tons != null ? [['Round trip', [f.roundRate != null ? 'rate ' + f.roundRate : '', f.payload ? 'avg load ' + f.payload + ' t' : '', f.tons != null ? f.tons + ' t in all' : '', f.profitPerTon != null ? money(f.profitPerTon, 2) + ' profit per t' : ''].filter(Boolean).join(' · ') || '—'] as const] : []),
                  ...(!f.start && !f.end ? [['Dates', "Not in Finance's register"] as const] : []),
                  ['Costs recorded', f.cost && Object.keys(f.cost).length ? Object.entries(f.cost as Record<string, number>).map(([k, v]) => k + ' ' + money(v)).join(' · ') : 'Total only' + (f.costExRep != null ? ' · ' + money(f.costExRep) : '')],
                  ['Source', 'Finance row ' + f.row],
                ] as const).map(([k, v]) => <KV key={k} k={k}><span style={{ fontWeight: 500 }}>{v}</span></KV>)}
              </div>
            ) : null}
            <div className="small muted" style={{ marginTop: 8 }}><Icon name="info" size={13} /> Currency not stated by Finance (magnitudes indicate USD — to be confirmed).</div>
          </>
        ) : <div className="muted small">Not yet in the Finance register (last import 22 Nov 2026).</div>}
      </div>
    </>
  );
}

/** Trip entered in this app (not from FCL's export). */
function AppTripBody({ t }: { t: Trip }) {
  return (
    <>
      <div className="drawer-section">
        <div className="kv">
          <KV k="Truck / trailer"><span className="mono"><Lnk onClick={() => openVehicle(t.plate)}>{t.plate}</Lnk> / {t.trailer || '—'}</span></KV>
          <KV k="Driver">{t.driverId ? <Lnk onClick={() => openDriver(t.driverId)}>{t.driverId + ' · ' + t.driver}</Lnk> : <span className="tx-amber">Not assigned</span>}</KV>
          <KV k="Route">{t.route}</KV>
          <KV k="Cargo · customer">{t.cargo} · {t.weight} t<br /><span className="muted" style={{ fontWeight: 500 }}>{t.customer}</span></KV>
          <KV k="Delivery deadline">{date(t.deadline, true)}</KV>
          {t.eta ? <KV k="ETA (WhatsApp)">{t.eta ? <>{date(t.eta)}{t.etaTo ? ' · ' + t.etaTo : ''} <span className="small muted" title={t.etaText}>· {t.etaBy || 'group'}, {ago(t.etaAt)}</span></> : '—'}</KV> : null}
          <KV k="Forecast"><Forecast t={t} /></KV>
          <KV k="Current position">{t.stage >= 4 ? 'Delivered' : 'Near ' + t.near}</KV>
          <KV k="Seal number"><span className="mono">{t.seal}</span></KV>
        </div>
      </div>
      <div className="drawer-section">
        <div className="row-between" style={{ marginBottom: 8 }}>
          <h4 style={{ margin: 0 }}>Progress</h4>
          <span className="strong">{Math.round(t.progress * 100)}% · {num(Math.round((t.km || 0) * t.progress))} of {num(t.km)} km</span>
        </div>
        <Progress p={t.progress * 100} />
      </div>
      <div className="drawer-section">
        <h4>Trip timeline</h4>
        <ol className="timeline">
          {STAGES.map((s, i) => (
            <li key={s} className={i < t.stage ? 'done' : i === t.stage ? 'now' : ''}>
              <span className="tl-dot" />
              <div className="row-between grow">
                <span className={i === t.stage ? 'strong' : i > t.stage ? 'muted' : ''}>{s}</span>
                <span className="small muted">{i < t.stage ? date(new Date(new Date(t.created || Date.now()).getTime() + i * 9 * 36e5), true) : i === 4 ? 'Due ' + date(t.deadline, true) : i === t.stage ? 'Now' : '—'}</span>
              </div>
            </li>
          ))}
        </ol>
      </div>
      <div className="drawer-section">
        <h4>Trip financials</h4>
        <div className="kv three">
          <div className="kpi" style={{ padding: 12 }}><div className="k small muted">Revenue</div><div className="strong" style={{ fontSize: 18 }}>{money(t.revenue)}</div></div>
          <div className="kpi" style={{ padding: 12 }}><div className="k small muted">Fuel LPOs</div><div className="strong" style={{ fontSize: 18 }}>{t.lpoCount || 0} · {num(t.lpoLitres || 0)} L</div></div>
          <div className="kpi" style={{ padding: 12 }}><div className="k small muted">Driver advance</div><div className="strong" style={{ fontSize: 18 }}>{money(t.advance || 0)}</div></div>
        </div>
      </div>
      <div className="drawer-section">
        <h4>Documents</h4>
        {([['Delivery note / waybill', true], ['Seal photo at loading', t.stage >= 1], ['Border entry (T1 / C2)', t.stage >= 3], ['Proof of delivery (e-POD)', !!t.pod]] as const).map(([n, ok]) => (
          <div key={n} className="list-row">
            <Icon name="file" size={16} /><span className="grow">{n}</span>
            {ok ? <><Badge tone="green">Uploaded</Badge><button className="btn xs" onClick={() => toast('Downloading ' + n, t.id + ' · PDF', 'info')}><Icon name="download" size={13} /></button></> : <Badge tone="gray">Pending</Badge>}
          </div>
        ))}
      </div>
    </>
  );
}

const isFclTrip = (t: Trip) => !!(t.dates || t.fin);

function TripBody({ id }: { id: string }) {
  const t = useTrip(id);
  if (!t) return <div className="muted">This trip no longer exists.</div>;
  return isFclTrip(t) ? <FclTripBody t={t} /> : <AppTripBody t={t} />;
}
function TripSub({ id }: { id: string }) {
  const t = useTrip(id);
  if (!t) return null;
  return <><Badge>{t.status}</Badge>{t.status === 'Scheduled' ? null : <Forecast t={t} />}<span className="small muted">{t.why || ''}</span></>;
}

function advanceStage(id: string) {
  const t = findTrip(id);
  if (!t) return;
  const next = t.stage + 1;
  update((d) => { const x = d.trips.find((y) => y.id === id)!; setTripStage(d, x, next); log(d, 'Advanced trip to: ' + STAGES[next], id); }, 'Trip updated', id + ' → ' + STAGES[next]);
  if (next === 5) { const x = findTrip(id); if (x) invoiceForTrip(x); }
}

function uploadPod(id: string) {
  openForm({
    title: 'Upload proof of delivery', icon: 'upload', submit: 'Upload POD',
    fields: [{ name: 'file', label: 'Signed POD', type: 'file', full: true }, { name: 'by', label: 'Received by', required: true }, { name: 'when', label: 'Delivered at', type: 'datetime-local' }, { name: 'short', label: 'Shortage / damage (kg)', type: 'number', value: 0 }],
    onSubmit: () => update((d) => { const t = d.trips.find((y) => y.id === id)!; t.pod = true; if (t.stage < 4) setTripStage(d, t, 4); log(d, 'Uploaded POD', id); }, 'POD uploaded', id),
  });
}

function TripFoot({ id }: { id: string }) {
  const t = useTrip(id);
  if (!t) return null;
  if (t.dates)
    return (
      <>
        <button className="btn primary" onClick={() => updateStatus(t)}><Icon name="edit" size={16} />Update status</button>
        <button className="btn" onClick={() => checkpointView(t)}><Icon name="flag" size={16} />Checkpoint ticket</button>
        <button className="btn" onClick={() => showOnMap(t.plate)}><Icon name="map" size={16} />Show on map</button>
        <button className="btn" onClick={() => newVoucher({ trip: t.id })}><Icon name="receipt" size={16} />Raise voucher</button>
        <button className="btn" onClick={() => window.print()}><Icon name="printer" size={16} />Print</button>
      </>
    );
  if (t.fin)
    return (
      <>
        <button className="btn" onClick={() => openVehicle(t.plate)}><Icon name="truck" size={16} />Open truck</button>
        <button className="btn" onClick={() => window.print()}><Icon name="printer" size={16} />Print</button>
      </>
    );
  return (
    <>
      {t.stage < 5 ? <button className="btn primary" onClick={() => advanceStage(id)}><Icon name="check" size={16} />Mark: {STAGES[Math.min(5, t.stage + 1)]}</button> : null}
      <button className="btn" onClick={() => messageDriver(t.driver || 'driver', t.id)}><Icon name="message" size={16} />Message driver</button>
      <button className="btn" onClick={() => issueLPO({ plate: t.plate, trip: t.id })}><Icon name="fuel" size={16} />Issue LPO</button>
      <button className="btn" onClick={() => uploadPod(id)}><Icon name="upload" size={16} />Upload POD</button>
      <button className="btn" onClick={() => invoiceForTrip(t)}><Icon name="receipt" size={16} />Raise invoice</button>
    </>
  );
}

function cancelTrip(t: Trip) {
  confirm({
    title: 'Cancel ' + t.id + '?', text: 'The truck and driver will be released.', danger: true, yes: 'Cancel trip',
    onYes: () => {
      closeAll();
      update((d) => {
        const x = d.trips.find((y) => y.id === t.id); if (x) x.status = 'Cancelled';
        const v = d.vehicles.find((y) => y.plate === t.plate); if (v) v.status = 'Idle';
        log(d, 'Cancelled trip', t.id);
      }, 'Trip ' + t.id + ' cancelled', undefined, 'warn');
    },
  });
}

export function openTrip(id: string) {
  const t = findTrip(id);
  if (!t) return;
  openDrawer({
    kicker: 'Digital trip ticket', title: t.id, wide: true,
    lead: <span className="kpi-ic tone-blue" style={{ width: 44, height: 44, borderRadius: 12 }}><Icon name="route" size={22} /></span>,
    sub: <TripSub id={id} />,
    headActions: (
      <button className="icon-btn" title="More" onClick={(e) => openMenu(e.currentTarget, [
        { label: 'Edit trip', icon: 'edit', on: () => editTrip(id) },
        { label: 'Print trip ticket', icon: 'printer', on: () => window.print() },
        { label: 'Reassign truck / driver', icon: 'refresh', on: () => editTrip(id) },
        '-',
        { label: 'Cancel trip', icon: 'xCircle', danger: true, on: () => { const x = findTrip(id); if (x) cancelTrip(x); } },
      ])}><Icon name="moreH" size={18} /></button>
    ),
    body: <TripBody id={id} />,
    foot: <TripFoot id={id} />,
  });
}

/* ---------------- checkpoint ticket ---------------- */

function CheckpointBody({ id }: { id: string }) {
  const t = useTrip(id);
  if (!t) return null;
  const cps = checkpoints(t);
  const real = cps.length > 0 && !!cps[0].real;
  const dwellCls = (tone: string) => (tone === 'late' ? 'tx-red strong' : tone === 'warn' ? 'tx-amber strong' : '');
  return (
    <>
      <div className="row wrap" style={{ gap: 10, marginBottom: 14 }}>
        <DayBadge t={t} /><Badge tone={tstatTone(t.tstatus)}>{t.tstatus || t.status}</Badge><Forecast t={t} />
        <span className="small muted">Last update {ago(t.statusAt || t.created)} · near {t.near}</span>
      </div>
      <CheckpointStrip t={t} />
      <div className="legend" style={{ marginTop: 12 }}>
        {real ? (
          <><span><i style={{ background: 'var(--green)' }} />Cleared within 1 day</span><span><i style={{ background: 'var(--amber)' }} />1–3 days or still there</span><span><i style={{ background: 'var(--red)' }} />Over 3 days</span></>
        ) : (
          <><span><i style={{ background: 'var(--green)' }} />On plan</span><span><i style={{ background: 'var(--amber)' }} />Within allowance</span><span><i style={{ background: 'var(--red)' }} />Over allowance</span></>
        )}
        <span><i style={{ background: 'var(--border-2,#D0D5DD)' }} />Not reached</span>
      </div>
      {real ? (
        <>
          <table className="tbl compact" style={{ marginTop: 14 }}>
            <thead><tr><th>Checkpoint</th><th>In</th><th>Out</th><th className="right">Dwell</th><th className="right">Trip day at arrival</th></tr></thead>
            <tbody>
              {cps.map((c) => (
                <tr key={c.k}>
                  <td className="strong">{c.name}</td>
                  <td className="small">{c.in ? date(c.in, true) : '—'}</td>
                  <td className="small">{c.out ? date(c.out, true) : c.in ? <span className="tx-amber strong">Still there</span> : '—'}</td>
                  <td className={'right ' + dwellCls(c.tone)}>{dwellText(c.dwell)}</td>
                  <td className="right">{c.actual != null ? c.actual : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="small muted" style={{ marginTop: 10 }}>Source: {t.source || 'tracking report'} · {FCL_RULE.text}</div>
        </>
      ) : (
        <table className="tbl compact" style={{ marginTop: 14 }}>
          <thead><tr><th>Checkpoint</th><th className="right">Planned day</th><th className="right">Actual day</th><th className="right">Delay</th><th>Reached</th></tr></thead>
          <tbody>
            {cps.map((c) => (
              <tr key={c.k}>
                <td className="strong">{c.name}</td>
                <td className="right">{c.plan}</td>
                <td className="right">{c.actual != null ? c.actual : '—'}</td>
                <td className={'right ' + dwellCls(c.tone)}>{c.diff != null && c.diff > 0 ? '+' + Math.round(c.diff * 24) + ' h' : c.actual != null ? '0' : '—'}</td>
                <td className="small muted">{c.at ? date(c.at, true) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

export function checkpointView(t: Trip) {
  const id = t.id;
  openModal({
    title: 'Checkpoint ticket · ' + id, size: 'lg',
    sub: t.plate + (t.trailer ? ' / ' + t.trailer : '') + ' · ' + (t.driver || 'driver not on file') + ' · ' + t.route + ' · ' + (t.direction || 'Going'),
    body: <CheckpointBody id={id} />,
    foot: (
      <>
        <button className="btn" onClick={closeTop}>Close</button>
        <button className="btn" onClick={() => openTrip(id)}><Icon name="eye" size={15} />Full trip ticket</button>
        <button className="btn primary" onClick={() => { const x = findTrip(id); if (x) updateStatus(x); }}><Icon name="edit" size={15} />Update status</button>
      </>
    ),
  });
}

/* ---------------- update transit status ---------------- */

export function updateStatus(t: Trip) {
  openForm({
    title: 'Update transit status · ' + t.id, icon: 'navigation', sub: t.plate + ' · ' + (t.driver || 'driver not on file') + ' · near ' + t.near, submit: 'Save update',
    fields: [
      { name: 'status', label: 'Transit status', type: 'select', options: TSTAT, value: t.tstatus || 'Moving loaded', required: true },
      { name: 'location', label: 'Current location', value: t.near, required: true },
      { name: 'dir', label: 'Direction', type: 'select', options: ['Going', 'Return'], value: t.direction === 'Return' ? 'Return' : 'Going' },
      { name: 'delay', label: 'Delay vs plan (h)', type: 'number', value: Math.max(0, t.late) },
      { name: 'reason', label: 'Reason code (required when late or stopped)', type: 'select', placeholder: '— on plan —', options: REASONS, hint: 'Required whenever the truck is behind plan or stopped' },
      { name: 'notify', label: 'Notify', type: 'select', options: ['Supervisor + operations', 'Supervisor, operations + customer', 'Nobody'] },
      { name: 'note', label: 'Comment', type: 'textarea', full: true, placeholder: 'e.g. Agent confirms release tomorrow 10:00' },
    ],
    onSubmit: (v) => {
      const need = v.delay > 0 || /^Stopped/.test(v.status);
      if (need && !v.reason) {
        toast('Choose a reason code', 'A reason is required when the truck is late or stopped', 'warn');
        return false;
      }
      let extra = '';
      update((d) => {
        const x = d.trips.find((y) => y.id === t.id)!;
        x.tstatus = v.status; x.near = v.location; x.direction = v.dir; x.late = v.delay || (x.late > 0 ? 0 : x.late); x.statusAt = new Date().toISOString();
        if (v.reason) x.why = v.reason + (v.note ? ' · ' + v.note : '');
        if (/^Stopped – (breakdown|accident)/.test(v.status)) {
          const veh = d.vehicles.find((y) => y.plate === x.plate);
          if (veh) veh.status = 'Breakdown';
          const jid = 'JC-' + (Math.max(2301, ...d.jobCards.map((j) => +j.id.slice(3) || 0)) + 1);
          d.jobCards.unshift({ id: jid, plate: x.plate, issue: (v.note || v.status.replace('Stopped – ', '')) + ' · ' + v.location, who: 'Unassigned', cost: null, ageH: 0, stage: 'Reported', prio: 'High', type: /accident/.test(v.status) ? 'Accident damage' : 'Breakdown', opened: new Date().toISOString() });
          const bid = 'BD-' + (Math.max(640, ...d.breakdowns.map((b) => +b.id.slice(3) || 0)) + 1);
          d.breakdowns.unshift({ id: bid, plate: x.plate, trip: x.id, reason: v.note || v.reason || v.status, location: v.location, reported: new Date().toISOString(), etd: null, mechanic: 'Unassigned', load: v.dir === 'Return' ? 'Empty' : 'Loaded', status: 'Reported', resolved: null, downH: 0, supervisor: veh?.supervisor || '', jobCard: jid });
          notify(d, 'workshop', 'Breakdown reported', bid + ' · ' + x.plate + ' at ' + v.location, 'workshop');
          extra = ' · ' + bid + ' and ' + jid + ' opened';
        }
        log(d, 'Transit status: ' + v.status, t.id);
      });
      closeAll();
      toast('Status updated · ' + t.id, v.status + ' · ' + v.location + extra);
    },
  });
}

/* ---------------- edit trip ---------------- */

export function editTrip(id: string) {
  const t = findTrip(id);
  if (!t) return;
  const drivers = useStore.getState().db.drivers.filter((d) => d.status !== 'On leave').slice(0, 200);
  openForm({
    title: 'Edit ' + t.id, icon: 'edit', submit: 'Save changes',
    fields: [
      { name: 'deadline', label: 'Delivery deadline', type: 'date', value: (t.deadline || '').slice(0, 10) },
      { name: 'driver', label: 'Driver', type: 'select', placeholder: '— not assigned —', options: drivers.map((d) => ({ value: d.id, label: d.name + ' · ' + d.id })), value: t.driverId },
      { name: 'revenue', label: 'Trip revenue (USD)', type: 'number', value: t.revenue },
      { name: 'cargo', label: 'Cargo', value: t.cargo },
      { name: 'why', label: 'Status note', value: t.why, full: true },
    ],
    onSubmit: (v) => {
      update((d) => {
        const x = d.trips.find((y) => y.id === id)!;
        if (v.deadline) x.deadline = new Date(v.deadline + 'T17:00:00+03:00').toISOString();
        const dr = d.drivers.find((y) => y.id === v.driver);
        if (dr) { x.driverId = dr.id; x.driver = dr.name; }
        x.revenue = v.revenue === '' ? null : v.revenue;
        x.cargo = v.cargo; x.why = v.why;
        log(d, 'Edited trip', id);
      });
      closeAll();
      toast('Trip ' + id + ' updated');
    },
  });
}

/* ---------------- supervisors ---------------- */

export function assignSupervisor(plates: string[]) {
  const sups = useStore.getState().db.supervisors || [];
  const NEW = '+ New supervisor…';
  openForm({
    title: 'Assign supervisor', icon: 'users', sub: plates.length + ' truck' + (plates.length > 1 ? 's' : '') + ' selected', submit: 'Assign',
    fields: [
      sups.length ? { name: 'sup', label: 'Supervisor', type: 'select', required: true, options: [...sups, NEW] } : { name: 'sup', label: 'Supervisor name', required: true, placeholder: 'e.g. Operations supervisor' },
      { name: 'newSup', label: 'New supervisor name (if adding)', placeholder: 'Optional' },
    ],
    onSubmit: (v) => {
      const sup = v.newSup || v.sup;
      if (!sup || sup === NEW) { toast('Enter the new supervisor’s name', undefined, 'warn'); return false; }
      update((d) => {
        if (!d.supervisors.includes(sup)) d.supervisors.push(sup);
        plates.forEach((p) => { const veh = d.vehicles.find((y) => y.plate === p); if (veh) veh.supervisor = sup; });
        log(d, 'Assigned supervisor ' + sup, plates.length + ' trucks');
      }, plates.length + ' trucks assigned to ' + sup, 'They will see these trucks in their transit list');
    },
  });
}

/* ---------------- message driver ---------------- */

function MessageBody({ name, ref_, onText }: { name: string; ref_?: string; onText: (s: string) => void }) {
  const [text, setText] = useState('Please confirm your current location and ETA for ' + (ref_ || 'your trip') + '.');
  const set = (s: string) => { setText(s); onText(s); };
  return (
    <>
      <div className="wa" style={{ marginBottom: 14 }}><div className="wa-msg">Habari {name}, please confirm your current location and ETA for {ref_ || 'your trip'}. — FCL Operations</div></div>
      <div className="row wrap" style={{ marginBottom: 10 }}>
        {['Confirm location & ETA', 'Proceed to Kasumbalesa border', 'Stop at approved fuel station', 'Send photo of seal'].map((q) => (
          <button key={q} className="chip" onClick={() => set(q + ' — ' + (ref_ || ''))}>{q}</button>
        ))}
      </div>
      <textarea className="textarea" placeholder="Type a message…" value={text} onChange={(e) => set(e.target.value)} />
    </>
  );
}

export function messageDriver(name: string, ref?: string) {
  const id = uid('msg');
  let text = '';
  const mid = openModal({
    title: 'Message ' + name, sub: 'Sent via WhatsApp Business · logged against ' + (ref || 'the record'),
    body: <MessageBody key={id} name={name} ref_={ref} onText={(s) => { text = s; }} />,
    foot: (
      <>
        <button className="btn" onClick={() => closeOverlay(mid)}>Cancel</button>
        <button className="btn" onClick={() => { closeOverlay(mid); toast('Calling ' + name, 'Click-to-call via your softphone', 'info'); }}><Icon name="phone" size={15} />Call</button>
        <button className="btn primary" onClick={() => {
          closeOverlay(mid);
          update((d) => log(d, 'Sent WhatsApp to driver' + (text ? ': ' + text.slice(0, 60) : ''), ref));
          toast('Message sent to ' + name, 'Delivered on WhatsApp · reply will appear in the unified inbox');
        }}><Icon name="send" size={15} />Send on WhatsApp</button>
      </>
    ),
  });
}

/** Opens the map focused on a truck (used by row menus). */
export { showOnMap };
