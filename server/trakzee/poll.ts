/* One live-GPS poll: Trakzee → gps_live (latest per truck) + gps_track (route points).
   Called every 2 minutes by Supabase pg_cron, and by open copies of the app; polls closer than
   POLL_GAP apart are skipped, so Trakzee is asked at most about once every 2 minutes.
   The Trakzee token is kept in gps_private (server only) and reused until it is near its 1-day end:
   Trakzee blocks the API after a few wrong logins, so a wrong-password answer pauses polling. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { fromRow, toRow } from '../../src/data/schema';
import { GPS_SOURCE, advance, carryRecord, carryStep, seedCarry, tripRecord, zoneOf, type At, type Carry, type GpsTrip, type Pos } from '../../src/lib/gpsTrips';
import { isBadLogin, login, readLive, type Fix } from './client';
import { eventsBetween, placeOf, type Fence, type Place } from './places';
import { MOVED_KM, kmSince } from '../../src/lib/liveData';
import { STOP_MIN, placeIdAt, visitStep, type Visit } from '../../src/lib/siteVisits';
import { visitRow } from './visits';

export const LOCK = 'trakzee_login_failed_at', LOCK_MIN = 30;
export const LAST = 'gps_last_poll';
/** Each truck's place after the last poll (yard / border / town), to see when it changes. */
const PLACES = 'gps_places';
/** Each truck's corridor zone after the last poll (lib/gpsTrips zoneOf), for the GPS trips. */
const ZONES = 'gps_zones';
/** km driven per truck per hour for the last 24 h: { plate: [[hour, km], …] }, for "distance last 24 h". */
const KM = 'gps_km24';
/** Trips from FCL's tracking report that live GPS carries on (lib/gpsTrips Carry), by plate. */
const CARRY = 'gps_carry';
/** The driver Trakzee shows in each truck: { plate: [name, when] }. */
const DRIVERS = 'gps_drivers';
/** Each truck's last visit to a site or border post (lib/siteVisits), null when it has had none yet. */
export const VISITS = 'gps_visits';
/** Live GPS points are kept from here (gps_track): a carried trip is replayed from them once. */
const TRACK_FROM = '2026-12-03T00:00:00Z';
const POLL_GAP = 90e3;
const TOKEN_LIFE = 20 * 3600e3;
const TRACK_EVERY = 15 * 60e3;
const TRACK_MOVE_KM = 0.1;

/** Plate as a comparison key: "T 939 EQK", "T939EQK" → "T939EQK". */
export const plateKey = (s: string) => { const m = String(s || '').toUpperCase().match(/T\s*(\d{3})\s*([A-Z]{3})/); return m ? 'T' + m[1] + m[2] : String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); };

const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};

export interface PollResult { ok: boolean; at: string; skipped?: boolean; trucks?: number; matched?: number; newest?: string | null; events?: number; trips?: number; error?: string }

async function setting<T>(sb: SupabaseClient, key: string): Promise<T | null> {
  const { data } = await sb.from('workspace_settings').select('value').eq('key', key).maybeSingle();
  return (data?.value as T) ?? null;
}

async function token(sb: SupabaseClient, fresh: boolean): Promise<string> {
  if (!fresh) {
    const { data } = await sb.from('gps_private').select('value,updated_at').eq('key', 'token').maybeSingle();
    if (data?.value && Date.now() - Date.parse(data.updated_at) < TOKEN_LIFE) return data.value;
  }
  const { token: t } = await login(true);
  await sb.from('gps_private').upsert({ key: 'token', value: t, updated_at: new Date().toISOString() });
  return t;
}

export async function poll(sb: SupabaseClient, force = false): Promise<PollResult> {
  const now = new Date().toISOString();
  const last = await setting<PollResult>(sb, LAST);
  if (!force && last?.at && Date.now() - Date.parse(last.at) < POLL_GAP) return { ...last, skipped: true };

  const failedAt = Date.parse(String((await setting<string>(sb, LOCK)) || '')) || 0;
  if (failedAt && Date.now() - failedAt < LOCK_MIN * 60e3) return { ok: false, at: now, skipped: true, error: 'Trakzee login was refused; paused for ' + LOCK_MIN + ' min' };
  // Claim this slot first, so a second caller in the next seconds skips instead of asking Trakzee too.
  await sb.from('workspace_settings').upsert({ key: LAST, value: { ...(last || {}), at: now } });

  let fixes: Fix[];
  try {
    let t = await token(sb, false);
    try { fixes = (await readLive('user-vehicle', t)).fixes; } catch { t = await token(sb, true); fixes = (await readLive('user-vehicle', t)).fixes; }
  } catch (e) {
    const msg = (e as Error).message.slice(0, 200);
    if (isBadLogin(msg)) await sb.from('workspace_settings').upsert({ key: LOCK, value: now });
    const r: PollResult = { ok: false, at: now, error: msg };
    await sb.from('workspace_settings').upsert({ key: LAST, value: { ...(last || {}), ...r } });
    return r;
  }

  const [{ data: vs }, { data: prev }, { data: geo }, placesBefore] = await Promise.all([
    sb.from('vehicles').select('plate'),
    sb.from('gps_live').select('plate,lat,lng,tracked_at'),
    sb.from('fcl_snapshot').select('data').eq('key', 'geofences').maybeSingle(),
    setting<Record<string, Place | null>>(sb, PLACES),
  ]);
  // GPS trips (lib/gpsTrips): the open one of each truck, and where each truck was on the corridor
  const [{ data: openRows }, zonesBefore, { data: repRows }, carryBefore, driversBefore, visitsBefore] = await Promise.all([
    sb.from('trips').select('*').eq('source', GPS_SOURCE).neq('status', 'Delivered'),
    setting<Record<string, At | null>>(sb, ZONES),
    sb.from('trips').select('*').like('source', 'Tracking report%').neq('status', 'Delivered'),
    setting<Record<string, Carry>>(sb, CARRY),
    setting<Record<string, [string, string]>>(sb, DRIVERS),
    setting<Record<string, Visit | null>>(sb, VISITS),
  ]);
  const visits: Record<string, Visit | null> = { ...(visitsBefore || {}) };
  const visitUps = new Map<string, Visit>();
  const carry: Record<string, Carry> = { ...(carryBefore || {}) };
  const drivers: Record<string, [string, string]> = { ...(driversBefore || {}) };
  let carryChanged = false;
  // the tracking-report trip of each truck that live GPS has not picked up yet (newest per truck)
  const repTrip = new Map<string, Record<string, unknown>>();
  (repRows || []).map((r) => fromRow('trips', r)).sort((a, b) => String(a.created).localeCompare(String(b.created))).forEach((t) => repTrip.set(t.plate as string, t));
  // a report trip not carried yet, or a newer one than the trip carried so far (the Excel trip tracker
  // brought the truck's next trip): picked up from its GPS history
  const fresh = (pl: string) => !carry[pl] || carry[pl].id !== repTrip.get(pl)!.id;
  const toSeed = [...repTrip.keys()].filter(fresh);
  // their live GPS points so far, to replay once (Supabase returns at most 1,000 rows a request)
  const history = new Map<string, { at: string; lat: number; lng: number }[]>();
  if (toSeed.length) {
    for (let from = 0; from < 50000; from += 1000) {
      const { data, error } = await sb.from('gps_track').select('plate,at,lat,lng').in('plate', toSeed).gte('at', TRACK_FROM).order('at').range(from, from + 999);
      if (error) { console.error('gps_track', error.message); break; }
      (data || []).forEach((r) => { const k = r.plate as string; if (!history.has(k)) history.set(k, []); history.get(k)!.push({ at: r.at as string, lat: r.lat as number, lng: r.lng as number }); });
      if (!data || data.length < 1000) break;
    }
  }
  const openTrip = new Map<string, Record<string, unknown>>();
  (openRows || []).map((r) => fromRow('trips', r)).sort((a, b) => String(a.created).localeCompare(String(b.created))).forEach((t) => openTrip.set(t.plate as string, t));
  const zones: Record<string, At | null> = {};
  const tripUps: Record<string, unknown>[] = [], tripDels: string[] = [];
  const kmBefore = (await setting<Record<string, [number, number][]>>(sb, KM)) || {};
  const hour = Math.floor(Date.now() / 3600e3);
  const kmNow: Record<string, [number, number][]> = {};
  const fences = ((geo?.data as Fence[] | null) || []);
  const places: Record<string, Place | null> = {};
  const notes: Record<string, unknown>[] = [], gate: Record<string, unknown>[] = [];
  const plateOf = new Map((vs || []).map((v) => [plateKey(v.plate as string), v.plate as string]));
  const before = new Map((prev || []).map((p) => [p.plate as string, p as { lat: number; lng: number; tracked_at: string | null }]));

  const live: Record<string, unknown>[] = [], track: Record<string, unknown>[] = [];
  let matched = 0;
  const seen = new Set<string>();
  for (const f of fixes) {
    const app = plateOf.get(plateKey(f.plate)) || plateOf.get(plateKey(f.name));
    if (app) matched++;
    const plate = app || f.plate || f.name;
    if (!plate || seen.has(plate)) continue;
    seen.add(plate);
    const at = f.at || now;
    const p = before.get(plate);
    const due = !p || !p.tracked_at || f.speed > 3 || km(p, f) > TRACK_MOVE_KM || Date.parse(at) - Date.parse(p.tracked_at) >= TRACK_EVERY;
    if (due) track.push({ plate, at, lat: f.lat, lng: f.lng, speed: f.speed });
    const was = placesBefore ? placesBefore[plate] ?? null : null;
    const here = placeOf(f.lat, f.lng, fences, was);
    places[plate] = here;
    // site and border visits, kept for the trip tracker's dates: written when a truck arrives, leaves, or has
    // stood long enough to count as a stop (the same fix read twice changes nothing)
    const vWas = visits[plate] ?? null;
    if (!vWas || at > vWas.seen) {
      const pid = placeIdAt(f.lat, f.lng, here?.kind === 'yard', vWas && !vWas.left ? vWas.place : null);
      for (const n of visitStep(vWas, plate, { at, lat: f.lat, lng: f.lng, speed: f.speed }, pid, !(plate in visits))) {
        const same = vWas && vWas.place === n.place && vWas.arrived === n.arrived;
        if (!same || vWas.left !== n.left || (n.still >= STOP_MIN && vWas.still < STOP_MIN)) visitUps.set(n.place + n.arrived + plate, n);
        visits[plate] = n;
      }
      if (!(plate in visits)) visits[plate] = null;
    }
    const step = p ? km(p, f) : 0;
    const rows = (kmBefore[plate] || []).filter(([h]) => h > hour - 24);
    // a jump of more than 60 km in one poll is a GPS glitch or a gap, not driving
    if (step > 0.05 && step < 60) { const last = rows[rows.length - 1]; if (last && last[0] === hour) last[1] = +(last[1] + step).toFixed(2); else rows.push([hour, +step.toFixed(2)]); }
    kmNow[plate] = rows;
    // trip ticket: opens when the truck leaves the yard, each stage dated as the truck reaches it
    if (f.driver) drivers[plate] = [f.driver, at];
    let zWas = zonesBefore ? zonesBefore[plate] ?? null : null;
    // a tracking-report trip not picked up yet: start it where its first live GPS point puts it, replay
    // the points since, then this poll carries it on like the others
    const rep = repTrip.get(plate);
    if (rep && fresh(plate)) {
      const pts = [...(history.get(plate) || []), { at, lat: f.lat, lng: f.lng }];
      const d = (rep.dates || {}) as Record<string, string | null>;
      const departed = rep.direction === 'Return' || !!(d.start || d.exitPort) || (Array.isArray(rep.cps) && rep.cps.length > 0);
      let g = seedCarry(rep.direction === 'Return' ? 'Return' : 'Going', departed, String(rep.created || pts[0].at), pts[0] as Pos, pts[0].at);
      let pz: Place | null = placeOf(pts[0].lat, pts[0].lng, fences, null), z = zoneOf(pts[0], pz?.kind === 'yard', null);
      let done: string | undefined = g.closed || undefined, next: GpsTrip | undefined;
      for (const q of pts.slice(1)) {
        if (done) break;
        pz = placeOf(q.lat, q.lng, fences, pz);
        const zq = zoneOf(q, pz?.kind === 'yard', z);
        const st = carryStep(g, z, zq, q.at, q);
        g = st.g; z = zq;
        if (st.done) { done = st.done; next = st.next; }
      }
      carry[plate] = { id: rep.id as string, g, seeded: at, ...(done ? { done } : {}) };
      carryChanged = true;
      tripUps.push(toRow('trips', carryRecord(rep, g, z, at, done)));
      if (next) tripUps.push(toRow('trips', tripRecord(plate, next, z, at, null)));
      zWas = z;
    }
    const zNow = zoneOf(f, here?.kind === 'yard', zWas);
    zones[plate] = zNow;
    const c = carry[plate];
    const known = !!zonesBefore && plate in zonesBefore;
    if (c && !c.done && c.seeded !== at && rep && rep.id === c.id && known) {
      // a carried trip goes on (the GPS trips below wait until it has ended)
      const st = carryStep(c.g, zWas, zNow, at, f);
      if (st.changed || st.done) {
        c.g = st.g; carryChanged = true;
        if (st.done) c.done = st.done;
        tripUps.push(toRow('trips', carryRecord(rep, st.g, zNow, at, st.done)));
        if (st.next) tripUps.push(toRow('trips', tripRecord(plate, st.next, zNow, at, null)));
      }
    } else if (c && !c.done && repRows && (!rep || rep.id !== c.id)) {
      // the trip was ended or changed by hand in the app: stop carrying it
      c.done = at; carryChanged = true;
    } else if (known && (!c || c.done)) {
      const old = openTrip.get(plate) || null;
      const st = advance((old?.gps as GpsTrip) || null, zWas, zNow, at, f);
      if (st.cancelled && old) tripDels.push(old.id as string);
      if (st.closed) tripUps.push(toRow('trips', tripRecord(plate, st.closed, zNow, at, old && (old.gps as GpsTrip)?.opened === st.closed.opened ? old : null)));
      if (st.trip && (st.changed || st.opened)) tripUps.push(toRow('trips', tripRecord(plate, st.trip, zNow, at, st.opened ? null : old)));
    }
    if (placesBefore && plate in placesBefore) {
      for (const e of eventsBetween(plate, was, here)) {
        const id = 'GPS-' + plateKey(plate) + '-' + e.kind + '-' + Date.parse(at);
        const where = f.location ? ' · ' + f.location : '';
        notes.push(toRow('notifications', { id, mod: 'gps', title: e.title, text: 'Trakzee GPS' + where, time: at, read: !e.unread, route: 'tracking', resolved: false, kind: e.kind, plate, place: e.place.name }));
        if (e.kind === 'yard_exit' || e.kind === 'yard_entry') gate.push(toRow('gateLog', { id: 'GATE-' + id, plate, trailer: null, driver: '', type: e.kind === 'yard_exit' ? 'Exit' : 'Entry', yard: 'HQ', time: at, reason: 'GPS (Trakzee)', guard: '', mins: null }));
      }
    }
    live.push({ plate, imei: f.imei || null, lat: f.lat, lng: f.lng, speed: f.speed, ign: f.ign, location: f.location || null, at, odometer: f.odometer, tracked_at: due ? at : p?.tracked_at ?? null, updated_at: now });
  }
  if (live.length) {
    const { error } = await sb.from('gps_live').upsert(live);
    if (error) throw new Error('gps_live: ' + error.message);
  }
  if (track.length) await sb.from('gps_track').upsert(track, { onConflict: 'plate,at', ignoreDuplicates: true });
  if (notes.length) await sb.from('notifications').upsert(notes, { ignoreDuplicates: true });
  if (gate.length) await sb.from('gate_log').upsert(gate, { ignoreDuplicates: true });
  if (visitUps.size) { const { error } = await sb.from('site_visits').upsert([...visitUps.values()].map(visitRow)); if (error) console.error('site_visits', error.message); }
  if (tripDels.length) await sb.from('trips').delete().in('id', tripDels).eq('source', GPS_SOURCE);
  if (tripUps.length) { const { error } = await sb.from('trips').upsert(tripUps); if (error) console.error('gps trips', error.message); }
  const keep: { key: string; value: unknown }[] = [{ key: PLACES, value: { ...(placesBefore || {}), ...places } }, { key: KM, value: kmNow }, { key: ZONES, value: { ...(zonesBefore || {}), ...zones } }, { key: DRIVERS, value: drivers }, { key: VISITS, value: visits }];
  if (carryChanged) keep.push({ key: CARRY, value: carry });
  await sb.from('workspace_settings').upsert(keep);
  await closeMoved(sb, kmNow);

  const newest = fixes.map((f) => f.at).filter(Boolean).sort().pop() || null;
  const r: PollResult = { ok: true, at: now, trucks: live.length, matched, newest, events: notes.length, trips: tripUps.length };
  await sb.from('workspace_settings').upsert({ key: LAST, value: r });
  if (failedAt) await sb.from('workspace_settings').delete().eq('key', LOCK);
  return r;
}

/** A breakdown is over once GPS shows its truck driving again: MOVED_KM in the last 24 h, after the report
    (2 h after it at the earliest). Written to the breakdown, so every page, report and the WhatsApp agent
    see it closed, not only the screens that work it out from live GPS (lib/liveData). Never throws. */
async function closeMoved(sb: SupabaseClient, kmNow: Record<string, [number, number][]>) {
  try {
    const { data, error } = await sb.from('breakdowns').select('id,plate,reported').neq('status', 'Back on road');
    if (error) throw new Error(error.message);
    const now = Date.now();
    for (const b of data || []) {
      const t = Date.parse(b.reported as string);
      if (isNaN(t) || now - t < 2 * 3600e3) continue;
      if (kmSince(kmNow, b.plate as string, Math.max(t, now - 24 * 3600e3)) < MOVED_KM) continue;
      const { error: e2 } = await sb.from('breakdowns').update({ status: 'Back on road', resolved: new Date(now).toISOString(), down_h: Math.round((now - t) / 3600e3), via: 'GPS showed the truck driving again' }).eq('id', b.id).neq('status', 'Back on road');
      if (e2) console.error('gps close breakdown', b.id, e2.message);
    }
  } catch (e) { console.error('gps close breakdowns', (e as Error).message); }
}
