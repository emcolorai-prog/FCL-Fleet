/* Live GPS in the app (Supabase mode). The server writes Trakzee positions to gps_live every 2 minutes
   (server/trakzee/poll.ts); here they are read and put on the trucks: position, speed, last fix,
   Online/Offline, nearest town, yard and border (from FCL's geofences). While the app is open it also
   asks the server to poll, so positions stay fresh even if the scheduled job is not running.
   Nothing here is written back: the trucks are replaced quietly (replaceWorkspace). */
import { FCLMAP } from '../data/buildFcl';
import type { FclRaw, Vehicle } from '../data/types';
import { setRefTime } from './format';
import { liveDb } from './liveData';
import { buildNotes, type NoteMsg, type TruckNote } from './truckNotes';
import { supabase } from './supabase';
import { replaceWorkspace, setUi, useStore } from '../store/store';

export interface LiveRow { plate: string; lat: number; lng: number; speed: number | null; ign: boolean | null; location: string | null; at: string | null; updated_at: string }
export interface LiveMeta { at: string | null; trucks: number; ok: boolean; error?: string }

const EVERY = 120e3;
const FRESH = 6 * 3600e3;
const key = (s: string) => { const m = String(s || '').toUpperCase().match(/T\s*(\d{3})\s*([A-Z]{3})/); return m ? 'T' + m[1] + m[2] : String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); };

/** Point in polygon; FCL's geofence points are [lng, lat]. */
function inside(lat: number, lng: number, poly: [number, number][]) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** The trucks with their live position put in. */
export function applyLive(vehicles: Vehicle[], rows: LiveRow[], F: FclRaw | null): Vehicle[] {
  const byKey = new Map(rows.map((r) => [key(r.plate), r]));
  const fences = (F?.geofences || []) as { name: string; type: string; poly: [number, number][] }[];
  const now = Date.now();
  return vehicles.map((v) => {
    const r = byKey.get(key(v.plate));
    if (!r || (v.lastPing && r.at && r.at <= v.lastPing && v.lat === r.lat && v.lng === r.lng)) return v;
    const fence = fences.find((f) => Array.isArray(f.poly) && f.poly.length > 2 && inside(r.lat, r.lng, f.poly));
    const border = fence && fence.type === 'border' ? fence.name : null;
    const xy = FCLMAP.proj(r.lat, r.lng);
    const moving = (r.speed ?? 0) > 5;
    let status = v.status;
    if (border && status !== 'Workshop' && status !== 'Breakdown') status = 'At border';
    else if (!border && status === 'At border') status = 'On trip';
    return {
      ...v,
      lat: r.lat, lng: r.lng, x: xy[0], y: xy[1], speed: r.speed, lastPing: r.at, ign: r.ign, liveLocation: r.location,
      gps: r.at && now - Date.parse(r.at) < FRESH ? 'Online' : 'Offline',
      near: FCLMAP.nearest(r.lat, r.lng),
      inYard: !!fence && fence.type === 'yard',
      border, borderSince: border ? (v.border === border && v.borderSince ? v.borderSince : r.at) : null,
      lastMove: moving ? r.at : v.lastMove,
      status,
    };
  });
}

async function readLive(): Promise<{ rows: LiveRow[]; meta: LiveMeta | null; km: Record<string, [number, number][]>; drivers: Record<string, [string, string]> }> {
  const sb = supabase!;
  const [live, set] = await Promise.all([
    sb.from('gps_live').select('plate,lat,lng,speed,ign,location,at,updated_at'),
    sb.from('workspace_settings').select('key,value').in('key', ['gps_last_poll', 'gps_km24', 'gps_drivers']),
  ]);
  if (live.error) throw new Error(live.error.message);
  const val = (k: string) => (set.data || []).find((r) => r.key === k)?.value;
  return { rows: (live.data || []) as LiveRow[], meta: (val('gps_last_poll') as LiveMeta) ?? null, km: (val('gps_km24') as Record<string, [number, number][]>) || {}, drivers: (val('gps_drivers') as Record<string, [string, string]>) || {} };
}

/* The WhatsApp group notes of the last 14 days, per truck (lib/truckNotes), read again every 5 minutes. */
let waNotes: { at: number; by: Map<string, TruckNote[]> } | null = null;
async function liveNotes(F: FclRaw | null): Promise<Map<string, TruckNote[]> | undefined> {
  if (!F) return undefined;
  if (waNotes && Date.now() - waNotes.at < 5 * 60e3) return waNotes.by;
  const since = new Date(Date.now() - 14 * 864e5).toISOString();
  const { data, error } = await supabase!.from('wa_messages').select('id,group_name,sender_name,sender,text,sent_at').gte('sent_at', since).order('sent_at', { ascending: false }).limit(3000);
  if (error) throw new Error(error.message);
  const msgs: NoteMsg[] = (data || []).filter((m) => m.text).map((m) => ({ id: 'w' + m.id, g: String(m.group_name || ''), t: Date.parse(m.sent_at as string), who: String(m.sender_name || m.sender || ''), text: String(m.text) }));
  const by = buildNotes(msgs, (F.assets || []).filter((a) => a.type === 'truck').map((a) => a.reg as string));
  waNotes = { at: Date.now(), by };
  return by;
}

/** Reads gps_live and puts it on the trucks, then works out everything that is counted from today
    (lib/liveData). Returns false when there is no live data (yet). */
export async function refreshLive(): Promise<boolean> {
  const { rows, meta, km, drivers } = await readLive();
  if (!rows.length) return false;
  setRefTime(null); // live data: "x min ago" counts from the real time, not the 3 Dec export
  // the trips the server keeps up to date (GPS trips, report trips GPS carries on) first
  await import('../actions/gpsEvents').then((m) => m.syncGpsEvents()).catch((e) => console.warn('GPS events', e));
  const notes = await liveNotes(useStore.getState().F).catch((e) => { console.warn('WhatsApp notes', e); return waNotes?.by; });
  const s = useStore.getState();
  const hour = Math.floor(Date.now() / 3600e3);
  const km24 = (plate: string) => Math.round((km[plate] || []).filter(([h]) => h > hour - 24).reduce((a, [, k]) => a + k, 0));
  const vehicles = applyLive(s.db.vehicles, rows, s.F).map((v) => (km[v.plate] && v.km24 !== km24(v.plate) ? { ...v, km24: km24(v.plate) } : v));
  const base = vehicles.some((v, i) => v !== s.db.vehicles[i]) ? { ...s.db, vehicles } : s.db;
  const next = s.db.source === 'fcl' ? liveDb(base, { now: Date.now(), snap: s.F?.meta?.snapshot ?? null, km, drivers, notes }) : base;
  if (next !== s.db) replaceWorkspace(next, s.F);
  const newest = rows.map((r) => r.at || '').sort().pop() || null;
  setUi({ gpsLive: { at: meta?.at || rows[0].updated_at, newest, trucks: rows.length, ok: meta?.ok !== false, error: meta?.error } });
  return true;
}

/** Asks the server for a poll (it skips if one ran in the last 90 s). */
async function askPoll() {
  const t = (await supabase!.auth.getSession()).data.session?.access_token;
  if (!t) return;
  await fetch('./api/gps?action=poll', { headers: { authorization: 'Bearer ' + t } }).catch(() => undefined);
}

let timer: ReturnType<typeof setInterval> | undefined;
/** Starts live GPS: read now, then every 2 minutes (poll first, then read). */
export function startGpsLive() {
  if (!supabase || timer) return;
  // Before supabase/migrations/0005_gps_live.sql is run there is no gps_live table: then stay quiet.
  let missing = false;
  const failed = (e: unknown) => { if (/gps_live|schema cache|does not exist/i.test(String((e as Error)?.message || e))) missing = true; else console.warn('live GPS', e); };
  const tick = async () => {
    if (missing || document.visibilityState === 'hidden') return;
    await askPoll();
    await refreshLive().catch(failed);
  };
  void refreshLive().then((has) => { if (!has) void tick(); }).catch(failed);
  timer = setInterval(() => void tick(), EVERY);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void tick(); });
}

/** A truck's route in the last `hours` from gps_track, as map trail points [lat, lng, speed, minute]. */
export async function liveTrail(plate: string, hours = 24): Promise<[number, number, number, number][]> {
  if (!supabase) return [];
  const since = new Date(Date.now() - hours * 3600e3).toISOString();
  const { data } = await supabase.from('gps_track').select('at,lat,lng,speed').eq('plate', plate).gte('at', since).order('at').limit(2000);
  return (data || []).map((p) => [p.lat as number, p.lng as number, (p.speed as number) ?? 0, Math.round(Date.parse(p.at as string) / 6e4)]);
}

/** "Update now": asks the server for a poll, then reads the positions. */
export async function pollNow(): Promise<boolean> {
  await askPoll();
  return refreshLive();
}
