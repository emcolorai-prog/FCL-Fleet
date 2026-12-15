/* FCL data counted from today, not from the 3 Dec export (Hassan, 11 Dec: "turn all of FCL data to real time").
   The tables still hold what the export and the staff saved; this pass, run each time live GPS is read
   (lib/gpsLive, every 2 minutes), works out from today and the live feeds what changes with time:
   - trip day, health and lateness, counted to today (a trip GPS ended keeps its last day);
   - the latest WhatsApp group note on each active trip (where it is, what is wrong), when newer than the report;
   - truck status from its live trip, and Workshop / Breakdown ended when GPS shows the truck driving again;
   - job-card age and breakdown downtime to now, and those GPS shows are over marked as such;
   - insurance days left, counted to today;
   - the driver Trakzee shows in each truck, and drivers active in the last 48 h.
   Nothing here is written to the database: it is worked out again on every read. No React here. */
import type { Breakdown, Db, Driver, JobCard, Trip, Vehicle } from '../data/types';
import { GPS_SOURCE, type GpsTrip } from './gpsTrips';
import { ACTIVE } from './tripRules';
import { etaOf, type TruckNote } from './truckNotes';

const H = 36e5, DAY = 864e5;
/** Day number in East Africa Time. */
const eat = (t: number) => Math.floor((t + 3 * H) / DAY);
const eatOf = (s: string | null | undefined) => {
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return Math.floor(Date.parse(s + 'T00:00:00Z') / DAY);
  const t = Date.parse(s); return isNaN(t) ? null : eat(t);
};
export const healthOf = (day: number | null): Trip['health'] => (day == null ? null : day <= 44 ? 'On track' : day <= 60 ? 'Watch' : day <= 100 ? 'Overdue' : 'Urgent');

/** Driving this far since a stop was reported (or in the last 24 h for older ones) means it is over. */
export const MOVED_KM = 40;

export interface LiveInputs {
  now: number;
  /** When the FCL export was taken (its day counts were worked out to then). */
  snap: string | null;
  /** km per truck per hour, last 24 h: { plate: [[hour since 1970, km], …] } (server gps_km24). */
  km: Record<string, [number, number][]>;
  /** The driver Trakzee shows in each truck: { plate: [name, when] } (server gps_drivers). */
  drivers?: Record<string, [string, string]>;
  /** WhatsApp group notes per truck, newest first (lib/truckNotes). */
  notes?: Map<string, TruckNote[]>;
}

/** km driven since `since` (only the last 24 h are kept). */
export function kmSince(km: LiveInputs['km'], plate: string, since: number): number {
  const from = Math.floor(since / H);
  return (km[plate] || []).filter(([h]) => h >= from).reduce((a, [, k]) => a + k, 0);
}

/** km from Dar es Salaam (straight line): beyond 60 km a truck is out on the road. */
const fromDar = (lat: number, lng: number) => {
  const r = Math.PI / 180, dLat = (lat + 6.82) * r, dLng = (lng - 39.27) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat * r) * Math.cos(-6.82 * r) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};
const isReport = (t: Trip) => /^Tracking report/.test(String(t.source || ''));
const isGps = (t: Trip) => t.source === GPS_SOURCE;
/** A WhatsApp note says what is going on with a truck on its trip. */
const TRIP_NOTE = new Set(['location', 'issue', 'fixed', 'police']);
/** A documents note says why a truck is held ("waiting for the exit note", "missing docs"): that is the trip's news too. */
const HELD = /\b(wait\w*|pending|missing|stuck|delay\w*|bado|subiri|hold)\b/i;

/** The trip status line ("Waiting for clearance", "In queue at border"…) from a remark, as for the report. */
function tstatusOf(remark: string, moving: boolean, atBorder: boolean, fallback: string | null) {
  if (/queue|foleni/i.test(remark)) return 'In queue at border';
  if (/licen|new driver|dereva/i.test(remark)) return 'Stopped – driver issue';
  if (/e ?seal|gate ?pass|docs|documents|clearance/i.test(remark)) return /loaded/i.test(remark) ? 'Loaded – waiting for documents' : 'Waiting for clearance';
  if (/offloading point|offloading|kushusha/i.test(remark) && !/en route/i.test(remark)) return 'Waiting to offload';
  if (/loading|kupakia/i.test(remark) && !moving) return 'Loading';
  if (/breakdown|repair|tyre|tire|pancha|imeharibika/i.test(remark) && !moving) return 'Stopped – repair';
  if (atBorder) return 'Waiting for clearance';
  return moving ? 'Moving' : fallback;
}

export function liveDb(db: Db, I: LiveInputs): Db {
  const { now } = I;
  const today = eat(now);
  const since24 = now - 24 * H;
  const vBy = new Map(db.vehicles.map((v) => [v.plate, v]));
  const openBd = new Map<string, Breakdown>();
  db.breakdowns.forEach((b) => { if (b.status !== 'Back on road') { const o = openBd.get(b.plate); if (!o || b.reported > o.reported) openBd.set(b.plate, b); } });
  /** GPS shows the truck driving again after a stop that started at `from`. */
  const drivingAgain = (plate: string, from: string | null | undefined) => {
    const t = from ? Date.parse(from) : NaN;
    if (!isNaN(t) && now - t < 2 * H) return false; // just reported
    return kmSince(I.km, plate, Math.max(isNaN(t) ? since24 : t, since24)) >= MOVED_KM;
  };

  /* ---------- trips ---------- */
  const trips = db.trips.map((t) => {
    if (t.status === 'Delivered' || !(isReport(t) || isGps(t))) return t;
    let day: number | null = t.day;
    if (isGps(t)) {
      const g = t.gps as GpsTrip | undefined;
      const left = eatOf(g?.stages?.DRV_TUN);
      day = left != null ? Math.max(0, today - left) : null;
    } else {
      // the report's day: from the trip start date, else what the export said moved on by the days since
      const d = (t.dates || {}) as Record<string, string | null>;
      const start = eatOf(d.start || d.exitPort || d.loaded || d.atLoading || null);
      const base = (t.liveBase as { day: number | null; at: number } | undefined) ?? { day: t.day, at: eatOf(I.snap) ?? today };
      day = start != null ? Math.max(0, today - start) : base.day != null ? base.day + (today - base.at) : null;
      if (!t.liveBase) t = { ...t, liveBase: base };
    }
    const health = healthOf(day);
    const late = day != null && day > 44 ? (day - 44) * 24 : 0;
    let out: Trip = day !== t.day || health !== t.health || late !== t.late ? { ...t, day, health, late } : t;
    // the newest WhatsApp note on the truck, when newer than what the trip already says
    // (not a money line, a receipt or a file name: those go to expenses, not to the trip's remark)
    const note = I.notes?.get(t.plate)?.find((n) => (TRIP_NOTE.has(n.kind) || (n.kind === 'docs' && HELD.test(n.text))) && !n.amount && !/^\W*📄|\.pdf\b/i.test(n.text) && n.text.trim().length > 2);
    const after = Date.parse(String(out.waAt || out.trackerAt || out.created || '')) || 0;
    if (note && note.t > after - 1 && now - note.t < 14 * DAY && out.waKey !== note.key) {
      const v = vBy.get(t.plate);
      const text = (note.place && !note.text.toLowerCase().includes(note.place.toLowerCase()) ? note.place + ': ' : '') + note.text;
      out = {
        ...out, why: text, waAt: new Date(note.t).toISOString(), waKey: note.key, waBy: note.who, waGroup: note.g,
        tstatus: note.kind === 'fixed' ? ((v?.speed ?? 0) > 5 ? 'Moving' : 'Back on road') : tstatusOf(note.text, (v?.speed ?? 0) > 5, !!v?.border, out.tstatus ?? null),
        ...(v?.lat == null && note.place ? { near: note.place } : {}),
      };
    }
    // the newest ETA the groups gave for the truck since the trip started ("Eta dar : 15.12"), in 14 days
    const started = Date.parse(String(t.created || '')) || 0;
    for (const n of I.notes?.get(t.plate) || []) {
      if (now - n.t > 14 * DAY || n.t < started) break;
      const e = etaOf(n);
      if (!e) continue;
      if (out.eta !== e.date || out.etaKey !== n.key) out = { ...out, eta: e.date, etaTo: e.to, etaBy: n.who, etaAt: new Date(n.t).toISOString(), etaGroup: n.g, etaText: n.text, etaKey: n.key };
      break;
    }
    return out;
  });
  const tripOf = new Map<string, Trip>();
  trips.forEach((t) => { if (ACTIVE.includes(t.status)) { const o = tripOf.get(t.plate); if (!o || String(t.created) > String(o.created)) tripOf.set(t.plate, t); } });

  /* ---------- trucks ---------- */
  const drvByName = new Map(db.drivers.map((d) => [d.name.toUpperCase().replace(/\s+/g, ' ').trim(), d]));
  const vehicles = db.vehicles.map((v) => {
    const patch: Partial<Vehicle> = {};
    // insurance, counted to today
    const end = (v.ins && v.ins.end) || v.insuranceExp;
    if (end) {
      const insDays = Math.floor((Date.parse(end) - now) / DAY);
      const docs = v.ins && v.ins.status === 'expired' ? 'Expired' : insDays < 0 ? 'Expired' : insDays <= 30 ? 'Expiring' : 'Valid';
      if (insDays !== v.insDays) patch.insDays = insDays;
      if (docs !== v.docs) patch.docs = docs;
    }
    // status: Workshop / Breakdown stay until GPS shows the truck driving again; otherwise from the live trip
    let status = v.status;
    const stopped = status === 'Workshop' || status === 'Breakdown';
    if (stopped && !v.oos && drivingAgain(v.plate, status === 'Breakdown' ? openBd.get(v.plate)?.reported : null)) {
      status = 'liveFree'; patch.liveNote = (v.status === 'Workshop' ? 'Out of the workshop' : 'Back on the road') + ': GPS shows it driving again';
    }
    if (!stopped || status === 'liveFree') {
      const t = tripOf.get(v.plate);
      if (v.border) status = 'At border';
      else if (t) status = t.status === 'Loading' ? 'Loading' : t.status === 'At border' ? 'At border' : 'On trip';
      else if (v.lat != null && v.lng != null && v.gps === 'Online') {
        // no trip ticket open: GPS says whether it is out on the road or in Dar
        const out = fromDar(v.lat, v.lng) > 60;
        status = out ? 'On trip' : v.status === 'Loading' ? 'Loading' : 'Idle';
        if (out && v.status !== 'On trip' && !patch.liveNote) patch.liveNote = 'On the road (GPS) with no trip ticket open';
      } else if (status === 'liveFree') status = 'Idle';
    }
    if (status !== v.status) patch.status = status;
    // the driver Trakzee shows now (only names FCL already has on file)
    const dr = I.drivers?.[v.plate];
    if (dr && now - Date.parse(dr[1]) < 2 * DAY) {
      const d = drvByName.get(dr[0].toUpperCase().replace(/\s+/g, ' ').trim());
      if (d && d.id !== v.driverId) patch.driverId = d.id;
    }
    return Object.keys(patch).length ? { ...v, ...patch } : v;
  });

  /* ---------- drivers ---------- */
  const truckOf = new Map<string, Vehicle>();
  vehicles.forEach((v) => { if (v.driverId) truckOf.set(v.driverId, v); });
  const drivers = db.drivers.map((d) => {
    const v = truckOf.get(d.id);
    const seen = v ? I.drivers?.[v.plate]?.[1] || v.lastPing : null;
    if (!v || !seen) return d;
    const lastSeen = !d.lastSeen || seen > d.lastSeen ? seen : d.lastSeen;
    const status = now - Date.parse(lastSeen) < 2 * DAY ? 'Active (GPS)' : 'Not seen 48 h';
    return lastSeen !== d.lastSeen || status !== d.status || d.plate !== v.plate ? ({ ...d, lastSeen, status, plate: v.plate, lastTruck: v.plate } as Driver) : d;
  });

  /* ---------- workshop ---------- */
  const STOP_CARD = /^(WS-|BT-)/;
  const jobCards = db.jobCards.map((j) => {
    if (j.stage === 'Closed') return j;
    const ageH = j.opened ? Math.max(0, Math.round((now - Date.parse(j.opened)) / H)) : j.ageH;
    let out: JobCard = ageH !== j.ageH ? { ...j, ageH } : j;
    const v = vBy.get(j.plate);
    const oosCard = j.type === 'Out of service' || !!v?.oos;
    if ((STOP_CARD.test(j.id) || j.type === 'Breakdown') && !oosCard && drivingAgain(j.plate, j.type === 'Breakdown' ? j.opened : null)) {
      out = { ...out, stage: 'Closed', liveNote: 'GPS shows the truck driving again', fixed: out.fixed || null };
    }
    return out;
  });
  const breakdowns = db.breakdowns.map((b) => {
    if (b.status === 'Back on road') return b;
    // ops repeat an open stop every day ("T387ERL workshop, waiting insurance"): one open breakdown per
    // truck, the newest; the older reports of the same stop are shown as part of it, not as more breakdowns
    const newest = openBd.get(b.plate);
    if (newest && newest !== b) return { ...b, status: 'Back on road', resolved: null, via: 'Same stop as ' + newest.id + ' (newer report)', liveNote: 'Repeated report of the stop in ' + newest.id };
    const downH = Math.max(0, Math.round((now - Date.parse(b.reported)) / H));
    if (drivingAgain(b.plate, b.reported)) return { ...b, status: 'Back on road', resolved: null, downH, via: 'GPS shows the truck driving again', liveNote: 'GPS shows the truck driving again' };
    return downH !== b.downH ? { ...b, downH } : b;
  });

  const same = <T,>(a: T[], b: T[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  if (same(trips, db.trips) && same(vehicles, db.vehicles) && same(drivers, db.drivers) && same(jobCards, db.jobCards) && same(breakdowns, db.breakdowns)) return db;
  return { ...db, trips, vehicles, drivers, jobCards, breakdowns };
}
