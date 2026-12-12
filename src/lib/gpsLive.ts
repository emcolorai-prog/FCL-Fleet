/* Live GPS in the app (Supabase mode). The server writes Trakzee positions to gps_live every 2 minutes
   (server/trakzee/poll.ts); here they are read and put on the trucks: position, speed, last fix,
   Online/Offline, nearest town, yard and border (from FCL's geofences). While the app is open it also
   asks the server to poll, so positions stay fresh even if the scheduled job is not running.
   Nothing here is written back: the trucks are replaced quietly (replaceWorkspace). */
import { setRefTime } from './format';
import { newestFix, readLive, readNotes, withLive } from './liveApply';
import type { TruckNote } from './truckNotes';
import { supabase } from './supabase';
import { replaceWorkspace, setUi, useStore } from '../store/store';

export type { LiveMeta, LiveRow } from './liveApply';
export { applyLive } from './liveApply';

const EVERY = 120e3;

/* The WhatsApp group notes per truck, read again every 5 minutes. */
let waNotes: { at: number; by: Map<string, TruckNote[]> } | null = null;
async function liveNotes(F: Parameters<typeof readNotes>[1] | null): Promise<Map<string, TruckNote[]> | undefined> {
  if (!F) return undefined;
  if (waNotes && Date.now() - waNotes.at < 5 * 60e3) return waNotes.by;
  const by = await readNotes(supabase!, F);
  waNotes = { at: Date.now(), by };
  return by;
}

/** Reads gps_live and puts it on the trucks, then works out everything that is counted from today
    (lib/liveApply). Returns false when there is no live data (yet). */
export async function refreshLive(): Promise<boolean> {
  const L = await readLive(supabase!);
  const { rows, meta } = L;
  if (!rows.length) return false;
  setRefTime(null); // live data: "x min ago" counts from the real time, not the 3 Dec export
  // the trips the server keeps up to date (GPS trips, report trips GPS carries on) first
  await import('../actions/gpsEvents').then((m) => m.syncGpsEvents()).catch((e) => console.warn('GPS events', e));
  const notes = await liveNotes(useStore.getState().F).catch((e) => { console.warn('WhatsApp notes', e); return waNotes?.by; });
  const s = useStore.getState();
  const next = withLive(s.db, s.F, L, notes);
  if (next !== s.db) replaceWorkspace(next, s.F);
  setUi({ gpsLive: { at: meta?.at || rows[0].updated_at, newest: newestFix(rows), trucks: rows.length, ok: meta?.ok !== false, error: meta?.error } });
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
