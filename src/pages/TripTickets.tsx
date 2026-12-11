/* Trip tickets: one ticket per round trip, Dar → mine → backload → Dar, from FCL's own data.
   Active tickets (tracking report + GPS), closed trips with their costs (Finance register),
   border charges (Finance border costs, fines & penalties at the borders, GPS border time). */
import { useMemo, useState, type ReactNode } from 'react';
import { Badge, Btn, Card, Chips, Empty, Icon, Kpis, PageHead, SrcNote, Tabs } from '../components/ui';
import { TableCard } from '../components/ui/DataTable';
import { openDrawer, openModal } from '../components/overlays/overlayStore';
import { toast } from '../components/overlays/toast';
import { go } from '../app/nav';
import { FCL_RULE } from '../data/buildFcl';
import type { FclRaw } from '../data/types';
import { date, money, num } from '../lib/format';
import { xlsx, type XlSheet } from '../lib/xlsx';
import {
  COST_KEYS, DOTS, STAGE_DEFS, buildTickets, dayNum, defaultTargets, fclMedians, finTrips, finesIn, fmtDay, gpsKmIn, isPreClock, visitsIn,
  type FinTrip, type Targets, type Ticket,
} from '../lib/tickets';
import { isFcl, log, replaceWorkspace, setUi, update, useStore } from '../store/store';
import { supabase } from '../lib/supabase';
import { openForm } from '../components/overlays/Overlays';

const KEY_T = 'fcl.stageTargets';
const loadOverrides = (): Targets => { try { return JSON.parse(localStorage.getItem(KEY_T) || '{}'); } catch { return {}; } };
const saveOverrides = (t: Targets) => { try { localStorage.setItem(KEY_T, JSON.stringify(t)); } catch { /* ignore */ } };
const toneVar = (t: string) => (t === 'green' ? 'var(--green)' : t === 'amber' ? 'var(--amber)' : t === 'red' ? 'var(--red)' : 'var(--muted)');
const signed = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '±') + Math.abs(Math.round(n));
const natAmt = (cur: string, n: number) => (cur || 'TZS') + ' ' + num(n);
const STOP = /Workshop|Breakdown|Accident|Stopped/;

/** Allowances in force: FCL medians scaled to the 44-day target, plus any change saved on this computer. */
function useTargets(F: FclRaw | null) {
  const rev = useStore((s) => s.ui.stageRev) || 0;
  return useMemo(() => {
    const base = F ? defaultTargets(F) : {};
    const over = loadOverrides();
    return { base, over, all: { ...base, ...over } as Targets };
  }, [F, rev]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function TripTickets() {
  const db = useStore((s) => s.db);
  const F = useStore((s) => s.F);
  const tab = useStore((s) => s.ui.tkTab) || 'active';
  const T = useTargets(F);
  const live = useStore((s) => !!s.ui.gpsLive);
  // with live GPS the tickets are counted to today; without it, to the day of the FCL export
  const snapDay = F ? (live ? dayNum(new Date().toISOString())! : dayNum(F.meta.snapshot)!) : 0;
  const tickets = useMemo(() => (F ? buildTickets({ F, vehicles: db.vehicles, breakdowns: db.breakdowns, targets: T.all, snapDay, trips: db.trips, today: dayNum(new Date().toISOString())!, live }) : []), [F, db.vehicles, db.breakdowns, db.trips, T.all, snapDay, live]);
  const fin = useMemo(() => (F ? finTrips(F) : []), [F]);
  if (!isFcl(db) || !F) return <><PageHead section="Operations" title="Trip tickets" /><div className="card"><Empty icon="route" title="No FCL data loaded" text="Trip tickets are built from FCL's tracking report, GPS and Finance register." /></div></>;
  const checks = tickets.flatMap((t) => t.checks.map((c) => ({ t, c })));
  return (
    <>
      <PageHead section="Operations" title="Trip tickets"
        sub={<>One ticket per round trip, Dar → mine → backload → Dar. Stage dates from FCL's tracking report (last update {date(F.meta.trackerLast)}){live ? <>, later stages and truck positions from live GPS, days counted to today.</> : <>, truck positions from GPS (to {date(F.meta.gpsTo, true)} EAT).</>}</>}
        actions={<>
          {checks.length ? <Btn icon="clipboard" cls="tk-checks" onClick={() => openChecks(checks)}>{checks.length + ' data checks'}</Btn> : null}
          <Btn icon="flag" onClick={() => openTargets(F)}>Stage targets</Btn>
        </>} />
      <Tabs active={tab} onPick={(x) => setUi({ tkTab: x })} items={[
        { id: 'active', label: 'Active tickets', icon: 'route', count: tickets.length },
        { id: 'closed', label: 'Closed trips · costs', icon: 'dollar', count: fin.length },
        { id: 'border', label: 'Border charges', icon: 'flag' },
      ]} />
      {tab === 'active' ? <Active tickets={tickets} F={F} snapDay={snapDay} /> : tab === 'closed' ? <Closed fin={fin} F={F} /> : <Border fin={fin} F={F} />}
    </>
  );
}

/* ================================================================ ACTIVE TICKETS */

function Active({ tickets, F, snapDay }: { tickets: Ticket[]; F: FclRaw; snapDay: number }) {
  const ui = useStore((s) => s.ui);
  const db = useStore((s) => s.db);
  const f = ui.tkF || 'all', leg = ui.tkLeg || 'both';
  const [q, setQ] = useState('');
  const stopped = (t: Ticket) => STOP.test(t.status);
  const noDates = (t: Ticket) => t.day == null;
  const tripOf = (t: Ticket) => db.trips.find((x) => x.plate === t.plate && x.status !== 'Delivered');
  const qq = q.toLowerCase().replace(/[\s-]/g, '');
  const rows = tickets
    .filter((t) => (f === 'late' ? t.colour === 'red' : f === 'watch' ? t.colour === 'amber' : f === 'ontime' ? t.colour === 'green' : f === 'stopped' ? stopped(t) : f === 'nodates' ? noDates(t) : true))
    .filter((t) => (leg === 'both' ? true : leg === 'going' ? t.leg === 'Going' : t.leg === 'Return'))
    .filter((t) => !qq || [t.plate, t.client, t.retClient, t.dest, t.driver, t.cargo, t.gpsText || ''].some((x) => String(x).toLowerCase().replace(/[\s-]/g, '').includes(qq)))
    .sort((a, b) => (b.finish ?? -1) - (a.finish ?? -1) || (b.day ?? -1) - (a.day ?? -1) || a.plate.localeCompare(b.plate));
  const cnt = { all: tickets.length, late: tickets.filter((t) => t.colour === 'red').length, watch: tickets.filter((t) => t.colour === 'amber').length, ontime: tickets.filter((t) => t.colour === 'green').length, stopped: tickets.filter(stopped).length, nodates: tickets.filter(noDates).length };
  const exp = () => {
    const sh: XlSheet = { name: 'Trip tickets', title: 'TRIP TICKETS - ' + fmtDay(snapDay).toUpperCase() + ' ' + dayIsoYear(snapDay), sub: 'Stage dates from the tracking report (to ' + date(F.meta.trackerLast) + ')' + (snapDay !== dayNum(F.meta.snapshot) ? ' · later stages and days from live GPS' : ' · GPS to ' + date(F.meta.gpsTo, true) + ' EAT') + ' · FCL rule: target day ' + FCL_RULE.target + ', allowed ' + FCL_RULE.allowed,
      cols: [{ label: 'S/No.', width: 6 }, { label: 'Truck No.', width: 12 }, { label: 'Leg', width: 8 }, { label: 'Client', width: 18, align: 'left' }, { label: 'Destination', width: 18, align: 'left' }, { label: 'Driver (GPS)', width: 20, align: 'left' }, { label: 'Current stage', width: 30, align: 'left' }, { label: 'Days in stage', width: 9 }, { label: 'Allowance', width: 9 }, { label: 'GPS position', width: 26, align: 'left' }, { label: 'Trip day', width: 8 }, { label: 'Planned day', width: 9 }, { label: 'Delay (d)', width: 9 }, { label: 'Projected finish', width: 10 }, { label: 'Status', width: 12 }, { label: 'Data checks', width: 40, align: 'left' }],
      rows: rows.map((t, i) => { const s = t.cur != null ? t.stages[t.cur] : null; return [i + 1, t.plate, t.leg, t.leg === 'Return' ? t.retClient || t.client : t.client, t.dest, t.driver || '—', s ? s.def.label : t.bubble.text, s ? s.days : null, s ? s.allow : null, t.gpsText || '—', t.day, t.planned, t.delay, t.finish, t.status || (t.colour === 'red' ? 'Late' : t.colour === 'amber' ? 'Watch' : t.colour === 'green' ? 'On plan' : '—'), t.checks.map((c) => c.text).join('; ')]; }),
      fill: (_r, ci, v) => (ci === 13 && typeof v === 'number' ? (v > FCL_RULE.allowed ? 'red' : v > FCL_RULE.target ? 'amber' : 'green') : null), note: 'Source: FCL tracking report, Trakzee GPS and fcl-ops export · stage allowances: FCL target split by the median of FCL\'s own trips · generated by FCL Fleet' };
    xlsx('Trip Tickets - ' + dayIsoDots(snapDay) + '.xlsx', [sh]); toast('Excel report downloaded', rows.length + ' tickets');
  };
  return (
    <>
      <Kpis items={[
        { label: 'Open tickets', value: tickets.filter((t) => t.day != null && t.close == null).length, icon: 'route', tone: 'blue', sub: tickets.filter((t) => t.leg === 'Going').length + ' going · ' + tickets.filter((t) => t.leg === 'Return').length + ' return' },
        { label: 'On plan', value: cnt.ontime, icon: 'checkCircle', tone: 'green', sub: 'finish by day ' + FCL_RULE.target },
        { label: 'Watch', value: tickets.filter((t) => t.colour === 'amber').length, icon: 'clock', tone: 'amber', sub: 'finish day ' + (FCL_RULE.target + 1) + '–' + FCL_RULE.allowed },
        { label: 'Late', value: tickets.filter((t) => t.colour === 'red').length, icon: 'alert', tone: 'red', sub: 'finish after day ' + FCL_RULE.allowed },
        { label: 'GPS ahead of report', value: tickets.filter((t) => t.gpsAhead).length, icon: 'navigation', tone: 'purple', sub: 'report not updated since ' + date(F.meta.trackerLast) },
      ]} />
      <div className="tk-bar">
        <Chips active={f} onPick={(x) => setUi({ tkF: x })} items={[{ id: 'all', label: 'All', count: cnt.all }, { id: 'late', label: 'Late', count: cnt.late }, { id: 'watch', label: 'Watch', count: cnt.watch }, { id: 'ontime', label: 'On time', count: cnt.ontime }, { id: 'stopped', label: 'Stopped', count: cnt.stopped }, ...(cnt.nodates ? [{ id: 'nodates', label: 'No dates yet', count: cnt.nodates }] : [])]} />
        <span className="tk-div" />
        <Chips active={leg} onPick={(x) => setUi({ tkLeg: x })} items={[{ id: 'both', label: 'Both legs' }, { id: 'going', label: 'Going' }, { id: 'return', label: 'Return' }]} />
        <span style={{ flex: 1 }} />
        <div className="input-icon"><Icon name="search" size={16} /><input className="input sm" placeholder="Truck, client, driver, place…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <button className="btn sm primary" onClick={exp} disabled={!rows.length}><Icon name="download" size={15} />Export Excel</button>
      </div>
      <section className="card flush tk-list">
        <div className="tk-head"><span>Truck</span><span>Dar → mine → backload → Dar</span><span style={{ textAlign: 'right' }}>Round trip</span></div>
        {rows.length ? rows.map((t) => (
          <div key={t.id} className={'tk-row' + (STOP.test(t.status) ? ' stopped' : '')} role="button" tabIndex={0} onClick={() => openTicket(t, F, snapDay)} onKeyDown={(e) => { if (e.key === 'Enter') openTicket(t, F, snapDay); }}>
            <div className="tk-left">
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}><span className="tk-plate mono">{t.plate}</span><StatusPill t={t} tstatus={tripOf(t)?.tstatus || null} /></div>
              <div className="cell-sub">{[t.leg === 'Return' ? t.retClient || t.client : t.client, 'Dar – ' + t.dest, t.leg].filter(Boolean).join(' · ')}</div>
              <div className="cell-sub">{t.driver || 'Driver not logged on GPS'}</div>
            </div>
            <Slider t={t} />
            <RoundTrip t={t} />
          </div>
        )) : <Empty icon="search" title="No tickets match" text="Try another filter or clear the search." sm />}
        <div className="tk-legend">
          <span><i style={{ background: 'var(--green)' }} />On plan: finish by day {FCL_RULE.target}</span>
          <span><i style={{ background: 'var(--amber)' }} />Watch: day {FCL_RULE.target + 1}–{FCL_RULE.allowed}</span>
          <span><i style={{ background: 'var(--red)' }} />Late: after day {FCL_RULE.allowed}</span>
          <span><i className="gps" />GPS position when the tracking report is behind</span>
          <span>Stage colour: green within its allowance, amber up to twice, red beyond</span>
        </div>
      </section>
      <div style={{ marginTop: 14 }}><SrcNote>Trip day counts from departure from Dar, as in FCL's tracking rule ({FCL_RULE.text.replace('FCL tracking rule: ', '')}). Delay = trip day − planned day, where the planned day adds up the stage allowances the truck has used. Projected finish = {FCL_RULE.target} + delay.</SrcNote></div>
    </>
  );
}

const dayIsoDots = (n: number) => { const s = new Date(n * 864e5).toISOString().slice(0, 10); return s.slice(8, 10) + '.' + s.slice(5, 7) + '.' + s.slice(0, 4); };
const dayIsoYear = (n: number) => new Date(n * 864e5).toISOString().slice(0, 4);

function StatusPill({ t, tstatus }: { t: Ticket; tstatus: string | null }) {
  if (t.close != null) return <span className="tk-pill green">BACK IN DAR</span>;
  if (t.status) return <span className={'tk-pill ' + (STOP.test(t.status) ? 'red' : 'gray')}>{t.status.toUpperCase()}</span>;
  if (tstatus) return <span className="tk-pill gray">{tstatus.toUpperCase()}</span>;
  return null;
}

function RoundTrip({ t }: { t: Ticket }) {
  if (t.day == null) return <div className="tk-right"><div className="tk-day muted">{t.workshopSince != null ? 'No trip open' : 'No start date'}</div><div className="cell-sub">{t.workshopSince != null ? 'in workshop' : 'tracking report has no departure date'}</div></div>;
  return (
    <div className="tk-right">
      <div className="tk-day" style={{ color: toneVar(t.colour) }}>Day {t.day} <span className="tk-of">of {FCL_RULE.target} ({FCL_RULE.allowed} allowed)</span></div>
      <div className="cell-sub">{t.close != null ? 'Closed' : t.delay != null ? <>Delay <b style={{ color: toneVar(t.colour) }}>{signed(t.delay)}</b> · finish ~day {t.finish}</> : 'No plan'}</div>
    </div>
  );
}

/** The line: dots for places, green progress to the truck, the truck with its bubble. */
export function Slider({ t, big }: { t: Ticket; big?: boolean }) {
  const n = DOTS.length; const L = (p: number) => 3 + (p / (n - 1)) * 94;
  const pos = t.pos;
  const tone = t.bubble.tone;
  const truckTone = tone === 'gray' && t.day != null ? (t.gpsAhead ? 'blue' : 'green') : tone;
  return (
    <div className={'tk-slider' + (big ? ' big' : '')}>
      <div className="tk-track" />
      {pos != null ? <div className="tk-done" style={{ left: L(0) + '%', width: L(pos) - L(0) + '%' }} /> : null}
      {DOTS.map((d, k) => {
        const st = pos == null ? 'ahead' : k < pos - 1e-6 ? 'done' : Math.abs(k - pos) < 1e-6 ? 'here' : 'ahead';
        return (
          <div key={k} className="tk-stop" style={{ left: L(k) + '%' }}>
            <i className={'tk-dot ' + st} />
            <span className={'tk-lbl' + (k % 2 ? ' low' : '')}>{d.name}</span>
          </div>
        );
      })}
      {t.gpsAhead && t.repPos != null ? <div className="tk-rep" style={{ left: L(t.repPos) + '%' }} title={'Tracking report: ' + (t.cur != null ? t.stages[t.cur].def.label : '')} /> : null}
      {pos != null || t.day == null ? (
        <div className="tk-truck" style={{ left: L(pos ?? 0) + '%' }}>
          <span className={'tk-bubble ' + tone} style={{ [L(pos ?? 0) > 70 ? 'right' : 'left']: '-10px' } as React.CSSProperties}>{t.bubble.text}</span>
          {pos != null ? <span className={'tk-icon ' + truckTone}><Icon name="truck" size={big ? 16 : 14} /></span> : null}
        </div>
      ) : null}
    </div>
  );
}

/* ---------------- ticket drawer ---------------- */
function openTicket(t: Ticket, F: FclRaw, snapDay: number) {
  openDrawer({ wide: true, kicker: 'Trip ticket' + (t.tripNo ? ' · trip ' + t.tripNo : ''), title: t.plate,
    sub: [t.leg === 'Return' ? (t.retClient || t.client) + ' · ' + (t.retCargo || 'backload') : t.client + ' · ' + t.cargo, 'Dar – ' + t.dest, t.driver ? 'driver ' + t.driver : 'driver not logged on GPS', t.open != null ? 'departed ' + fmtDay(t.open) : 'no departure date'].join(' · '),
    body: <TicketBody t={t} F={F} snapDay={snapDay} /> });
}

/** A ticket opened from GPS: when and how, and the customer and load staff add. */
function GpsTripNote({ t }: { t: Ticket }) {
  const trip = useStore((s) => s.db.trips.find((x) => x.id === t.tripId));
  if (!trip) return null;
  const opened = String(trip.created || '');
  const edit = () => openForm({
    title: 'Customer and load · ' + t.plate, icon: 'route', sub: 'This trip opened by itself when the truck left the yard. The stages fill in from GPS.',
    fields: [
      { name: 'customer', label: 'Customer', type: 'select', required: true, placeholder: 'Select customer', options: [...new Set([trip.customer, ...useStore.getState().db.customers.map((c) => c.name)].filter(Boolean))], value: trip.customer || undefined },
      { name: 'cargo', label: 'Load', required: true, placeholder: 'e.g. Sulphur 34 t, copper cathode', value: trip.cargo || '' },
      { name: 'weight', label: 'Weight (tonnes)', type: 'number', min: 0, value: trip.weight ?? undefined },
    ],
    submit: 'Save',
    // only these three columns are written: the GPS poller keeps changing the trip's stages on the server
    onSubmit: (f) => {
      const patch = { customer: f.customer as string, cargo: f.cargo as string, weight: (f.weight as number) || null };
      const s = useStore.getState();
      replaceWorkspace({ ...s.db, trips: s.db.trips.map((x) => (x.id === trip.id ? { ...x, ...patch } : x)) }, s.F);
      update((d) => log(d, 'Added customer and load', trip.id + ' · ' + patch.customer), 'Trip updated', t.plate + ' · ' + patch.customer);
      if (supabase) void supabase.from('trips').update(patch).eq('id', trip.id).then(({ error }) => { if (error) toast('Not saved', error.message, 'error'); });
    },
  });
  return (
    <div className="tk-checkstrip" style={{ alignItems: 'center' }}>
      <Icon name="navigation" size={15} />
      <div style={{ flex: 1 }}>Opened from GPS when the truck left the yard{opened ? ' (' + date(opened, true) + ')' : ''}. Stages are dated as the truck reaches them.{trip.customer ? ' Customer: ' + trip.customer + (trip.cargo ? ' · ' + trip.cargo : '') : ''}</div>
      <button className="btn sm primary" onClick={edit}>{trip.customer ? 'Edit customer & load' : 'Add customer & load'}</button>
    </div>
  );
}

function TicketBody({ t, F, snapDay }: { t: Ticket; F: FclRaw; snapDay: number }) {
  const db = useStore((s) => s.db);
  const from = t.open ?? (t.stages[0].start ?? null);
  const to = t.close ?? snapDay;
  const fines = from != null ? finesIn(F, t.aid, from, to) : [];
  const gps = gpsKmIn(F, t.aid, from, to);
  const visits = visitsIn(F, t.aid, from, to);
  const bds = db.breakdowns.filter((b) => b.plate === t.plate && from != null && (dayNum(b.reported) ?? 0) >= from);
  const past = finTrips(F).filter((x) => x.truck === String(t.aid) && x.end).sort((a, b) => ((a.end || '') < (b.end || '') ? 1 : -1)).slice(0, 3);
  const veh = db.vehicles.find((v) => v.plate === t.plate);
  const groups: [string, number[]][] = [['Going', []], ['Backload', []], ['Return', []]];
  t.stages.forEach((s, i) => groups.find((g) => g[0] === s.def.leg)![1].push(i));
  return (
    <>
      <div className="tk-tiles">
        <Tile k="Trip day" v={t.day != null ? String(t.day) : '—'} sub={'target ' + FCL_RULE.target + ' · allowed ' + FCL_RULE.allowed} tone={t.colour} />
        <Tile k="Delay" v={t.delay != null ? signed(t.delay) + ' d' : '—'} sub={t.planned != null ? 'planned day ' + Math.round(t.planned * 10) / 10 : t.day == null ? 'no departure date' : '—'} tone={t.colour} />
        <Tile k="Projected finish" v={t.finish != null ? 'Day ' + t.finish : '—'} sub={t.finish != null && t.open != null ? '~' + fmtDay(t.open + t.finish) : '—'} tone={t.colour} />
        <Tile k="GPS now" v={veh?.speed != null ? (veh.speed > 5 ? num(veh.speed) + ' km/h' : 'Stopped') : 'No GPS'} sub={(t.gpsText || '—') + (veh?.lastPing ? ' · ' + date(veh.lastPing, true) : '')} tone="gray" />
      </div>
      <div className="card" style={{ padding: '18px 16px 8px', marginBottom: 16 }}><Slider t={t} big /></div>
      {t.src === 'gps' ? <GpsTripNote t={t} /> : null}
      {t.checks.length ? <div className="tk-checkstrip"><Icon name="clipboard" size={15} /><div>{t.checks.map((c, i) => <div key={i}>{c.text}</div>)}</div></div> : null}
      <div className="drawer-section">
        <h4>Stages</h4>
        <div className="tbl-wrap"><table className="tbl compact tk-stages">
          <thead><tr><th>Stage</th><th>Started</th><th>Ended</th><th className="r">Days</th><th className="r">Allowance</th><th className="r">Over</th></tr></thead>
          <tbody>
            {groups.map(([g, idx]) => (
              <Group key={g} name={g}>
                {idx.map((i) => { const s = t.stages[i]; const tone = s.days == null ? '' : s.days <= s.allow ? 'green' : s.days <= 2 * s.allow ? 'amber' : 'red';
                  return (
                    <tr key={i} className={s.state === 'now' ? 'now' : ''}>
                      <td><i className={'tk-sdot ' + (s.start == null ? 'none' : tone)} />{s.def.label}{s.state === 'now' ? <span className="tk-tag">now</span> : null}{s.state === 'missing' ? <span className="tk-tag gray">no date</span> : null}{isPreClock(s.def.key) ? <span className="tk-tag gray">before the trip clock</span> : null}{s.folded?.length ? <div className="cell-sub">includes: {s.folded.join(', ')}</div> : null}</td>
                      <td className="mono">{fmtDay(s.start)}</td>
                      <td className="mono">{s.start == null ? '—' : s.end != null ? fmtDay(s.end) : '→ ' + fmtDay(snapDay)}</td>
                      <td className="r">{s.days ?? '—'}</td>
                      <td className="r">{s.allow}</td>
                      <td className="r">{s.over > 0 ? <span className="tx-red strong">+{Math.round(s.over * 10) / 10}</span> : '—'}</td>
                    </tr>
                  ); })}
              </Group>
            ))}
          </tbody>
        </table></div>
        <div className="cell-sub" style={{ marginTop: 8 }}>Dates from FCL's tracking report, updated {t.trackerAt ? date(t.trackerAt, true) : '—'}. Each stage runs from its date to the next dated stage.</div>
      </div>
      {t.remarks ? <div className="drawer-section"><h4>Ops remarks (tracking report)</h4><div className="small" style={{ whiteSpace: 'pre-wrap' }}>{t.remarks}</div></div> : null}
      <div className="grid g-2" style={{ gap: 14 }}>
        <Card title="Costs on this trip" sub="Fines & penalties tracker · Finance register">
          {fines.length ? <div className="list">{fines.map((x: any, i: number) => <div key={i} className="list-row"><div className="grow"><div className="cell-main">{x.type}{x.loc ? ' · ' + x.loc : ''}</div><div className="cell-sub">{date(x.date)}{x.downDays ? ' · ' + x.downDays + ' d lost' : ''}{x.resolved ? ' · settled ' + date(x.resolved) : ' · open'}</div></div><span className="strong mono">{natAmt(x.cur, x.native ?? x.amount)}</span></div>)}</div> : <div className="small muted">No fines or penalties recorded for this truck on this trip.</div>}
          <div className="tk-note">Finance has not recorded this trip yet: its register was last imported on {date(F.meta.financeLastImport)} and holds closed round trips. Trip costs appear here once Finance books them.</div>
          {past.length ? <><div className="tk-sub">Previous round trips of {t.plate} (Finance)</div><table className="tbl compact"><thead><tr><th>Trip</th><th className="r">Days</th><th className="r">Border</th><th className="r">Total cost</th><th className="r">Profit</th></tr></thead><tbody>{past.map((p) => <tr key={p.id}><td className="mono">{date(p.start)} → {date(p.end)}</td><td className="r">{p.days ?? '—'}</td><td className="r">{money(p.split.border)}</td><td className="r">{money(p.cost)}</td><td className={'r strong ' + (p.profit < 0 ? 'tx-red' : '')}>{money(p.profit)}</td></tr>)}</tbody></table><div className="cell-sub" style={{ marginTop: 6 }}>Finance amounts: currency not stated by Finance, magnitudes indicate USD (to be confirmed).</div></> : null}
        </Card>
        <Card title="On the road" sub="GPS (Trakzee) since departure">
          <div className="kv">
            <div><div className="k">Distance since departure</div><div className="v">{gps.covered ? num(gps.km) + ' km' : 'No GPS unit'}</div></div>
            <div><div className="k">Days with movement</div><div className="v">{gps.covered ? gps.days : '—'}</div></div>
          </div>
          <div className="tk-sub">Border and yard time on this trip</div>
          {visits.length ? <div className="list">{visits.map((v: any, i: number) => <div key={i} className="list-row"><span className="grow">{v.zone}</span><span className="small muted mono">{date(new Date(v.entry).toISOString(), true)}{v.exit ? '' : ' · still inside'}</span><span className={'strong ' + (v.hours > 72 ? 'tx-red' : v.hours > 24 ? 'tx-amber' : '')}>{v.hours} h</span></div>)}</div> : <div className="small muted">No geofence visits recorded.</div>}
          <div className="tk-sub">Breakdowns on this trip</div>
          {bds.length ? <div className="list">{bds.map((b) => <div key={b.id} className="list-row"><div className="grow"><div className="cell-main">{b.reason}</div><div className="cell-sub">{b.location} · {date(b.reported, true)}</div></div><Badge tone={/Back on road/i.test(b.status) ? 'green' : 'red'}>{b.status}</Badge></div>)}</div> : <div className="small muted">None reported.</div>}
          <div className="row" style={{ gap: 8, marginTop: 12 }}><Btn icon="map" cls="sm" onClick={() => { setUi({ mapFocus: t.plate }); go('tracking'); }}>Show on map</Btn></div>
        </Card>
      </div>
    </>
  );
}

const Group = ({ name, children }: { name: string; children: ReactNode }) => (<><tr className="tk-group"><td colSpan={6}>{name.toUpperCase()}</td></tr>{children}</>);
const Tile = ({ k, v, sub, tone }: { k: string; v: string; sub: string; tone: string }) => (
  <div className="tk-tile"><div className="k">{k}</div><div className="v" style={{ color: tone === 'gray' ? undefined : toneVar(tone) }}>{v}</div><div className="cell-sub">{sub}</div></div>
);

/* ---------------- data checks & stage targets ---------------- */
const CHECK_LABEL: Record<string, string> = { gps: 'GPS ahead of the tracking report', 'way-over': 'Way over the stage allowance', stopped: 'Stopped on the road', backwards: 'Dates out of order', missing: 'Dates missing', 'no-dates': 'No trip dates' };
function openChecks(list: { t: Ticket; c: { kind: string; text: string } }[]) {
  const kinds = Object.keys(CHECK_LABEL).filter((k) => list.some((x) => x.c.kind === k));
  openModal({ title: list.length + ' data checks', size: 'lg', sub: 'Things for the transport team to confirm or update in the tracking report.',
    body: <div>{kinds.map((k) => <div key={k} style={{ marginBottom: 14 }}><div className="tk-sub">{CHECK_LABEL[k]} · {list.filter((x) => x.c.kind === k).length}</div><div className="list">{list.filter((x) => x.c.kind === k).map((x, i) => <div key={i} className="list-row"><span className="mono strong" style={{ minWidth: 96 }}>{x.t.plate}</span><span className="grow small">{x.c.text}</span></div>)}</div></div>)}</div> });
}

function openTargets(F: FclRaw) {
  openModal({ title: 'Stage targets', size: 'lg', sub: 'Days allowed per stage. Defaults split FCL\'s ' + FCL_RULE.target + '-day target in proportion to the median time FCL\'s own trips spend in each stage.', body: <TargetsBody F={F} />, foot: false });
}
function TargetsBody({ F }: { F: FclRaw }) {
  const base = useMemo(() => defaultTargets(F), [F]);
  const med = useMemo(() => Object.fromEntries(fclMedians(F).map((m) => [m.key, m])), [F]);
  const [over, setOver] = useState<Targets>(loadOverrides);
  const val = (k: string) => over[k] ?? base[k];
  const put = (k: string, v: number) => { const next = { ...over }; if (!v || v === base[k]) delete next[k]; else next[k] = Math.max(0.5, Math.min(60, v)); setOver(next); saveOverrides(next); setUi({ stageRev: Date.now() }); };
  const legs: ('Going' | 'Backload' | 'Return')[] = ['Going', 'Backload', 'Return'];
  const total = STAGE_DEFS.filter((s) => !isPreClock(s.key)).reduce((a, s) => a + val(s.key), 0);
  return (
    <div>
      {legs.map((leg) => (
        <div key={leg} style={{ marginBottom: 14 }}>
          <div className="tk-sub">{leg.toUpperCase()} · {STAGE_DEFS.filter((s) => s.leg === leg && !isPreClock(s.key)).reduce((a, s) => a + val(s.key), 0)} d</div>
          <div className="tk-tgrid">{STAGE_DEFS.filter((s) => s.leg === leg).map((s) => (
            <label key={s.key} className="tk-trow"><span className="grow">{s.label}{isPreClock(s.key) ? <span className="tk-tag gray">before the clock</span> : null}<span className="cell-sub">FCL median {med[s.key].median ?? '—'} d · {med[s.key].n} trips{med[s.key].n < 8 ? ' · few trips' : ''}{over[s.key] != null ? ' · default ' + base[s.key] : ''}</span></span>
              <input type="number" step="0.5" min="0.5" className="input sm" style={{ width: 80 }} defaultValue={val(s.key)} onBlur={(e) => put(s.key, +e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') put(s.key, +(e.target as HTMLInputElement).value); }} /></label>
          ))}</div>
        </div>
      ))}
      <div className="row-between" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
        <span className="strong">Round trip: {total} d planned · FCL target {FCL_RULE.target} · allowed {FCL_RULE.allowed}</span>
        <button className="btn sm" onClick={() => { setOver({}); saveOverrides({}); setUi({ stageRev: Date.now() }); toast('Stage targets reset', 'Back to the FCL defaults'); }}>Reset to defaults</button>
      </div>
      <div className="cell-sub" style={{ marginTop: 8 }}>Changes are saved on this computer and apply to every ticket straight away. To be agreed with FCL operations.</div>
    </div>
  );
}

/* ================================================================ CLOSED TRIPS · COSTS */
const YEARS = ['2026', '2025', '2024', 'all'];
const yearOf = (x: FinTrip) => (x.end || x.start || '').slice(0, 4);

function Closed({ fin, F }: { fin: FinTrip[]; F: FclRaw }) {
  const yr = useStore((s) => s.ui.tkYear) || '2026';
  const rows = fin.filter((x) => x.end && (yr === 'all' || yearOf(x) === yr));
  const bk = rows.filter((x) => x.cost > 0), unb = rows.length - bk.length;
  const sumK = (k: string) => bk.reduce((a, x) => a + (x.split[k] || 0), 0);
  const rev = bk.reduce((a, x) => a + x.rev, 0), cost = bk.reduce((a, x) => a + x.cost, 0), profit = bk.reduce((a, x) => a + x.profit, 0);
  const exp = () => {
    xlsx('Trip Costs - ' + (yr === 'all' ? 'all years' : yr) + '.xlsx', [{ name: 'Trip costs', title: 'TRIP COSTS VS REVENUE - ' + (yr === 'all' ? 'ALL YEARS' : yr), sub: 'Finance trip register (closed round trips) · currency not stated by Finance, magnitudes indicate USD',
      cols: [{ label: 'S/No.', width: 6 }, { label: 'Truck No.', width: 12 }, { label: 'Client', width: 18, align: 'left' }, { label: 'Destination', width: 14, align: 'left' }, { label: 'Start', width: 11 }, { label: 'End', width: 11 }, { label: 'Days', width: 7 }, { label: 'Revenue', width: 11 }, ...COST_KEYS.map(([, l]) => ({ label: l, width: 10 })), { label: 'Total cost', width: 11 }, { label: 'Profit', width: 11 }, { label: 'Margin %', width: 9 }],
      rows: bk.map((x, i) => [i + 1, x.plate, x.client, x.dest, x.start, x.end, x.days, Math.round(x.rev), ...COST_KEYS.map(([k]) => Math.round(x.split[k] || 0)), Math.round(x.cost), Math.round(x.profit), x.rev ? Math.round((x.profit / x.rev) * 100) : null]),
      fill: (_r, ci, v) => (ci === 17 && typeof v === 'number' && v < 0 ? 'red' : null),
      total: ['', 'TOTAL', '', '', '', '', '', Math.round(rev), ...COST_KEYS.map(([k]) => Math.round(sumK(k))), Math.round(cost), Math.round(profit), rev ? Math.round((profit / rev) * 100) : ''], note: 'Source: Finance Fleet_Operations register via fcl-ops export (last import ' + date(F.meta.financeLastImport) + ') · generated by FCL Fleet' }]);
    toast('Excel report downloaded', bk.length + ' trips with costs booked');
  };
  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}><Chips active={yr} onPick={(x) => setUi({ tkYear: x })} items={YEARS.map((y) => ({ id: y, label: y === 'all' ? 'All years' : y, count: fin.filter((x) => x.end && (y === 'all' || yearOf(x) === y)).length }))} /></div>
      <Kpis items={[
        { label: 'Closed round trips', value: num(rows.length), icon: 'route', tone: 'blue', sub: (rows.length ? 'avg ' + Math.round(rows.reduce((a, x) => a + (x.days || 0), 0) / Math.max(1, rows.filter((x) => x.days).length)) + ' days' : '') + (unb ? ' · ' + unb + ' without costs booked' : '') },
        { label: 'Revenue', value: money(rev, 'k'), icon: 'dollar', tone: 'green', sub: bk.length ? money(rev / bk.length, 'k') + ' per trip · ' + bk.length + ' costed trips' : '' },
        { label: 'Trip costs', value: money(cost, 'k'), icon: 'receipt', tone: 'amber', sub: rev ? Math.round((cost / rev) * 100) + '% of revenue' : '' },
        { label: 'Core profit', value: money(profit, 'k'), icon: 'trendUp', tone: profit < 0 ? 'red' : 'green', sub: rev ? Math.round((profit / rev) * 100) + '% margin' : '' },
        { label: 'Border charges', value: money(sumK('border'), 'k'), icon: 'flag', tone: 'purple', sub: bk.length ? money(sumK('border') / bk.length) + ' per trip' : '' },
      ]} />
      <Card title="Where the money goes" sub={'Cost split of ' + bk.length + ' closed trips with costs booked · Finance register'}>
        <CostBar split={Object.fromEntries(COST_KEYS.map(([k]) => [k, sumK(k)]))} />
      </Card>
      <div style={{ height: 14 }} />
      <TableCard id="tk-closed" rows={rows} pageSize={15} exportable={false} title="Trip costs vs revenue" sub="One row per closed round trip · click a trip for its ticket"
        actions={<button className="btn sm primary" onClick={exp} disabled={!rows.length}><Icon name="download" size={15} />Export Excel</button>}
        search={['plate', 'client', 'dest', 'cargo']} searchPlaceholder="Search truck, client, destination…" defaultSort="end" defaultDir="desc" onRow={(x) => openClosed(x, F)}
        columns={[
          { key: 'plate', label: 'Truck', render: (x) => <><div className="mono strong">{x.plate}</div><div className="cell-sub">{date(x.start)} → {date(x.end)}</div></> },
          { key: 'client', label: 'Client · destination', render: (x) => <><div className="cell-main">{x.client}</div><div className="cell-sub">{x.dest}{x.retClient ? ' · backload ' + x.retClient : ''}</div></> },
          { key: 'days', label: 'Days', align: 'right', render: (x) => <span className={(x.days || 0) > FCL_RULE.allowed ? 'tx-red strong' : ''}>{x.days ?? '—'}</span> },
          { key: 'rev', label: 'Revenue', align: 'right', render: (x) => money(x.rev) },
          { key: 'fuel', label: 'Fuel', align: 'right', sortVal: (x) => x.split.fuel, render: (x) => (x.cost > 0 ? money(x.split.fuel) : <span className="muted">—</span>) },
          { key: 'border', label: 'Border', align: 'right', sortVal: (x) => x.split.border, render: (x) => (x.cost > 0 ? money(x.split.border) : <span className="muted">—</span>) },
          { key: 'road', label: 'Road', align: 'right', sortVal: (x) => x.split.road, render: (x) => (x.cost > 0 ? money(x.split.road) : <span className="muted">—</span>) },
          { key: 'other', label: 'Driver · repairs · other', align: 'right', sortVal: (x) => x.cost - x.split.fuel - x.split.border - x.split.road, render: (x) => (x.cost > 0 ? money(x.cost - x.split.fuel - x.split.border - x.split.road) : <span className="muted">—</span>) },
          { key: 'cost', label: 'Total cost', align: 'right', render: (x) => (x.cost > 0 ? <><div className="strong">{money(x.cost)}</div>{x.linesMissing ? <div className="cell-sub" title="The cost lines of this trip did not come across from Finance's workbook; the total is revenue minus Finance's core profit">not itemised</div> : null}</> : <Badge tone="amber">Costs not booked</Badge>) },
          { key: 'profit', label: 'Profit', align: 'right', render: (x) => x.cost <= 0 ? <span className="muted">—</span> : <><div className={'strong ' + (x.profit < 0 ? 'tx-red' : 'tx-green')}>{money(x.profit)}</div><div className="cell-sub">{x.rev ? Math.round((x.profit / x.rev) * 100) + '%' : '—'}</div></> },
        ]} />
      <div style={{ marginTop: 14 }}><SrcNote>{F.meta.currencyNote}</SrcNote></div>
    </>
  );
}

const COST_COL: Record<string, string> = { fuel: '#2E90FA', driver: '#7A5AF8', border: '#F79009', road: '#12B76A', repairs: '#F04438', overweight: '#EE46BC', penalty: '#B42318', other: '#98A2B3', tyres: '#06AED4', unsplit: '#667085' };
function CostBar({ split }: { split: Record<string, number> }) {
  const tot = Object.values(split).reduce((a, b) => a + b, 0) || 1;
  return (
    <>
      <div className="tk-costbar">{COST_KEYS.filter(([k]) => split[k] > 0).map(([k, l]) => <span key={k} style={{ width: (split[k] / tot) * 100 + '%', background: COST_COL[k] }} data-tip={l + ': ' + money(split[k]) + ' (' + Math.round((split[k] / tot) * 100) + '%)'} />)}</div>
      <div className="tk-costleg">{COST_KEYS.filter(([k]) => split[k] > 0).map(([k, l]) => <span key={k}><i style={{ background: COST_COL[k] }} />{l} <b>{money(split[k], 'k')}</b> <span className="muted">{Math.round((split[k] / tot) * 100)}%</span></span>)}</div>
    </>
  );
}

function openClosed(x: FinTrip, F: FclRaw) {
  const a = dayNum(x.start), b = dayNum(x.end) ?? a ?? 0;
  const fines = finesIn(F, x.truck, a, b); const gps = gpsKmIn(F, x.truck, a, b); const visits = visitsIn(F, x.truck, a, b);
  openDrawer({ wide: true, kicker: 'Closed trip ticket', title: x.plate, sub: [x.client + ' · ' + x.cargo, 'Dar – ' + x.dest, x.retClient ? 'backload ' + x.retClient + (x.retCargo ? ' · ' + x.retCargo : '') : 'no backload recorded', date(x.start) + ' → ' + date(x.end)].join(' · '),
    body: (
      <>
        <div className="tk-tiles">
          <Tile k="Round trip" v={(x.days ?? '—') + ' days'} sub={'FCL target ' + FCL_RULE.target + ' · allowed ' + FCL_RULE.allowed} tone={(x.days || 0) > FCL_RULE.allowed ? 'red' : (x.days || 0) > FCL_RULE.target ? 'amber' : 'green'} />
          <Tile k="Revenue" v={money(x.rev)} sub="outbound + backload" tone="gray" />
          <Tile k="Total cost" v={x.cost > 0 ? money(x.cost) : '—'} sub={x.cost <= 0 ? 'not booked by Finance' : x.rev ? Math.round((x.cost / x.rev) * 100) + '% of revenue' : '—'} tone="gray" />
          <Tile k="Core profit" v={x.cost > 0 ? money(x.profit) : '—'} sub={x.cost > 0 && x.ppd != null ? money(x.ppd) + ' per day' : '—'} tone={x.cost <= 0 ? 'gray' : x.profit < 0 ? 'red' : 'green'} />
        </div>
        <Card title="Costs on this trip" sub="Finance register · currency to be confirmed">{x.cost <= 0 ? <div className="tk-note" style={{ marginTop: 0, marginBottom: 12 }}>Finance has recorded the revenue for this trip but no costs yet, so cost and profit are not shown.</div> : x.linesMissing ? <div className="tk-note" style={{ marginTop: 0, marginBottom: 12 }}>The cost lines of this trip did not come across from Finance's workbook. The total shown is revenue minus Finance's core profit; ask Finance to re-send the Trip_Entry row to see the split.</div> : null}<CostBar split={x.split} />
          <table className="tbl compact" style={{ marginTop: 12 }}><tbody>{COST_KEYS.map(([k, l]) => <tr key={k}><td>{l}</td><td className="r strong">{money(x.split[k])}</td></tr>)}{x.standing ? <tr><td>Standing charge (billed)</td><td className="r">{money(x.standing)}</td></tr> : null}<tr><td className="strong">Total</td><td className="r strong">{money(x.cost)}</td></tr></tbody></table>
        </Card>
        <div style={{ height: 14 }} />
        <div className="grid g-2" style={{ gap: 14 }}>
          <Card title="Fines & penalties" sub="Fines tracker, during this trip">
            {fines.length ? <div className="list">{fines.map((f: any, i: number) => <div key={i} className="list-row"><div className="grow"><div className="cell-main">{f.type}{f.loc ? ' · ' + f.loc : ''}</div><div className="cell-sub">{date(f.date)}{f.downDays ? ' · ' + f.downDays + ' d lost' : ''}</div></div><span className="strong mono">{natAmt(f.cur, f.native ?? f.amount)}</span></div>)}</div> : <div className="small muted">None recorded.</div>}
          </Card>
          <Card title="On the road" sub="GPS (Trakzee)">
            {gps.days ? <div className="kv"><div><div className="k">Distance</div><div className="v">{num(gps.km)} km</div></div><div><div className="k">Revenue per km</div><div className="v">{gps.km ? money(x.rev / gps.km, 2) : '—'}</div></div></div> : <div className="small muted">This trip is before the GPS history in the export (from {date(F.meta.gpsFrom)}).</div>}
            {visits.length ? <><div className="tk-sub">Border and yard time</div><div className="list">{visits.map((v: any, i: number) => <div key={i} className="list-row"><span className="grow">{v.zone}</span><span className="strong">{v.hours} h</span></div>)}</div></> : null}
          </Card>
        </div>
      </>
    ) });
}

/* ================================================================ BORDER CHARGES */
const BORDER_LOC = /tunduma|tudnuma|nakonde|kasumbalesa|sakania|kasumbaleza/i;

function Border({ fin, F }: { fin: FinTrip[]; F: FclRaw }) {
  const yr = useStore((s) => s.ui.tkYear) || '2026';
  const rows = fin.filter((x) => x.end && x.cost > 0 && (yr === 'all' || yearOf(x) === yr));
  const border = rows.reduce((a, x) => a + x.split.border, 0), cost = rows.reduce((a, x) => a + x.cost, 0);
  const months = useMemo(() => {
    const m: Record<string, { n: number; b: number }> = {};
    rows.forEach((x) => { const k = (x.end || '').slice(0, 7); const r = (m[k] = m[k] || { n: 0, b: 0 }); r.n++; r.b += x.split.border; });
    return Object.entries(m).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  }, [rows]);
  const dests = useMemo(() => {
    const m: Record<string, { n: number; b: number; d: number }> = {};
    rows.forEach((x) => { const r = (m[x.dest] = m[x.dest] || { n: 0, b: 0, d: 0 }); r.n++; r.b += x.split.border; r.d += x.days || 0; });
    return Object.entries(m).map(([dest, r]) => ({ id: dest, dest, ...r, avg: r.b / r.n, days: r.d / r.n })).sort((a, b) => b.n - a.n);
  }, [rows]);
  const fines = (F.fines || []).filter((f: any) => BORDER_LOC.test(f.loc || '') && (yr === 'all' || (f.date || '').startsWith(yr))).map((f: any, i: number) => ({ ...f, id: 'bf' + i, plate: F.assets.find((a: any) => String(a.id) === String(f.truck))?.reg || f.reg || '—' }));
  const tzs = fines.reduce((a: number, f: any) => a + (f.tzs || 0), 0);
  const bs = F.borderStats || {};
  const mx = Math.max(1, ...months.map(([, r]) => r.b / r.n));
  const exp = () => {
    xlsx('Border Charges - ' + (yr === 'all' ? 'all years' : yr) + '.xlsx', [
      { name: 'By month', title: 'BORDER CHARGES BY MONTH - ' + (yr === 'all' ? 'ALL YEARS' : yr), sub: 'Finance register border costs per closed round trip · currency to be confirmed', cols: [{ label: 'Month', width: 10 }, { label: 'Trips', width: 8 }, { label: 'Border charges', width: 14 }, { label: 'Per trip', width: 11 }], rows: months.map(([k, r]) => [k, r.n, Math.round(r.b), Math.round(r.b / r.n)]), total: ['TOTAL', rows.length, Math.round(border), rows.length ? Math.round(border / rows.length) : ''], note: 'Source: Finance register via fcl-ops export' },
      { name: 'By destination', title: 'BORDER CHARGES BY DESTINATION', cols: [{ label: 'Destination', width: 18, align: 'left' }, { label: 'Trips', width: 8 }, { label: 'Border charges', width: 14 }, { label: 'Per trip', width: 11 }, { label: 'Avg days', width: 9 }], rows: dests.map((d) => [d.dest, d.n, Math.round(d.b), Math.round(d.avg), Math.round(d.days)]) },
      { name: 'Fines at borders', title: 'FINES & PENALTIES AT THE BORDERS', cols: [{ label: 'Date', width: 11 }, { label: 'Truck No.', width: 12 }, { label: 'Type', width: 24, align: 'left' }, { label: 'Location', width: 14, align: 'left' }, { label: 'Currency', width: 8 }, { label: 'Amount', width: 12 }, { label: 'TZS', width: 12 }, { label: 'Days lost', width: 8 }], rows: fines.map((f: any) => [f.date, f.plate, f.type, f.loc, f.cur, f.native ?? f.amount, f.tzs, f.downDays]), note: 'Source: FCL fines & penalties tracker' },
    ]);
    toast('Excel report downloaded', 'Border charges');
  };
  return (
    <>
      <div className="row" style={{ marginBottom: 12, gap: 10 }}><Chips active={yr} onPick={(x) => setUi({ tkYear: x })} items={YEARS.map((y) => ({ id: y, label: y === 'all' ? 'All years' : y }))} /><span style={{ flex: 1 }} /><button className="btn sm primary" onClick={exp}><Icon name="download" size={15} />Export Excel</button></div>
      <Kpis items={[
        { label: 'Border charges', value: money(border, 'k'), icon: 'flag', tone: 'purple', sub: rows.length + ' closed trips with costs booked · Finance' },
        { label: 'Per round trip', value: rows.length ? money(border / rows.length) : '—', icon: 'route', tone: 'blue', sub: cost ? Math.round((border / cost) * 100) + '% of trip costs' : '' },
        { label: 'Fines at the borders', value: num(fines.length), icon: 'alert', tone: 'red', sub: 'TZS ' + num(tzs) + ' (fines tracker)' },
        { label: 'Time at Tunduma', value: bs.Tunduma?.avg != null ? Math.round(bs.Tunduma.avg) + ' h' : '—', icon: 'clock', tone: 'amber', sub: 'GPS average, last 30 days' },
        { label: 'Time at Kasumbalesa', value: bs['Kasumbalesa/Sakania']?.avg != null ? Math.round(bs['Kasumbalesa/Sakania'].avg!) + ' h' : '—', icon: 'clock', tone: 'amber', sub: 'GPS average, last 30 days' },
      ]} />
      <div className="grid g-2" style={{ gap: 14 }}>
        <Card title="Border charges per trip, by month" sub="Finance register · month the round trip closed">
          {months.length ? <div className="tk-bars">{months.map(([k, r]) => <div key={k} className="tk-barrow"><span className="mono small">{k}</span><span className="tk-bartrack"><span style={{ width: (r.b / r.n / mx) * 100 + '%' }} /></span><span className="strong small">{money(r.b / r.n)}</span><span className="cell-sub">{r.n} trips</span></div>)}</div> : <Empty icon="chart" title="No closed trips" sm />}
        </Card>
        <TableCard id="tk-bdest" rows={dests} pageSize={10} exportable={false} title="By destination" sub="Average border charges and days per round trip" defaultSort="n" defaultDir="desc"
          columns={[{ key: 'dest', label: 'Destination' }, { key: 'n', label: 'Trips', align: 'right' }, { key: 'avg', label: 'Border per trip', align: 'right', render: (d) => money(d.avg) }, { key: 'days', label: 'Avg days', align: 'right', render: (d) => Math.round(d.days) }]} />
      </div>
      <div style={{ height: 14 }} />
      <TableCard id="tk-bfines" rows={fines} pageSize={12} exportable={false} title="Fines & penalties at the borders" sub="Tunduma, Nakonde, Kasumbalesa / Sakania · fines tracker" search={['plate', 'type', 'loc']} defaultSort="date" defaultDir="desc"
        empty={{ icon: 'flag', title: 'No border fines in this period' }}
        columns={[
          { key: 'date', label: 'Date', render: (f: any) => date(f.date) },
          { key: 'plate', label: 'Truck', render: (f: any) => <span className="mono strong">{f.plate}</span> },
          { key: 'type', label: 'Type' },
          { key: 'loc', label: 'Location' },
          { key: 'native', label: 'Amount', align: 'right', render: (f: any) => <span className="mono">{natAmt(f.cur, f.native ?? f.amount)}</span> },
          { key: 'downDays', label: 'Days lost', align: 'right', render: (f: any) => f.downDays ?? '—' },
          { key: 'resolved', label: 'Status', render: (f: any) => (f.resolved ? <Badge tone="green">Settled</Badge> : <Badge tone="amber">Open</Badge>) },
        ]} />
      <div style={{ marginTop: 14 }}><SrcNote>Border charges are Finance's "border" cost line per closed round trip ({F.meta.currencyNote.replace(/\.$/, '')}). Fines are from FCL's fines & penalties tracker in their own currency. Border times are GPS geofence averages.</SrcNote></div>
    </>
  );
}
