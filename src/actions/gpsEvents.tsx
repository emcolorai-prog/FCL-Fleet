/* Live GPS events in the app: the server records them (server/trakzee/places.ts) as notifications
   (mod 'gps') and yard gate-log rows. Here they are brought into the open workspace, and when a truck
   has left the yard, one person is asked which trip it is on. */
import { Icon } from '../components/ui';
import { openForm } from '../components/overlays/Overlays';
import { toast } from '../components/overlays/toast';
import { fromRow } from '../data/schema';
import type { GateEvent, Notification, Trip } from '../data/types';
import { ago, time } from '../lib/format';
import { supabase } from '../lib/supabase';
import { log, replaceWorkspace, update, useStore } from '../store/store';
import { newTrip } from './admin';
import { setTripStage } from './trips';

const ASKED = 'fcl.gps.askedYardExit';
const OPEN = ['Scheduled', 'Loading', 'In transit', 'At border'];
const asked = (): string[] => { try { return JSON.parse(localStorage.getItem(ASKED) || '[]'); } catch { return []; } };
const markAsked = (id: string) => { try { localStorage.setItem(ASKED, JSON.stringify([id, ...asked()].slice(0, 300))); } catch { /* private mode */ } };

/** Reads the GPS events of the last 3 days and adds the new ones to the workspace (not written back). */
export async function syncGpsEvents() {
  if (!supabase) return;
  const since = new Date(Date.now() - 3 * 864e5).toISOString();
  const [n, g] = await Promise.all([
    supabase.from('notifications').select('*').eq('mod', 'gps').gte('time', since).order('time', { ascending: false }).limit(300),
    supabase.from('gate_log').select('*').eq('reason', 'GPS (Trakzee)').gte('time', since).order('time', { ascending: false }).limit(300),
  ]);
  const s = useStore.getState();
  const haveN = new Set(s.db.notifications.map((x) => x.id)), haveG = new Set(s.db.gateLog.map((x) => x.id));
  const addN = (n.data || []).map((r) => fromRow('notifications', r) as unknown as Notification).filter((x) => !haveN.has(x.id));
  const addG = (g.data || []).map((r) => fromRow('gateLog', r) as unknown as GateEvent).filter((x) => !haveG.has(x.id));
  if (addN.length || addG.length) {
    const desc = <T extends { time: string }>(a: T[]) => a.sort((x, y) => (x.time < y.time ? 1 : -1));
    replaceWorkspace({ ...s.db, notifications: desc([...addN, ...s.db.notifications]), gateLog: desc([...addG, ...s.db.gateLog]) }, s.F);
  }
  askYardExits();
}

/** One pop-up at a time: the newest yard exit of the last 12 h nobody has answered on this device. */
function askYardExits() {
  const d = useStore.getState().db;
  const done = asked();
  const e = d.notifications.find((x) => x.mod === 'gps' && x.kind === 'yard_exit' && !x.resolved && !done.includes(x.id) && Date.now() - Date.parse(x.time) < 12 * 3600e3);
  if (!e || document.querySelector('.modal')) return;
  markAsked(e.id);
  const plate = String(e.plate);
  const trips = d.trips.filter((t) => t.plate === plate && OPEN.includes(t.status));
  const NEW = '__new', NONE = '__none';
  openForm({
    title: plate + ' left the yard', icon: 'truck',
    sub: <><Icon name="clock" size={13} /> {time(e.time)} · {ago(e.time)}{e.text ? ' · ' + String(e.text).replace(/^Trakzee GPS · /, '') : ''}</>,
    fields: [{
      name: 'trip', label: 'Which trip is it on?', type: 'select', full: true, value: trips[0]?.id ?? NEW,
      options: [
        ...trips.map((t: Trip) => ({ value: t.id, label: t.id + ' · ' + (t.route || t.customer || '') })),
        { value: NEW, label: 'New trip ticket' },
        { value: NONE, label: 'Not a trip (workshop, test drive, errand)' },
      ],
    }],
    submit: 'Save',
    onSubmit: (x) => {
      const resolve = (note: string) => update((dd) => { const n = dd.notifications.find((k) => k.id === e.id); if (n) { n.resolved = true; n.read = true; n.answer = note; } log(dd, 'Yard exit · ' + note, plate); });
      if (x.trip === NONE) { resolve('not a trip'); return; }
      if (x.trip === NEW) { resolve('new trip'); setTimeout(() => newTrip({ plate }), 50); return; }
      update((dd) => {
        const t = dd.trips.find((k) => k.id === x.trip);
        if (t) { if ((t.stage ?? 0) < 2) setTripStage(dd, t, 2); t.departedYard = e.time; }
        const n = dd.notifications.find((k) => k.id === e.id); if (n) { n.resolved = true; n.read = true; n.answer = String(x.trip); }
        log(dd, 'Departed yard (GPS)', x.trip + ' · ' + plate);
      }, 'Trip ' + x.trip + ' marked as departed', plate);
    },
  });
  toast(plate + ' left the yard', 'Pick the trip it is on', 'info');
}
