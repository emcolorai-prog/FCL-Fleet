/* Report computations over FCL's GPS history. Port of the data half of the legacy reports-fcl.js
   (period, dayRows, general, nights, visits, drivers, transitData). Pure functions: every one takes
   the snapshot (F), the workspace (db) and the report settings (s). All times are East Africa Time. */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { FCLMAP } from '../../data/buildFcl';
import type { Db, FclRaw } from '../../data/types';
import { ACTIVE } from '../../lib/tripRules';

/* ---------- report settings (ui.rp) ---------- */
export interface RpState {
  tab: string; sub: string; preset: string; scope: string; truck: string; limit: number; curfew: number;
  group: string; zone: string; dgrade: string; fstat?: string; day?: string; from?: string; to?: string; showRange?: boolean;
}
export const RP_DEFAULT: RpState = { tab: 'fleet', sub: 'general', preset: 'yesterday', scope: 'fleet', truck: '', limit: 85, curfew: 21, group: 'truck', zone: 'all', dgrade: 'all' };

/* ---------- shapes in the export (tools/build-fcl-data.js) ---------- */
/** One truck-day: date, start [min, lat, lng], end [min, lat, lng], km, engine min, motion min, max speed,
    odometer, stops, parkings, overspeed runs [startMin, endMin, speed], night hours [hour, km, firstMin, lastMin, maxSpeed], driver index. */
export type GpsDay = [string, number, number, number, number, number, number, number, number, number, number, number | null, number, number, [number, number, number][], [number, number, number, number, number][], number | null];
/** Zone visit: truck id, zone name, entry (epoch minutes), exit (epoch minutes, null = still inside), minutes moving inside. */
export type GeoVisit = [string, string, number, number | null, number];
const gpsDays = (F: FclRaw) => (F.gpsDays || {}) as Record<string, GpsDay[]>;

export interface Ctx { F: FclRaw; db: Db; s: RpState }
export interface Period { from: string; to: string; label: string }

/* ---------- time helpers (EAT) ---------- */
export const EAT = 3 * 36e5, DAYMS = 864e5;
export const snapMs = (F: FclRaw) => Date.parse(F.meta.snapshot);
export const eatDate = (ms: number) => new Date(ms + EAT).toISOString().slice(0, 10);
export const today = (F: FclRaw) => eatDate(snapMs(F));
export const firstDay = (F: FclRaw) => eatDate(Date.parse(F.meta.gpsFrom || F.meta.snapshot));
export const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAYMS).toISOString().slice(0, 10);
const dayStartMs = (d: string) => Date.parse(d + 'T00:00:00Z') - EAT;
export const dots = (d: string | undefined) => (d ? d.slice(8, 10) + '.' + d.slice(5, 7) + '.' + d.slice(0, 4) : '');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dm = (d: string) => +d.slice(8, 10) + ' ' + MON[+d.slice(5, 7) - 1];
export const hm = (m: number) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(Math.round(m) % 60).padStart(2, '0');
const minOfDay = (ms: number) => Math.floor(((ms + EAT) % DAYMS) / 6e4);
export const fmtMs = (ms: number) => dm(eatDate(ms)) + ' ' + hm(minOfDay(ms));
export const hrs = (min: number) => Math.round((min / 60) * 10) / 10;
export const snapLabel = (F: FclRaw) => fmtMs(snapMs(F)) + ' EAT';
export const snapHm = (F: FclRaw) => hm(minOfDay(snapMs(F)));

export function period(F: FclRaw, s: RpState): Period {
  const t = today(F);
  if (s.preset === 'today') return { from: t, to: t, label: 'Today, ' + dm(t) + ' (to ' + snapHm(F) + ')' };
  if (s.preset === 'week') return { from: addDays(t, -6), to: t, label: 'Last 7 days' };
  if (s.preset === 'month') return { from: addDays(t, -29), to: t, label: 'Last 30 days' };
  if (s.preset === 'day' && s.day) return { from: s.day, to: s.day, label: dm(s.day) };
  if (s.preset === 'range' && s.from && s.to) return { from: s.from, to: s.to, label: 'Custom range' };
  const y = addDays(t, -1);
  return { from: y, to: y, label: 'Yesterday, ' + dm(y) };
}
export const single = (p: Period) => p.from === p.to;
export const periodText = (p: Period) => (single(p) ? dots(p.from) : dots(p.from) + ' – ' + dots(p.to));

/* ---------- lookups ---------- */
const regCache = new WeakMap<FclRaw, Record<string, string>>();
export const regOf = (F: FclRaw, id: string) => {
  let m = regCache.get(F);
  if (!m) { m = {}; for (const a of F.assets) m[a.id] = a.reg; regCache.set(F, m); }
  return m[id] || '#' + id;
};
const drvName = (F: FclRaw, i: number | null | undefined): string | null => (i != null && F.drivers[i] ? F.drivers[i].name : null);
export const place = (lat: number, lng: number) => { const n = FCLMAP.nearest(lat, lng); return n.km <= 8 ? n.name : n.km + ' km from ' + n.name; };
export const truckList = (F: FclRaw) => Object.keys(gpsDays(F)).map((id) => regOf(F, id)).sort();

/* ---------- truck-days ---------- */
export interface DayRow {
  id: string; tid: string; plate: string; date: string; sMin: number; sLat: number; sLng: number; eMin: number; eLat: number; eLng: number;
  km: number; eng: number; mot: number; mx: number; odo: number | null; stops: number; parks: number;
  os: [number, number, number][]; nt: [number, number, number, number, number][]; drv: number | null;
}
export function dayRows({ F, s }: Ctx, p: Period): DayRow[] {
  const out: DayRow[] = [];
  Object.entries(gpsDays(F)).forEach(([tid, rows]) => {
    const reg = regOf(F, tid);
    if (s.scope === 'truck' && reg !== s.truck) return;
    rows.forEach((r) => {
      if (r[0] < p.from || r[0] > p.to) return;
      out.push({ id: tid + '|' + r[0], tid, plate: reg, date: r[0], sMin: r[1], sLat: r[2], sLng: r[3], eMin: r[4], eLat: r[5], eLng: r[6], km: r[7], eng: r[8], mot: r[9], mx: r[10], odo: r[11], stops: r[12], parks: r[13], os: r[14], nt: r[15], drv: r[16] });
    });
  });
  return out;
}
const bdCount = (db: Db, plate: string, p: { from: string; to: string }) =>
  (db.breakdowns || []).filter((b) => b.plate === plate && b.reported && (() => { const d = eatDate(Date.parse(b.reported)); return d >= p.from && d <= p.to; })()).length;
export const osOf = (r: DayRow, lim: number) => r.os.filter((o) => o[2] > lim);
function mode(arr: (number | null)[]): number | null {
  const c: Record<number, number> = {}; let best: number | null = null;
  arr.forEach((v) => { if (v == null) return; c[v] = (c[v] || 0) + 1; if (best == null || c[v] > c[best]) best = v; });
  return best;
}

/* ---------- General: per truck (aggregated over the period) or per truck per day ---------- */
export interface GenRow {
  id: string; tid: string; plate: string; date: string; dateTo: string; days: number; driver: string | null;
  start: string; startLoc: string; sLat: number; sLng: number; end: string; endLoc: string; eLat: number; eLng: number;
  eng: number | null; mot: number; odo: number | null; km: number; mx: number; os: number; osMin: number;
  osList: { d: string; o: [number, number, number] }[]; stops: number; parks: number; bd: number;
}
export const byDayRows = (s: RpState, p: Period) => single(p) || s.group === 'day';
export function general(c: Ctx, p: Period): GenRow[] {
  const { F, db, s } = c; const rows = dayRows(c, p); const lim = +s.limit;
  const byDay = byDayRows(s, p);
  const make = (list: DayRow[]): GenRow => {
    list.sort((a, b) => (a.date < b.date ? -1 : 1));
    const f = list[0], l = list[list.length - 1]; const os = list.flatMap((r) => osOf(r, lim).map((o) => ({ d: r.date, o })));
    return {
      id: byDay ? f.id : f.tid, tid: f.tid, plate: f.plate, date: f.date, dateTo: l.date, days: list.length, driver: drvName(F, mode(list.map((r) => r.drv))),
      start: (byDay ? '' : dm(f.date) + ' ') + hm(f.sMin), startLoc: place(f.sLat, f.sLng), sLat: f.sLat, sLng: f.sLng,
      end: (byDay ? '' : dm(l.date) + ' ') + hm(l.eMin), endLoc: place(l.eLat, l.eLng), eLat: l.eLat, eLng: l.eLng,
      eng: list.some((r) => r.eng > 0) ? hrs(list.reduce((a, r) => a + r.eng, 0)) : null, mot: hrs(list.reduce((a, r) => a + r.mot, 0)), odo: [...list].reverse().find((r) => r.odo != null)?.odo ?? null,
      km: list.reduce((a, r) => a + r.km, 0), mx: Math.max(...list.map((r) => r.mx)), os: os.length, osMin: os.reduce((a, x) => a + Math.max(1, x.o[1] - x.o[0]), 0), osList: os,
      stops: list.reduce((a, r) => a + r.stops, 0), parks: list.reduce((a, r) => a + r.parks, 0), bd: bdCount(db, f.plate, byDay ? { from: f.date, to: f.date } : p),
    };
  };
  const g: Record<string, DayRow[]> = {};
  rows.forEach((r) => { const k = byDay ? r.id : r.tid; (g[k] = g[k] || []).push(r); });
  return Object.values(g).map(make);
}

/* ---------- Night driving ---------- */
export interface NightRow { id: string; plate: string; date: string; driver: string | null; first: number; last: number; km: number; mx: number; dayKm: number; breach: boolean }
export function nights(c: Ctx, p: Period): NightRow[] {
  const cf = +c.s.curfew; const out: NightRow[] = [];
  dayRows(c, p).forEach((r) => {
    const hs = r.nt.filter((n) => n[0] >= cf); if (!hs.length) return;
    const km = Math.round(hs.reduce((a, n) => a + n[1], 0) * 10) / 10; if (km < 1) return;
    out.push({ id: r.id, plate: r.plate, date: r.date, driver: drvName(c.F, r.drv), first: Math.min(...hs.map((n) => n[2])), last: Math.max(...hs.map((n) => n[3])), km, mx: Math.max(...hs.map((n) => n[4])), dayKm: r.km, breach: km >= 5 });
  });
  return out;
}

/* ---------- Geofence visits ---------- */
export interface VisitRow { id: string; plate: string; zone: string; kind: 'Yard' | 'Border'; entry: number; exit: number | null; dur: number; mov: number }
export function visits({ F, s }: Ctx, p: Period): VisitRow[] {
  const a = dayStartMs(p.from) / 6e4, b = (dayStartMs(p.to) + DAYMS) / 6e4, snap = snapMs(F) / 6e4;
  return ((F.geoVisits || []) as GeoVisit[]).map((v, i) => ({ v, i }))
    .filter(({ v }) => { const exit = v[3] == null ? snap : v[3]; return v[2] < b && exit >= a && exit - v[2] >= 10 && (s.scope !== 'truck' || regOf(F, v[0]) === s.truck); })
    .map(({ v, i }) => {
      const exit = v[3] == null ? snap : v[3];
      return { id: 'gv' + i, plate: regOf(F, v[0]), zone: v[1].replace('/Sakania', ' / Sakania'), kind: v[1] === 'HQ yard' ? 'Yard' : 'Border', entry: v[2] * 6e4, exit: v[3] == null ? null : v[3] * 6e4, dur: hrs(exit - v[2]), mov: hrs(v[4]) };
    });
}

/* ---------- Driver performance ---------- */
export interface DriverPerf {
  id: string; name: string | null; trucks: string[]; days: number; km: number; os: number; nights: number; mx: number; eng: number;
  score: number; osRate: number; ntRate: number; grade: 'A' | 'B' | 'C' | 'D' | 'F';
}
export function driverPerf(c: Ctx, p: Period): DriverPerf[] {
  const lim = +c.s.limit, cf = +c.s.curfew;
  const g: Record<string, { id: string; name: string | null; trucks: Set<string>; days: number; km: number; os: number; nights: number; mx: number; eng: number }> = {};
  dayRows(c, p).forEach((r) => {
    if (r.drv == null) return;
    const d = (g[r.drv] = g[r.drv] || { id: 'd' + r.drv, name: drvName(c.F, r.drv), trucks: new Set(), days: 0, km: 0, os: 0, nights: 0, mx: 0, eng: 0 });
    d.trucks.add(r.plate); d.days++; d.km += r.km; d.os += osOf(r, lim).length; d.mx = Math.max(d.mx, r.mx); d.eng += r.eng;
    if (r.nt.filter((n) => n[0] >= cf).reduce((a, n) => a + n[1], 0) >= 5) d.nights++;
  });
  return Object.values(g).map((d) => {
    const osRate = d.km ? (d.os / d.km) * 1000 : 0, ntRate = d.days ? (d.nights / d.days) * 10 : 0;
    const score = Math.max(0, Math.round(100 - Math.min(40, osRate * 8) - Math.min(30, ntRate * 6) - (d.mx >= 100 ? 10 : 0)));
    return { ...d, trucks: [...d.trucks], score, osRate: Math.round(osRate * 10) / 10, ntRate: Math.round(ntRate * 10) / 10, grade: score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 70 ? 'C' : score >= 60 ? 'D' : 'F' };
  });
}

/* ---------- Transit position ---------- */
export const TRANSIT_STAGES = ['Dar es Salaam area', 'Tanzania · on the road', 'Tunduma / Nakonde border', 'Zambia · on the road', 'Kasumbalesa / Sakania border', 'DR Congo · Lubumbashi – Kolwezi'];
export const NONPERF = ['In workshop', 'Breakdown', 'No GPS fix in 24 h', 'No active trip'];
export interface TransitRow { plate: string; leg: 'Going' | 'Return' | null; np: string | null; stage: string | null; near: string; status: string; client: string; day: number | null; tstatus: string }
export function transitData(F: FclRaw, db: Db): TransitRow[] {
  const C = FCLMAP.CITIES as Record<string, any>;
  const fT = FCLMAP.along(C.tun[1], C.tun[2]), fK = FCLMAP.along(C.kas[1], C.kas[2]);
  const trips = db.trips.filter((t) => ACTIVE.includes(t.status)); const tripOf = (p: string) => trips.find((t) => t.plate === p);
  const snap = snapMs(F);
  return db.vehicles.map((v) => {
    const t = tripOf(v.plate); const leg = t ? (t.direction === 'Return' ? 'Return' : 'Going') : null;
    let np: string | null = null;
    if (v.status === 'Workshop') np = 'In workshop'; else if (v.status === 'Breakdown') np = 'Breakdown'; else if (!v.lastPing || snap - Date.parse(v.lastPing) > DAYMS) np = 'No GPS fix in 24 h'; else if (!t) np = 'No active trip';
    let stage: string | null = null;
    if (!np) {
      if (v.border && /Tunduma|Nakonde/.test(v.border)) stage = TRANSIT_STAGES[2]; else if (v.border) stage = TRANSIT_STAGES[4];
      else { const f = v.x != null && v.y != null ? FCLMAP.along(v.x, v.y) : 0; stage = v.inYard || f < 0.02 ? TRANSIT_STAGES[0] : f < fT ? TRANSIT_STAGES[1] : f < fK ? TRANSIT_STAGES[3] : TRANSIT_STAGES[5]; }
    }
    return { plate: v.plate, leg, np, stage, near: v.near ? v.near.name : '', status: v.status, client: t ? t.customer : '', day: t ? t.day : null, tstatus: t ? t.tstatus || '' : '' };
  });
}
