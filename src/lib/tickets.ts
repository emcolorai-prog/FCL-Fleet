/* Trip tickets: one ticket per round trip, Dar → mine → backload → Dar, built only from FCL's data.
   - Stage dates come from FCL's tracking report (tracker.dates and the border checkpoint in/out dates).
   - Stage allowances default to the median of FCL's own trips (proposed; FCL can change them).
   - GPS (Trakzee) shows where each truck really is, also after the tracking report stopped updating.
   - Costs: Finance trip register (closed trips), fines & penalties tracker, breakdowns.
   No React here, so the logic can be tested and reused. */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { FCLMAP, FCL_RULE } from '../data/buildFcl';
import type { FclRaw, Vehicle, Breakdown, Trip } from '../data/types';
import { GPS_SOURCE, type GpsTrip } from './gpsTrips';

export type Leg = 'Going' | 'Backload' | 'Return';
export interface StageDef { key: string; label: string; short: string; leg: Leg; dot?: string; drive?: boolean }

/** The round trip, in order. Stages with a dot are places; drive stages sit between two dots. */
export const STAGE_DEFS: StageDef[] = [
  { key: 'DAR_LOAD', label: 'Dar: waiting to load', short: 'Waiting to load', leg: 'Going', dot: 'Dar' },
  { key: 'DAR_DOCS', label: 'Dar: loaded, waiting for documents', short: 'Loaded, documents', leg: 'Going', dot: 'Dar' },
  { key: 'DRV_TUN', label: 'Drive Dar → Tunduma', short: 'Drive to Tunduma', leg: 'Going', drive: true },
  { key: 'TUN_G', label: 'Tunduma border', short: 'Tunduma border', leg: 'Going', dot: 'Tunduma' },
  { key: 'NAK_G', label: 'Nakonde border', short: 'Nakonde border', leg: 'Going', dot: 'Nakonde' },
  { key: 'DRV_KAS', label: 'Drive Nakonde → Kasumbalesa', short: 'Drive to Kasumbalesa', leg: 'Going', drive: true },
  { key: 'KLZ_G', label: 'Kasumbalesa 114 (Zambia side)', short: "K'lesa 114", leg: 'Going', dot: "K'lesa 114" },
  { key: 'KLD_G', label: 'Kasumbalesa 200 (DRC side)', short: "K'lesa 200", leg: 'Going', dot: "K'lesa 200" },
  { key: 'WHY_G', label: 'Whisky', short: 'Whisky', leg: 'Going', dot: 'Whisky' },
  { key: 'DRV_MINE', label: 'Drive → offloading point', short: 'Drive to offloading', leg: 'Going', drive: true },
  { key: 'MINE_OFF', label: 'Offloading point: waiting to offload', short: 'Waiting to offload', leg: 'Going', dot: 'Mine' },
  { key: 'MINE_POD', label: 'Offloaded, waiting for POD', short: 'Offloaded, POD', leg: 'Going', dot: 'Mine' },
  { key: 'DRV_BL', label: 'Drive to backload mine', short: 'Drive to backload', leg: 'Backload', drive: true },
  { key: 'BL_LOAD', label: 'Backload mine: waiting to load', short: 'Waiting backload', leg: 'Backload', dot: 'Backload' },
  { key: 'BL_DOCS', label: 'Backload loaded, e-seal & documents', short: 'E-seal, documents', leg: 'Backload', dot: 'Backload' },
  { key: 'ESCORT', label: 'Escort → Lubumbashi', short: 'Escort to Lubumbashi', leg: 'Return', drive: true },
  { key: 'LUB_R', label: 'Lubumbashi', short: 'Lubumbashi', leg: 'Return', dot: 'Lubumbashi' },
  { key: 'WHY_R', label: 'Whisky', short: 'Whisky', leg: 'Return', dot: 'Whisky' },
  { key: 'KLD_R', label: 'Kasumbalesa 200 (DRC side)', short: "K'lesa 200", leg: 'Return', dot: "K'lesa 200" },
  { key: 'KLZ_R', label: 'Kasumbalesa 114 (Zambia side)', short: "K'lesa 114", leg: 'Return', dot: "K'lesa 114" },
  { key: 'DRV_NAK', label: 'Drive Kasumbalesa → Nakonde', short: 'Drive to Nakonde', leg: 'Return', drive: true },
  { key: 'NAK_R', label: 'Nakonde border', short: 'Nakonde border', leg: 'Return', dot: 'Nakonde' },
  { key: 'TUN_R', label: 'Tunduma border', short: 'Tunduma border', leg: 'Return', dot: 'Tunduma' },
  { key: 'DRV_DAR', label: 'Drive Tunduma → Dar', short: 'Drive to Dar', leg: 'Return', drive: true },
  { key: 'DAR_END', label: 'Dar: offloading', short: 'Offloading in Dar', leg: 'Return', dot: 'Dar' },
];
/** Stages before the trip clock starts (FCL counts trip days from departure). */
const PRE_CLOCK = new Set(['DAR_LOAD', 'DAR_DOCS']);

/** Dots on the line, with the first stage index of each. */
export const DOTS: { name: string; at: number }[] = (() => {
  const out: { name: string; at: number }[] = [];
  STAGE_DEFS.forEach((s, i) => { if (s.dot && (!out.length || out[out.length - 1].name !== s.dot || STAGE_DEFS[i - 1]?.drive)) out.push({ name: s.dot, at: i }); });
  return out;
})();
/** Line position (in dots) of a stage: a place sits on its dot, a drive stage halfway to the next dot. */
const dotOf = (si: number) => { let d = 0; DOTS.forEach((x, k) => { if (x.at <= si) d = k; }); return d; };
export const stagePos = (si: number) => dotOf(si) + (STAGE_DEFS[si].drive ? 0.5 : 0);

/* ---------- dates (all days in East Africa Time) ---------- */
const EAT = 3 * 36e5, DAY = 864e5;
export const dayNum = (s: string | null | undefined): number | null => {
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return Math.floor(Date.parse(s + 'T00:00:00Z') / DAY);
  const t = Date.parse(s); return isNaN(t) ? null : Math.floor((t + EAT) / DAY);
};
export const dayIso = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);

/* ---------- the ticket ---------- */
export interface TicketStage {
  i: number; def: StageDef; start: number | null; end: number | null; days: number | null; allow: number;
  state: 'done' | 'now' | 'ahead' | 'missing' | 'pre'; over: number; folded?: string[];
}
export interface TicketCheck { kind: 'gps' | 'missing' | 'backwards' | 'way-over' | 'stopped' | 'no-dates' | 'details'; text: string }
export interface Ticket {
  id: string; plate: string; aid: string; tripNo: string | null; leg: 'Going' | 'Return'; phase: string;
  client: string; cargo: string; retClient: string; retCargo: string; dest: string; backload: string; driver: string;
  open: number | null; close: number | null; day: number | null; planned: number | null; delay: number | null; finish: number | null;
  stages: TicketStage[]; cur: number | null; pos: number | null; gpsPos: number | null; gpsText: string | null; gpsAhead: boolean; repPos: number | null;
  status: string; stoppedDays: number | null; colour: 'green' | 'amber' | 'red' | 'gray'; bubble: { text: string; tone: 'green' | 'amber' | 'red' | 'gray' };
  checks: TicketCheck[]; remarks: string; trackerAt: string | null; health: string | null; workshopSince: number | null;
  tonsOut: number | null; tonsIn: number | null;
  /** Where the stage dates come from: FCL's tracking report, or live GPS (a trip opened when the truck left the yard). */
  src: 'report' | 'gps'; tripId: string | null;
}

export type Targets = Record<string, number>;
interface Ctx { F: FclRaw; vehicles: Vehicle[]; breakdowns: Breakdown[]; targets: Targets; snapDay: number; trips?: Trip[]; today?: number; /** Live GPS is on: every ticket counts to today. */ live?: boolean }

/** Start date candidates of each stage, from the tracker dates and the checkpoints of this trip. */
function stageStarts(tr: any, open: number | null): (number | null)[] {
  const d = tr.dates || {};
  const cps: any[] = (tr.cps || []).filter((c: any) => { const n = dayNum(c.in); return n != null && (open == null || n >= open - 2); });
  const cp = (leg: string, name: RegExp, point?: string) => {
    const list = cps.filter((c) => c.leg === leg && name.test(c.name) && (point == null || c.point === point || (!c.point && point === '114')))
      .sort((a, b) => (a.in < b.in ? -1 : 1));
    return list[0] || null;
  };
  const tunG = cp('Going', /Tunduma/), nakG = cp('Going', /Nakonde/), k114G = cp('Going', /Kasumbalesa/, '114'), k200G = cp('Going', /Kasumbalesa/, '200'), whyG = cp('Going', /Whisky/), offG = cp('Going', /Offloading/);
  const lubR = cp('Return', /Lubumbashi/), whyR = cp('Return', /Whisky/), k200R = cp('Return', /Kasumbalesa/, '200'), k114R = cp('Return', /Kasumbalesa/, '114'), nakR = cp('Return', /Nakonde/), tunR = cp('Return', /Tunduma/), offR = cp('Return', /Offloading/);
  const first = (...xs: (string | null | undefined)[]) => { for (const x of xs) { const n = dayNum(x || null); if (n != null) return n; } return null; };
  return [
    first(d.atLoading), first(d.loaded), first(d.start, d.exitPort),
    first(tunG?.in), first(nakG?.in, tunG?.out), first(nakG?.out),
    first(k114G?.in), first(k200G?.in, k114G?.out), first(whyG?.in, k200G?.out), first(whyG?.out),
    first(offG?.in), first(d.offloaded),
    first(d.pod), first(d.atMine), first(d.loadedMine),
    first(d.escortExit, d.eseal), first(lubR?.in), first(whyR?.in, lubR?.out), first(k200R?.in, whyR?.out), first(k114R?.in, k200R?.out), first(k114R?.out),
    first(nakR?.in), first(tunR?.in, nakR?.out), first(tunR?.out), first(offR?.in),
  ];
}

/** Where GPS puts the truck on the line (in dots), given the leg it is on. */
function gpsLinePos(v: Vehicle | undefined, onReturn: boolean): { pos: number; text: string } | null {
  if (!v || v.lat == null || v.x == null || v.y == null) return null;
  const C = FCLMAP.CITIES as Record<string, [string, number, number]>;
  const f = (k: string) => FCLMAP.along(C[k][1], C[k][2]);
  const fx = FCLMAP.along(v.x, v.y);
  const near = v.near ? (v.near.km <= 8 ? v.near.name : v.near.km + ' km from ' + v.near.name) : '';
  const text = v.border ? 'At ' + v.border.replace('/Sakania', ' / Sakania') + ' border' : v.inYard ? 'HQ yard, Dar es Salaam' : near;
  // corridor fraction of each dot (Whisky sits between Kasumbalesa and Lubumbashi)
  const goingDots: [number, number][] = [[0, 0], [1, f('tun')], [2, f('tun') + 0.004], [3, f('kas')], [4, f('kas') + 0.004], [5, (f('kas') + f('lub')) / 2], [6, f('kol')]];
  const map = (pts: [number, number][], x: number) => {
    if (x <= pts[0][1]) return pts[0][0];
    for (let k = 1; k < pts.length; k++) if (x <= pts[k][1]) { const [p0, f0] = pts[k - 1], [p1, f1] = pts[k]; return p0 + ((x - f0) / (f1 - f0 || 1)) * (p1 - p0); }
    return pts[pts.length - 1][0];
  };
  let pos: number;
  const dotIdx = (name: string, fromEnd: boolean) => { const list = DOTS.map((d, k) => [d.name, k] as [string, number]).filter(([n]) => n === name).map(([, k]) => k); return fromEnd ? list[list.length - 1] : list[0]; };
  if (v.border && /Tunduma/.test(v.border)) pos = dotIdx('Tunduma', onReturn);
  else if (v.border && /Nakonde/.test(v.border)) pos = dotIdx('Nakonde', onReturn);
  else if (v.border) pos = dotIdx(onReturn ? "K'lesa 114" : "K'lesa 114", onReturn);
  else if (!onReturn) pos = map(goingDots, fx);
  else {
    // return half: Backload (7) … Dar (14), mirrored along the corridor
    const ret: [number, number][] = [[7, -f('kol')], [8, -f('lub')], [9, -(f('kas') + f('lub')) / 2], [10, -f('kas') - 0.004], [11, -f('kas')], [12, -f('tun') - 0.004], [13, -f('tun')], [14, 0]];
    pos = map(ret, -fx);
  }
  return { pos: Math.max(0, Math.min(DOTS.length - 1, pos)), text };
}

const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const half = (x: number) => Math.max(0.5, Math.round(x * 2) / 2);

/** Median days per stage across FCL's own trips (stage start to the next dated stage start). */
export function fclMedians(F: FclRaw): { key: string; median: number | null; n: number }[] {
  const samples: number[][] = STAGE_DEFS.map(() => []);
  F.assets.filter((a: any) => a.tracker).forEach((a: any) => {
    const tr = a.tracker; const d = tr.dates || {};
    const open = dayNum(d.atLoading) ?? dayNum(d.loaded) ?? dayNum(d.exitPort) ?? dayNum(d.start);
    if (open == null) return;
    const st = stageStarts(tr, open);
    for (let i = 0; i < st.length; i++) {
      if (st[i] == null) continue;
      let j = i + 1; while (j < st.length && st[j] == null) j++;
      if (j < st.length && j === i + 1 && st[j]! >= st[i]!) samples[i].push(st[j]! - st[i]!);
    }
  });
  return STAGE_DEFS.map((s, i) => { const m = median(samples[i]); return { key: s.key, median: m == null ? null : half(m), n: samples[i].length }; });
}
/** Default allowances: FCL's 44-day target split over the clocked stages in proportion to the median time FCL's
    own trips spend in each stage. Loading in Dar (before the clock starts) keeps its median. */
export function defaultTargets(F: FclRaw): Targets {
  const med = fclMedians(F);
  const clocked = med.filter((m) => !PRE_CLOCK.has(m.key));
  const sum = clocked.reduce((a, m) => a + (m.median ?? 1), 0) || 1;
  const k = FCL_RULE.target / sum;
  return Object.fromEntries(med.map((m) => [m.key, PRE_CLOCK.has(m.key) ? (m.median ?? 1) : half((m.median ?? 1) * k)]));
}
export const isPreClock = (key: string) => PRE_CLOCK.has(key);

const STOP_STATUS = /Breakdown|Workshop|Accident/;

export function buildTickets(ctx: Ctx): Ticket[] {
  const { F, vehicles, breakdowns, targets } = ctx;
  const vByPlate = new Map(vehicles.map((v) => [v.plate, v]));
  // the newest GPS trip of each truck (lib/gpsTrips: opened when it left the yard)
  const gpsBy = new Map<string, Trip>();
  (ctx.trips || []).filter((t) => (t as any).source === GPS_SOURCE && (t as any).gps).forEach((t) => { const o = gpsBy.get(t.plate); if (!o || String(t.created) > String(o.created)) gpsBy.set(t.plate, t); });
  const out: Ticket[] = [];
  F.assets.filter((a: any) => a.type === 'truck' && (a.tracker || gpsBy.has(a.reg))).forEach((a: any) => {
    const rep = a.tracker || { dates: {}, cps: [], phase: '' };
    const rd = rep.dates || {};
    const repLast = stageStarts(rep, dayNum(rd.atLoading) ?? dayNum(rd.loaded)).reduce<number | null>((m, x) => (x != null && (m == null || x > m) ? x : m), null);
    // a GPS trip newer than the tracking report's trip takes over the ticket
    const gt = gpsBy.get(a.reg);
    const gp = gt ? ((gt as any).gps as GpsTrip) : null;
    const useGps = !!gp && (!a.tracker || rd.offloadedRet || repLast == null || (dayNum(gp!.opened) ?? 0) >= repLast);
    const tr = useGps ? { dates: {}, cps: [], phase: gp!.leg === 'Return' ? 'INBOUND' : 'OUTBOUND', remarks: '', tripNo: 'GPS', client: gt!.customer || '', cargo: gt!.cargo || '', alloc: gp!.dest || '', at: (gt as any).statusAt || null } : rep;
    const d = tr.dates || {}; const v = vByPlate.get(a.reg);
    // with live GPS every ticket counts days to today; without it, report tickets count to the export's day
    const snapDay = (useGps || ctx.live) && ctx.today != null ? ctx.today : ctx.snapDay;
    // the report's trip as live GPS carries it on (lib/gpsTrips Carry): the stages it dated since, and its end
    const repTrip = useGps ? undefined : (ctx.trips || []).find((t) => t.id === a.reg.replace(/\s/g, '') + '-' + String(rep.tripNo || 0).padStart(3, '0'));
    const gl = (repTrip as any)?.gpsLive as { stages: Record<string, string>; closed: string | null } | undefined;
    const gd = (k: string) => (useGps ? dayNum(gp!.stages[k] || null) : null);
    const preOpen = useGps ? gd('DAR_LOAD') : dayNum(d.atLoading) ?? dayNum(d.loaded);
    const clock = useGps ? gd('DRV_TUN') : dayNum(d.start) ?? dayNum(d.exitPort) ?? dayNum(d.loaded) ?? dayNum(d.atLoading);
    const starts = useGps ? STAGE_DEFS.map((s) => gd(s.key)) : stageStarts(tr, preOpen ?? clock);
    // GPS-dated stages after the report's last date fill the stages the report has no date for
    if (gl) STAGE_DEFS.forEach((sd, i) => { const n = dayNum(gl.stages[sd.key] || null); if (n != null && starts[i] == null && (repLast == null || n >= repLast)) starts[i] = n; });
    const close = useGps ? dayNum(gp!.closed) : dayNum(d.offloadedRet) ?? (gl?.closed ? dayNum(gl.closed) : null);
    const wsIn = dayNum(d.wsIn), wsOut = dayNum(d.wsOut);
    const lastDated = starts.reduce<number | null>((m, x) => (x != null && (m == null || x > m) ? x : m), null);
    const inWorkshop = tr.phase === 'WORKSHOP' || (v?.status === 'Workshop');
    // a workshop visit after the last trip date means no trip is open
    const noTrip = inWorkshop && wsIn != null && (lastDated == null || wsIn >= lastDated) && (wsOut == null || wsOut < wsIn);
    const checks: TicketCheck[] = [];

    // stage timeline
    const cur = noTrip || close != null ? null : starts.reduce<number | null>((k, x, i) => (x != null ? i : k), null);
    const stages: TicketStage[] = STAGE_DEFS.map((def, i) => ({ i, def, start: starts[i], end: null, days: null, allow: targets[def.key] ?? 1, state: 'ahead', over: 0 }));
    let prevDated: number | null = null; const missing: string[] = [];
    const gv = gpsLinePos(v, cur != null ? STAGE_DEFS[cur].leg !== 'Going' : tr.phase === 'INBOUND');
    const gpsAheadOf = (i: number) => !!(gv && gv.pos - stagePos(i) >= 1);
    stages.forEach((s, i) => {
      if (s.start == null) return;
      if (prevDated != null && s.start < stages[prevDated].start!) checks.push({ kind: 'backwards', text: s.def.label + ' is dated before ' + stages[prevDated].def.label });
      if (prevDated != null) for (let k = prevDated + 1; k < i; k++) { stages[k].state = 'missing'; (stages[prevDated].folded = stages[prevDated].folded || []).push(stages[k].def.short); missing.push(stages[k].def.short); }
      prevDated = i;
    });
    stages.forEach((s, i) => {
      if (s.start == null) return;
      let j = i + 1; while (j < stages.length && stages[j].start == null) j++;
      s.end = j < stages.length ? stages[j].start : close;
      const endDay = s.end ?? snapDay;
      s.days = Math.max(0, endDay - s.start);
      s.allow = (targets[s.def.key] ?? 1) + (s.folded || []).reduce((a, sh) => a + (targets[STAGE_DEFS.find((x) => x.short === sh)!.key] ?? 1), 0);
      s.state = PRE_CLOCK.has(s.def.key) && clock != null && s.start < clock ? 'pre' : i === cur ? 'now' : 'done';
      if (PRE_CLOCK.has(s.def.key)) s.state = i === cur ? 'now' : 'pre';
      s.over = Math.max(0, s.days - s.allow);
      if (i === cur && !gpsAheadOf(i) && s.days > 2 * s.allow && s.days - s.allow >= 2) checks.push({ kind: 'way-over', text: s.def.label + ': ' + s.days + ' d against ' + s.allow + ' d allowed' });
    });
    if (missing.length) checks.push({ kind: 'missing', text: 'No date for ' + missing.join(', ') });

    // GPS vs tracking report: when GPS shows the truck further on, the stages it has passed count as done
    const onReturn = cur != null ? STAGE_DEFS[cur].leg !== 'Going' : tr.phase === 'INBOUND';
    const g = gpsLinePos(v, onReturn);
    const repPos = close != null ? DOTS.length - 1 : cur != null ? stagePos(cur) : null;
    const gpsAhead = !!(g && repPos != null && close == null && !noTrip && g.pos - repPos >= 1);
    const gpsStage = gpsAhead ? STAGE_DEFS.reduce((k, _s, i) => (stagePos(i) <= g!.pos + 1e-6 ? i : k), cur!) : null;

    // trip clock (FCL counts from departure), plan and projection
    const day = noTrip ? null : clock != null ? (close ?? snapDay) - clock : null;
    let planned: number | null = null, total = 0;
    stages.forEach((s) => { if (!PRE_CLOCK.has(s.def.key)) total += s.allow; });
    if (day != null && cur != null) {
      // finished stages count at their allowance (undated ones too); the current stage counts the days spent, up to its allowance
      planned = 0;
      const upTo = gpsStage ?? cur;
      stages.forEach((s, i) => { if (PRE_CLOCK.has(s.def.key) || i > upTo) return; const own = targets[s.def.key] ?? 1; planned! += i < cur ? own : i === cur && gpsStage == null ? Math.min(s.days ?? 0, own) : i < upTo ? own : 0; });
    }
    const delay = day != null && planned != null ? Math.round((day - planned) * 10) / 10 : null;
    const finish = delay != null ? Math.round(total + delay) : close != null && day != null ? day : null;
    const colour: Ticket['colour'] = finish == null ? 'gray' : finish <= FCL_RULE.target ? 'green' : finish <= FCL_RULE.allowed ? 'amber' : 'red';

    // stopped: breakdown / workshop / accident, or no GPS movement for over a day on a driving stage
    const openBd = breakdowns.find((b) => b.plate === a.reg && !/Back on road|Resolved|Closed/i.test(b.status || '') && (clock == null || (dayNum(b.reported) ?? 0) >= clock));
    const lastMove = v?.lastMove ? dayNum(v.lastMove) : null;
    let status = (inWorkshop ? 'Workshop' : v?.status === 'Breakdown' ? 'Breakdown' : openBd && /accident/i.test(openBd.reason || '') ? 'Accident' : '') as string;
    // the newest WhatsApp group note on the trip (lib/liveData), when there is one, else the report's remark
    const tstat = String((repTrip as any)?.waAt ? (repTrip as any).why : tr.remarks || '').trim();
    const drive = cur != null && STAGE_DEFS[cur].drive;
    let stoppedDays: number | null = null;
    const bdDay = openBd ? dayNum(openBd.reported) : null;
    if (status) stoppedDays = status === 'Workshop' && wsIn != null ? snapDay - wsIn : bdDay != null ? snapDay - bdDay : lastMove != null ? snapDay - lastMove : null;
    else if (drive && lastMove != null && snapDay - lastMove >= 2) { status = 'Stopped'; stoppedDays = snapDay - lastMove; }
    if (status === 'Stopped' && stoppedDays != null) checks.push({ kind: 'stopped', text: 'No GPS movement for ' + stoppedDays + ' days while ' + STAGE_DEFS[cur!].short.toLowerCase() });

    const pos = gpsAhead ? g!.pos : repPos;
    if (gpsAhead) checks.push({ kind: 'gps', text: 'GPS shows the truck ' + (g.text ? (/^at /i.test(g.text) ? g.text.replace(/^At/, 'at') : /km from/.test(g.text) ? g.text : 'at ' + g.text) : 'further on') + ', past the tracking report\'s last stage (' + STAGE_DEFS[cur!].short + ')' });
    if (!noTrip && clock == null && close == null && !useGps) checks.push({ kind: 'no-dates', text: 'No trip dates in the tracking report yet' });
    if (useGps && !(gt!.customer && gt!.cargo)) checks.push({ kind: 'details', text: 'Customer and load not added yet (trip opened from GPS when the truck left the yard)' });

    // bubble
    let bubble: Ticket['bubble'];
    if (close != null) bubble = { text: 'Back in Dar · day ' + day, tone: 'green' };
    else if (noTrip) bubble = { text: 'In workshop' + (wsIn != null ? ' since ' + fmtDay(wsIn) + ' · ' + (snapDay - wsIn) + ' d' : ''), tone: 'red' };
    else if (cur == null) bubble = { text: 'No dates yet', tone: 'gray' };
    else if (useGps && clock == null) bubble = { text: 'Left the yard · in Dar', tone: 'gray' };
    else if (gpsAhead) bubble = { text: 'GPS: ' + (g!.text || 'further on') + ' · report says ' + STAGE_DEFS[cur].short, tone: 'gray' };
    else if (status && stoppedDays != null && (STOP_STATUS.test(status) || status === 'Stopped')) bubble = { text: STAGE_DEFS[cur].short + ' · ' + (status === 'Stopped' ? 'stopped' : status.toLowerCase()) + (stoppedDays > 0 ? ' ' + stoppedDays + ' d' : ''), tone: 'red' };
    else { const s = stages[cur]; const dd = s.days ?? 0; bubble = { text: STAGE_DEFS[cur].short + ' · ' + dd + ' d of ' + s.allow, tone: dd <= s.allow ? 'green' : dd <= 2 * s.allow ? 'amber' : 'red' }; }

    const going = tr.phase !== 'INBOUND';
    out.push({
      id: useGps ? gt!.id : a.reg.replace(/\s/g, '') + '-' + String(tr.tripNo || 0).padStart(3, '0'), plate: a.reg, aid: a.id, tripNo: tr.tripNo || null,
      leg: onReturn || !going ? 'Return' : 'Going', phase: tr.phase,
      client: tr.client || '—', cargo: tr.cargo || '—', retClient: tr.retClient || '', retCargo: tr.retCargo || '', dest: tr.alloc || tr.to || 'Offloading point', backload: tr.retTo ? 'to ' + tr.retTo : '',
      driver: a.gps?.driver ? String(a.gps.driver).toLowerCase().replace(/(^|[\s'-])\w/g, (m: string) => m.toUpperCase()) : '', open: clock, close, day, planned, delay, finish, stages, cur, pos,
      gpsPos: g ? g.pos : null, gpsText: g ? g.text : null, gpsAhead, repPos, status, stoppedDays, colour: noTrip ? 'gray' : colour, bubble, checks,
      remarks: tstat, trackerAt: tr.at || null, health: tr.health || null, workshopSince: wsIn, tonsOut: tr.tonsOut ?? null, tonsIn: tr.tonsIn ?? null,
      src: useGps ? 'gps' : 'report', tripId: useGps ? gt!.id : null,
    });
  });
  return out;
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const fmtDay = (n: number | null | undefined) => { if (n == null) return '—'; const s = dayIso(n); return +s.slice(8, 10) + ' ' + MON[+s.slice(5, 7) - 1]; };

/* ---------- costs, fines, GPS for a ticket window ---------- */
/** Finance's cost lines (Fleet_Operations workbook). 'unsplit' holds the total of trips whose cost lines did not come across
    from the workbook: Finance's own profit gives the total (revenue − core profit), not the split. */
export const COST_KEYS: [string, string][] = [['fuel', 'Fuel'], ['driver', 'Driver'], ['border', 'Border'], ['road', 'Road & tolls'], ['repairs', 'Repairs'], ['tyres', 'Tyres'], ['overweight', 'Overweight'], ['penalty', 'Penalties'], ['other', 'Other'], ['unsplit', 'Not itemised']];

export interface FinTrip { linesMissing: boolean; id: string; truck: string; plate: string; start: string | null; end: string | null; days: number | null; client: string; dest: string; cargo: string; retClient: string; retCargo: string; rev: number; cost: number; profit: number; ppd: number | null; split: Record<string, number>; standing: number | null }

export function finTrips(F: FclRaw): FinTrip[] {
  const reg: Record<string, string> = {}; F.assets.forEach((a: any) => { reg[a.id] = a.reg; });
  return (F.fin || []).map((f: any, i: number) => {
    const split: Record<string, number> = {}; COST_KEYS.forEach(([k]) => { split[k] = +(f.cost?.[k] || 0); });
    let cost = Object.values(split).reduce((a, b) => a + b, 0);
    // Cost lines blank in the export but Finance has a profit: the workbook knew the costs, the lines did not come across.
    const linesMissing = cost === 0 && f.profit != null && +(f.rev || 0) - +f.profit > 1;
    if (linesMissing) { split.unsplit = Math.round((+(f.rev || 0) - +f.profit) * 100) / 100; cost = split.unsplit; }
    return { linesMissing, id: f.id || 'FIN-' + i, truck: String(f.truck), plate: reg[f.truck] || f.reg || '—', start: f.start, end: f.end, days: f.days, client: f.outClient || '—', dest: f.outDest || '—', cargo: f.outCargo || '—', retClient: f.retClient || '', retCargo: f.retCargo || '', rev: +(f.rev || 0), cost, profit: f.profit != null ? +f.profit : +(f.rev || 0) - cost, ppd: f.ppd ?? null, split, standing: f.standing ?? null };
  });
}

/** Fines & penalties of a truck between two days (inclusive). */
export const finesIn = (F: FclRaw, aid: string, from: number | null, to: number) =>
  (F.fines || []).filter((x: any) => String(x.truck) === String(aid) && x.date && (() => { const n = dayNum(x.date)!; return (from == null || n >= from) && n <= to; })());

/** GPS kilometres of a truck between two days, from the daily GPS summary. */
export const gpsKmIn = (F: FclRaw, aid: string, from: number | null, to: number) => {
  const rows: any[] = (F as any).gpsDays?.[aid] || [];
  const r = rows.filter((x) => { const n = dayNum(x[0])!; return (from == null || n >= from) && n <= to; });
  return { km: r.reduce((a, x) => a + (x[7] || 0), 0), days: r.length, covered: rows.length > 0 };
};

/** Yard / border geofence visits of a truck that overlap the window. */
export const visitsIn = (F: FclRaw, aid: string, from: number | null, to: number) => {
  const snapMin = Date.parse(F.meta.snapshot) / 6e4;
  return ((F as any).geoVisits || []).filter((v: any) => String(v[0]) === String(aid)).map((v: any) => ({ zone: String(v[1]).replace('/Sakania', ' / Sakania'), entry: v[2] * 6e4, exit: v[3] == null ? null : v[3] * 6e4, hours: Math.round(((v[3] ?? snapMin) - v[2]) / 6) / 10 }))
    .filter((v: any) => { const a = Math.floor((v.entry + EAT) / DAY), b = Math.floor(((v.exit ?? snapMin * 6e4) + EAT) / DAY); return b >= (from ?? -1e9) && a <= to && v.hours >= 0.2; });
};

/** Stage allowances changed on this computer (Trip tickets → Stage targets). */
export const STAGE_TARGETS_KEY = 'fcl.stageTargets';
export const loadStageOverrides = (): Targets => {
  try { return typeof localStorage === 'undefined' ? {} : JSON.parse(localStorage.getItem(STAGE_TARGETS_KEY) || '{}'); } catch { return {}; }
};
