/* GPS-history reports past the FCL export, for the WhatsApp assistant. The export's GPS history ends on
   its snapshot day (3 Dec 2026); since then live GPS is kept in gps_track (14 days, server/trakzee/poll.ts).
   reportData gives the reports an FCL snapshot whose GPS history goes on to today: the export's days,
   then the days built from gps_track (lib/trackDays), and "now" as its data time. Days with no GPS at all
   (between the export and the start of live tracking, or older than gps_track keeps) are reported as such. */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { FclRaw } from '../../src/data/types';
import { addDays, dm, eatDate, firstDay, today, type GeoVisit, type GpsDay, type Period } from '../../src/pages/reports/data';
import { trackDays, type TrackPt } from '../../src/lib/trackDays';
import type { Workspace } from './data';

const EAT = 3 * 36e5;
const PAGE = 1000;
/** A day with fewer stored points than this has no usable live GPS (a few stray test points). */
const MIN_POINTS = 200;
/** gps_track keeps this many days (supabase/migrations/0005_gps_live.sql), and one more for today. */
const KEEP_DAYS = 15;
const dayStart = (d: string) => new Date(Date.parse(d + 'T00:00:00Z') - EAT).toISOString();

/** The last day of the export's GPS history. */
const exportLast = (F: FclRaw) => eatDate(Date.parse(F.meta.gpsTo || F.meta.snapshot));
const realToday = () => eatDate(Date.now());
const isLive = (w: Workspace): w is Workspace & { F: FclRaw; sb: SupabaseClient } => !!(w.live && w.sb && w.F);

/* ---------------- which days have GPS ---------------- */

export interface Coverage { lo: string; hi: string; has: (d: string) => boolean; text: string }

let liveDaysCache: { at: number; days: Set<string> } | null = null;
async function liveDays(sb: SupabaseClient, from: string, to: string): Promise<Set<string>> {
  if (liveDaysCache && Date.now() - liveDaysCache.at < 10 * 60e3) return liveDaysCache.days;
  const list: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) list.push(d);
  const counts = await Promise.all(list.map(async (d) => {
    const { count, error } = await sb.from('gps_track').select('plate', { count: 'exact', head: true }).gte('at', dayStart(d)).lt('at', dayStart(addDays(d, 1)));
    if (error) throw new Error('gps_track: ' + error.message);
    return [d, count || 0] as const;
  }));
  const days = new Set(counts.filter(([d, n]) => n >= MIN_POINTS || d === to).map(([d]) => d));
  liveDaysCache = { at: Date.now(), days };
  return days;
}

/** "4 Sep – 3 Dec and 10 – 12 Dec" from a sorted list of days. */
export function dayRanges(days: string[]): string {
  const out: string[] = [];
  let a: string | null = null, b: string | null = null;
  const close = () => { if (a && b) out.push(a === b ? dm(a) : a.slice(0, 7) === b.slice(0, 7) ? +a.slice(8) + ' – ' + dm(b) : dm(a) + ' – ' + dm(b)); };
  for (const d of days) { if (b && addDays(b, 1) === d) b = d; else { close(); a = b = d; } }
  close();
  return out.length > 1 ? out.slice(0, -1).join(', ') + ' and ' + out[out.length - 1] : out[0] || '';
}

/** The days the GPS reports can cover. With live GPS: the export's days, then every day gps_track has. */
export async function coverage(w: Workspace): Promise<Coverage> {
  const F = w.F!;
  const lo = firstDay(F);
  if (!isLive(w)) return { lo, hi: today(F), has: () => true, text: dm(lo) + ' – ' + dm(today(F)) + ' ' + today(F).slice(0, 4) };
  const last = exportLast(F), hi = realToday();
  // gps_track keeps 14 days: older days are not looked for
  const kept = addDays(hi, -KEEP_DAYS);
  const live = await liveDays(w.sb, addDays(last, 1) > kept ? addDays(last, 1) : kept, hi);
  const has = (d: string) => d >= lo && (d <= last || live.has(d));
  const all: string[] = [];
  for (let d = lo; d <= last; d = addDays(d, 1)) all.push(d);
  all.push(...[...live].sort());
  return { lo, hi, has, text: dayRanges(all) + ' ' + hi.slice(0, 4) };
}

/* ---------------- the points ---------------- */

const dayCache = new Map<string, TrackPt[]>();
async function dayPoints(sb: SupabaseClient, d: string): Promise<TrackPt[]> {
  const done = d < realToday();
  if (done && dayCache.has(d)) return dayCache.get(d)!;
  const out: TrackPt[] = [];
  for (let i = 0; ; i += PAGE) {
    const { data, error } = await sb.from('gps_track').select('plate,at,lat,lng,speed').gte('at', dayStart(d)).lt('at', dayStart(addDays(d, 1))).order('plate').order('at').range(i, i + PAGE - 1);
    if (error) throw new Error('gps_track: ' + error.message);
    for (const r of data || []) out.push({ plate: r.plate as string, t: Date.parse(r.at as string), lat: r.lat as number, lng: r.lng as number, sp: (r.speed as number) ?? 0 });
    if (!data || data.length < PAGE) break;
  }
  if (done) { dayCache.set(d, out); if (dayCache.size > 20) dayCache.delete(dayCache.keys().next().value!); }
  return out;
}

async function trackFor(sb: SupabaseClient, from: string, to: string): Promise<TrackPt[]> {
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  const parts = await Promise.all(days.map((d) => dayPoints(sb, d)));
  return parts.flat().sort((a, b) => (a.plate < b.plate ? -1 : a.plate > b.plate ? 1 : a.t - b.t));
}

/** The driver of each truck: the name Trakzee shows in it (gps_drivers), else the driver FCL's
    records give the truck. Trakzee's live feed does not always send driver names. */
async function driversOf(w: Workspace & { sb: SupabaseClient }): Promise<Record<string, [string, string]>> {
  const { data } = await w.sb.from('workspace_settings').select('value').eq('key', 'gps_drivers').maybeSingle();
  const trakzee = (data?.value as Record<string, [string, string]>) || {};
  const out: Record<string, [string, string]> = {};
  const name = new Map(w.db.drivers.map((d) => [d.id, d.name]));
  for (const v of w.db.vehicles) { const n = v.driverId ? name.get(v.driverId) : null; if (n) out[v.plate] = [n, '']; }
  return { ...out, ...trakzee };
}

/* ---------------- the snapshot the reports read ---------------- */

/** The FCL snapshot for the GPS reports of a period: with live GPS its history runs on to today
    and its data time is now. Without live GPS: the export as it is. */
export async function reportData(w: Workspace, per?: Period): Promise<FclRaw> {
  if (!isLive(w)) return w.F!;
  const F = w.F, last = exportLast(F), gpsTo = F.meta.gpsTo || F.meta.snapshot;
  const nowIso = new Date().toISOString();
  // The export's visits still open at its end are closed there: what came after is in the live visits.
  const endMin = Math.round(Date.parse(gpsTo) / 6e4);
  const exportVisits = ((F.geoVisits || []) as GeoVisit[]).map((v) => (v[3] == null ? ([v[0], v[1], v[2], endMin, v[4]] as GeoVisit) : v));
  const base: FclRaw = { ...F, meta: { ...F.meta, snapshot: nowIso, gpsTo: nowIso, exportSnapshot: F.meta.snapshot }, geoVisits: exportVisits };

  const from = per ? (per.from > last ? per.from : addDays(last, 1)) : null;
  const to = per ? per.to : null;
  if (!from || !to || from > to) return base;
  // From a day before the period (if kept), so a truck already at a border or driving at midnight is
  // seen, up to now, so a yard or border visit still open at the end of the period is told right.
  const pts = await trackFor(w.sb, addDays(from, -1) > last ? addDays(from, -1) : from, realToday());
  const live = trackDays(F, pts, from, to, await driversOf(w));
  const gpsDays: Record<string, GpsDay[]> = { ...((F.gpsDays || {}) as Record<string, GpsDay[]>) };
  for (const [tid, rows] of Object.entries(live.gpsDays)) gpsDays[tid] = [...(gpsDays[tid] || []), ...rows];
  const fromMin = Math.round(Date.parse(dayStart(from)) / 6e4);
  return { ...base, gpsDays, drivers: live.drivers, geoVisits: [...exportVisits, ...live.geoVisits.filter((v) => v[3] == null || v[3] >= fromMin)] };
}
