/* Live GPS events in the app: the server records them (server/trakzee/places.ts) as notifications
   (mod 'gps') and yard gate-log rows, and keeps the trips GPS opens (lib/gpsTrips: a trip opens by
   itself when a truck leaves the yard). Here they are brought into the open workspace. */
import { fromRow } from '../data/schema';
import type { GateEvent, Notification, Trip } from '../data/types';
import { GPS_SOURCE } from '../lib/gpsTrips';
import { supabase } from '../lib/supabase';
import { replaceWorkspace, useStore } from '../store/store';

/** Reads the GPS events of the last 3 days and adds the new ones to the workspace (not written back). */
export async function syncGpsEvents() {
  if (!supabase) return;
  const since = new Date(Date.now() - 3 * 864e5).toISOString();
  const [n, g, tr, rep] = await Promise.all([
    supabase.from('notifications').select('*').eq('mod', 'gps').gte('time', since).order('time', { ascending: false }).limit(300),
    supabase.from('gate_log').select('*').eq('reason', 'GPS (Trakzee)').gte('time', since).order('time', { ascending: false }).limit(300),
    supabase.from('trips').select('*').eq('source', GPS_SOURCE).order('created', { ascending: false }).limit(500),
    // report trips live GPS carries on (stages dated, ended when back in Dar): the ones changed lately
    supabase.from('trips').select('*').like('source', 'Tracking report%').gte('updated_at', since).order('updated_at', { ascending: false }).limit(500),
  ]);
  const s = useStore.getState();
  const haveN = new Set(s.db.notifications.map((x) => x.id)), haveG = new Set(s.db.gateLog.map((x) => x.id));
  const addN = (n.data || []).map((r) => fromRow('notifications', r) as unknown as Notification).filter((x) => !haveN.has(x.id));
  const addG = (g.data || []).map((r) => fromRow('gateLog', r) as unknown as GateEvent).filter((x) => !haveG.has(x.id));
  // GPS trips: the server's copy replaces this one (its stages move every poll), unless it is the same
  // version; a GPS trip the server dropped (a short move that never left Dar) goes too
  const fromServer = (tr.data || []).map((r) => fromRow('trips', r) as unknown as Trip);
  const byId = new Map(s.db.trips.map((t) => [t.id, t]));
  const changed = fromServer.filter((t) => { const o = byId.get(t.id); return !o || o.statusAt !== t.statusAt || o.customer !== t.customer || o.cargo !== t.cargo || o.status !== t.status; });
  // a report trip the server moved on: its stored copy replaces this one (the live pass works out its day again)
  (rep.data || []).map((r) => fromRow('trips', r) as unknown as Trip).forEach((t) => {
    const o = byId.get(t.id);
    if (o && ((o as Trip & { gpsLive?: { at?: string } }).gpsLive?.at !== (t as Trip & { gpsLive?: { at?: string } }).gpsLive?.at || o.status !== t.status)) changed.push(t);
  });
  const live = new Set(fromServer.map((t) => t.id));
  const gone = tr.data ? s.db.trips.filter((t) => (t as Trip & { source?: string }).source === GPS_SOURCE && !live.has(t.id)) : [];
  if (addN.length || addG.length || changed.length || gone.length) {
    const desc = <T extends { time: string }>(a: T[]) => a.sort((x, y) => (x.time < y.time ? 1 : -1));
    const ch = new Map(changed.map((t) => [t.id, t])), drop = new Set(gone.map((t) => t.id));
    const trips = [...changed.filter((t) => !byId.has(t.id)), ...s.db.trips.filter((t) => !drop.has(t.id)).map((t) => ch.get(t.id) || t)];
    replaceWorkspace({ ...s.db, notifications: desc([...addN, ...s.db.notifications]), gateLog: desc([...addG, ...s.db.gateLog]), trips }, s.F);
  }
}
