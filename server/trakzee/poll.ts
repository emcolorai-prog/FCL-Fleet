/* One live-GPS poll: Trakzee → gps_live (latest per truck) + gps_track (route points).
   Called every 2 minutes by Supabase pg_cron, and by open copies of the app; polls closer than
   POLL_GAP apart are skipped, so Trakzee is asked at most about once every 2 minutes.
   The Trakzee token is kept in gps_private (server only) and reused until it is near its 1-day end:
   Trakzee blocks the API after a few wrong logins, so a wrong-password answer pauses polling. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { fromRow, toRow } from '../../src/data/schema';
import { GPS_SOURCE, advance, tripRecord, zoneOf, type At, type GpsTrip } from '../../src/lib/gpsTrips';
import { isBadLogin, login, readLive, type Fix } from './client';
import { eventsBetween, placeOf, type Fence, type Place } from './places';

export const LOCK = 'trakzee_login_failed_at', LOCK_MIN = 30;
export const LAST = 'gps_last_poll';
/** Each truck's place after the last poll (yard / border / town), to see when it changes. */
const PLACES = 'gps_places';
/** Each truck's corridor zone after the last poll (lib/gpsTrips zoneOf), for the GPS trips. */
const ZONES = 'gps_zones';
/** km driven per truck per hour for the last 24 h: { plate: [[hour, km], …] }, for "distance last 24 h". */
const KM = 'gps_km24';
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
  const [{ data: openRows }, zonesBefore] = await Promise.all([
    sb.from('trips').select('*').eq('source', GPS_SOURCE).neq('status', 'Delivered'),
    setting<Record<string, At | null>>(sb, ZONES),
  ]);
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
    const step = p ? km(p, f) : 0;
    const rows = (kmBefore[plate] || []).filter(([h]) => h > hour - 24);
    // a jump of more than 60 km in one poll is a GPS glitch or a gap, not driving
    if (step > 0.05 && step < 60) { const last = rows[rows.length - 1]; if (last && last[0] === hour) last[1] = +(last[1] + step).toFixed(2); else rows.push([hour, +step.toFixed(2)]); }
    kmNow[plate] = rows;
    // trip ticket: opens when the truck leaves the yard, each stage dated as the truck reaches it
    const zWas = zonesBefore ? zonesBefore[plate] ?? null : null;
    const zNow = zoneOf(f, here?.kind === 'yard', zWas);
    zones[plate] = zNow;
    if (zonesBefore && plate in zonesBefore) {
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
  if (tripDels.length) await sb.from('trips').delete().in('id', tripDels).eq('source', GPS_SOURCE);
  if (tripUps.length) { const { error } = await sb.from('trips').upsert(tripUps); if (error) console.error('gps trips', error.message); }
  await sb.from('workspace_settings').upsert([{ key: PLACES, value: { ...(placesBefore || {}), ...places } }, { key: KM, value: kmNow }, { key: ZONES, value: { ...(zonesBefore || {}), ...zones } }]);

  const newest = fixes.map((f) => f.at).filter(Boolean).sort().pop() || null;
  const r: PollResult = { ok: true, at: now, trucks: live.length, matched, newest, events: notes.length, trips: tripUps.length };
  await sb.from('workspace_settings').upsert({ key: LAST, value: r });
  if (failedAt) await sb.from('workspace_settings').delete().eq('key', LOCK);
  return r;
}
