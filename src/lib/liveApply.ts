/* Live data put on the FCL workspace, shared by the app (lib/gpsLive, in the browser) and the WhatsApp
   assistant (server/fleet-chat/data). The server writes Trakzee positions to gps_live every 2 minutes
   (server/trakzee/poll.ts); here they are read and put on the trucks: position, speed, last fix,
   Online/Offline, nearest town, yard and border (from FCL's geofences). Then everything counted from
   today is worked out (lib/liveData). Nothing is written back. No React and no browser APIs here. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { FCLMAP } from '../data/buildFcl';
import type { Db, FclRaw, Vehicle } from '../data/types';
import { liveDb } from './liveData';
import { buildNotes, type NoteMsg, type TruckNote } from './truckNotes';

export interface LiveRow { plate: string; lat: number; lng: number; speed: number | null; ign: boolean | null; location: string | null; at: string | null; updated_at: string }
export interface LiveMeta { at: string | null; trucks: number; ok: boolean; error?: string }
export interface LiveRead { rows: LiveRow[]; meta: LiveMeta | null; km: Record<string, [number, number][]>; drivers: Record<string, [string, string]> }

/** A truck without a fix for this long is Offline. */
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
export function applyLive(vehicles: Vehicle[], rows: LiveRow[], F: FclRaw | null, now = Date.now()): Vehicle[] {
  const byKey = new Map(rows.map((r) => [key(r.plate), r]));
  const fences = (F?.geofences || []) as { name: string; type: string; poly: [number, number][] }[];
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

/** Reads gps_live and the poll's settings (last poll, km per hour, Trakzee drivers). */
export async function readLive(sb: SupabaseClient): Promise<LiveRead> {
  const [live, set] = await Promise.all([
    sb.from('gps_live').select('plate,lat,lng,speed,ign,location,at,updated_at'),
    sb.from('workspace_settings').select('key,value').in('key', ['gps_last_poll', 'gps_km24', 'gps_drivers']),
  ]);
  if (live.error) throw new Error(live.error.message);
  const val = (k: string) => (set.data || []).find((r) => r.key === k)?.value;
  return { rows: (live.data || []) as LiveRow[], meta: (val('gps_last_poll') as LiveMeta) ?? null, km: (val('gps_km24') as Record<string, [number, number][]>) || {}, drivers: (val('gps_drivers') as Record<string, [string, string]>) || {} };
}

/** The WhatsApp group notes of the last 14 days, per truck (lib/truckNotes). */
export async function readNotes(sb: SupabaseClient, F: FclRaw): Promise<Map<string, TruckNote[]>> {
  const since = new Date(Date.now() - 14 * 864e5).toISOString();
  const { data, error } = await sb.from('wa_messages').select('id,group_name,sender_name,sender,text,sent_at').gte('sent_at', since).order('sent_at', { ascending: false }).limit(3000);
  if (error) throw new Error(error.message);
  const msgs: NoteMsg[] = (data || []).filter((m) => m.text).map((m) => ({ id: 'w' + m.id, g: String(m.group_name || ''), t: Date.parse(m.sent_at as string), who: String(m.sender_name || m.sender || ''), text: String(m.text) }));
  return buildNotes(msgs, (F.assets || []).filter((a) => a.type === 'truck').map((a) => a.reg as string));
}

/** The workspace with live GPS on the trucks and, for FCL data, everything counted from today.
    Returns the same db when nothing changed. */
export function withLive(db: Db, F: FclRaw | null, L: LiveRead, notes?: Map<string, TruckNote[]>, now = Date.now()): Db {
  const { rows, km, drivers } = L;
  const hour = Math.floor(now / 3600e3);
  const km24 = (plate: string) => Math.round((km[plate] || []).filter(([h]) => h > hour - 24).reduce((a, [, k]) => a + k, 0));
  const vehicles = applyLive(db.vehicles, rows, F, now).map((v) => (km[v.plate] && v.km24 !== km24(v.plate) ? { ...v, km24: km24(v.plate) } : v));
  const base = vehicles.some((v, i) => v !== db.vehicles[i]) ? { ...db, vehicles } : db;
  return db.source === 'fcl' ? liveDb(base, { now, snap: F?.meta?.snapshot ?? null, km, drivers, notes }) : base;
}

/** When the newest position was taken. */
export const newestFix = (rows: LiveRow[]) => rows.map((r) => r.at || '').sort().pop() || null;
