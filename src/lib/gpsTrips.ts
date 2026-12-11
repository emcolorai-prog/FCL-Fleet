/* Trips from live GPS (Hassan, 11 Dec): a trip ticket opens by itself when a truck leaves the HQ yard,
   and each stage is dated as the truck reaches it on FCL's corridor, Dar → Tunduma / Nakonde →
   Kasumbalesa → offloading town → back → Dar. Staff only add the customer and the load.
   Shared by the GPS poller on the server (server/trakzee/poll.ts, every 2 minutes) and the replay of
   past GPS points. No browser or database code here.

   What GPS can date: leaving Dar, Tunduma, Nakonde, leaving Nakonde, Kasumbalesa in / out, the
   offloading town, the turn for home, Lubumbashi, Kasumbalesa / Nakonde / Tunduma on the way back,
   Dar, back in the yard. Stages with no geofence (Whisky, the two Kasumbalesa sides, POD, backload
   loading, escort) stay undated, and the ticket folds them into the stage before, as it does for the
   tracking report. */
import { FCLMAP } from '../data/buildFcl';

export interface Pos { lat: number; lng: number }
/** Where a truck is on the corridor, for trips (zoneOf). Border ids: tun, nak (Tunduma / Nakonde sides),
    kas (Kasumbalesa post), sak (Sakania / Mokambo post). */
export interface At { kind: 'yard' | 'border' | 'town'; name: string; id: string }

export interface GpsTrip {
  /** When it left the yard (ISO). */
  opened: string;
  /** Stage key (lib/tickets STAGE_DEFS) → when the truck reached it (ISO). */
  stages: Record<string, string>;
  leg: 'Going' | 'Return';
  /** Left the Dar es Salaam area (60 km out): the trip clock runs. */
  left: boolean;
  /** Furthest offloading town reached on the way out (corridor order), when, and how long it stayed. */
  far: number; farAt: string | null; dest: string;
  /** Offloading town the truck is in now, since when (a stop of DWELL_H hours there is offloading). */
  stayId: string; stayAt: string | null;
  closed: string | null;
}
export type Step = { trip: GpsTrip | null; changed: boolean; opened?: GpsTrip; closed?: GpsTrip; cancelled?: GpsTrip };

/** Corridor order of the towns (FCLMAP.LATLNG is listed Dar → Kolwezi). */
const TOWNS = Object.keys(FCLMAP.LATLNG as Record<string, unknown>);
const IDX: Record<string, number> = Object.fromEntries(TOWNS.map((k, i) => [k, i]));
/** Towns a truck offloads in (Zambia: Ndola; DRC: Lubumbashi, Likasi, Fungurume, Kolwezi). */
const DEST = new Set(['ndo', 'lub', 'lik', 'fun', 'kol']);
const DAR = (FCLMAP.LATLNG as Record<string, [string, number, number]>).dar;
const LEFT_KM = 60;
const DWELL_H = 6;

const km = (a: Pos, b: Pos) => {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};
const fromDar = (p: Pos) => km(p, { lat: DAR[1], lng: DAR[2] });

/* Border posts. FCL's geofences for them (fcl_snapshot 'geofences') are 26 km circles: Tunduma and Nakonde
   overlap almost fully, and the "Kasumbalesa/Sakania" one sits on Sakania / Mokambo and takes in Ndola.
   Trips use tighter zones: the Tunduma / Nakonde area (the side is the nearer centre), and each DRC post. */
const POSTS: { id: string; name: string; lat: number; lng: number; r: number }[] = [
  { id: 'tun', name: 'Tunduma', lat: -9.3, lng: 32.7736, r: 10 },
  { id: 'nak', name: 'Nakonde', lat: -9.3314, lng: 32.7617, r: 10 },
  { id: 'kas', name: 'Kasumbalesa', lat: -12.27, lng: 27.8, r: 8 },
  { id: 'sak', name: 'Sakania / Mokambo', lat: -12.7495, lng: 28.5664, r: 8 },
];
const ENTER_KM = 6, LEAVE_KM = 10;
/** Where the truck is, for trips: the HQ yard (from its geofence), a border post, or a corridor town
    (entered within 6 km, left beyond 10 km, so GPS jitter at the edge does not flip it). */
export function zoneOf(pos: Pos, inYard: boolean, was: At | null): At | null {
  if (inYard) return { kind: 'yard', name: 'HQ yard', id: 'hq' };
  const posts = POSTS.map((p) => ({ p, d: km(pos, p) })).filter((x) => x.d <= x.p.r).sort((a, b) => a.d - b.d);
  if (posts.length) return { kind: 'border', name: posts[0].p.name, id: posts[0].p.id };
  let best: At | null = null, bd = Infinity;
  for (const [id, [name, lat, lng]] of Object.entries(FCLMAP.LATLNG as Record<string, [string, number, number]>)) {
    if (id === 'tun' || id === 'kas') continue; // the border posts above
    const d = km(pos, { lat, lng });
    if (d <= (was?.kind === 'town' && was.id === id ? LEAVE_KM : ENTER_KM) && d < bd) { bd = d; best = { kind: 'town', name, id }; }
  }
  return best;
}
/** Corridor position of a place: towns by order, Tunduma / Nakonde with Tunduma, Kasumbalesa with its town. */
const idxOf = (p: At | null): number | null => {
  if (!p) return null;
  if (p.kind === 'yard') return 0;
  if (p.kind === 'border') return p.id === 'kas' || p.id === 'sak' ? IDX.kas : IDX.tun;
  return IDX[p.id] ?? null;
};
const is = (p: At | null, kind: At['kind'], re: RegExp) => !!p && p.kind === kind && re.test(p.id);
const TZ_ZM = /^(tun|nak)$/, DRC = /^(kas|sak)$/;
const same = (a: At | null, b: At | null) => (a?.kind ?? '') + (a?.id ?? '') === (b?.kind ?? '') + (b?.id ?? '');

const fresh = (at: string): GpsTrip => ({ opened: at, stages: { DAR_LOAD: at }, leg: 'Going', left: false, far: -1, farAt: null, dest: '', stayId: '', stayAt: null, closed: null });

/** One poll for one truck: its open GPS trip (or none), where it was and is, when, and where exactly.
    Returns the trip after this poll and what happened to it. Never dates a stage twice. */
export function advance(trip: GpsTrip | null, was: At | null, here: At | null, at: string, pos: Pos): Step {
  const out: Step = { trip, changed: false };
  const set = (t: GpsTrip, key: string, when = at) => { if (!t.stages[key]) { t.stages[key] = when; out.changed = true; } };

  // back in the yard: a trip that never left Dar was a local move (fuel, port, parking): it is dropped
  if (here?.kind === 'yard' && was?.kind !== 'yard' && trip) {
    if (!trip.left) return { trip: null, changed: true, cancelled: trip };
    set(trip, 'DAR_END');
    trip.closed = at;
    return { trip: null, changed: true, closed: trip };
  }
  // out of the yard: a new trip (one still waiting in Dar carries on)
  if (was?.kind === 'yard' && here?.kind !== 'yard') {
    if (!trip) { const t = fresh(at); return { trip: t, changed: true, opened: t }; }
    if (trip.left) { trip.closed = at; const t = fresh(at); return { trip: t, changed: true, opened: t, closed: trip }; }
  }
  if (!trip) return out;
  const t = trip;
  const i = idxOf(here);
  const far = fromDar(pos);

  // back in Dar after the return, and gone again without passing the yard: the next trip has started
  if (t.leg === 'Return' && t.stages.DAR_END && far > LEFT_KM) {
    t.closed = at;
    const n = fresh(t.stages.DAR_END); n.left = true; n.stages.DRV_TUN = at;
    return { trip: n, changed: true, opened: n, closed: t };
  }
  // the trip clock starts once the truck is 60 km out of Dar
  if (!t.left && far > LEFT_KM) { t.left = true; set(t, 'DRV_TUN'); }
  if (!t.left) return out;

  const enter = (re: RegExp) => is(here, 'border', re) && !same(was, here);
  /** Left a border area (not just moved from one side to the other). */
  const leave = (re: RegExp) => is(was, 'border', re) && !is(here, 'border', re);

  if (t.leg === 'Going') {
    if (enter(/^tun$/)) set(t, 'TUN_G');
    if (enter(/^nak$/)) set(t, 'NAK_G');
    if (leave(TZ_ZM)) set(t, 'DRV_KAS');
    if (enter(DRC)) set(t, 'KLZ_G');
    if (leave(DRC)) set(t, 'DRV_MINE');

    // offloading town: the furthest one reached; a stop there of DWELL_H hours is offloading
    if (here?.kind === 'town' && DEST.has(here.id)) {
      if (i! > t.far) { t.far = i!; t.farAt = at; t.dest = here.name; out.changed = true; }
      if (t.stayId !== here.id) { t.stayId = here.id; t.stayAt = at; out.changed = true; }
      else if (t.stayAt && Date.parse(at) - Date.parse(t.stayAt) >= DWELL_H * 36e5 && IDX[here.id] === t.far && t.stages.MINE_OFF !== t.stayAt) {
        t.stages.MINE_OFF = t.stayAt; t.dest = here.name; out.changed = true;
      }
    } else if (t.stayId) { t.stayId = ''; t.stayAt = null; out.changed = true; }

    // the turn for home: a place nearer Dar than the furthest offloading town
    if (t.far >= 0 && i != null && i < t.far && !same(was, here)) {
      if (!t.stages.MINE_OFF || Date.parse(t.stages.MINE_OFF) < Date.parse(t.farAt!)) t.stages.MINE_OFF = t.farAt!;
      t.leg = 'Return'; out.changed = true;
    } else return out;
  }

  // the way back
  if (here?.kind === 'town' && here.id === 'lub' && t.far > IDX.lub) set(t, 'LUB_R');
  if (enter(DRC)) set(t, 'KLD_R');
  if (leave(DRC)) set(t, 'DRV_NAK');
  if (enter(/^nak$/)) set(t, 'NAK_R');
  if (enter(/^tun$/)) set(t, 'TUN_R');
  if (leave(TZ_ZM) && (t.stages.TUN_R || t.stages.NAK_R)) set(t, 'DRV_DAR');
  if ((here?.kind === 'town' && here.id === 'dar') || (far <= LEFT_KM && (t.stages.TUN_R || t.stages.NAK_R || t.stages.DRV_DAR))) set(t, 'DAR_END');
  return out;
}

/** How the trip reads in the trip list. */
export function tripStatus(t: GpsTrip, here: At | null): { status: string; stage: number } {
  if (t.closed) return { status: 'Delivered', stage: 4 };
  if (!t.left) return { status: 'Loading', stage: 1 };
  if (here?.kind === 'border') return { status: 'At border', stage: 3 };
  if (t.leg === 'Return') return { status: 'Returning', stage: 3 };
  if (t.stages.MINE_OFF) return { status: 'At destination', stage: 3 };
  return { status: 'In transit', stage: 2 };
}

/** The trip's record id: one per truck and yard exit. */
export const gpsTripId = (plate: string, opened: string) => 'GPS-' + plate.replace(/\s/g, '') + '-' + opened.slice(0, 16).replace(/[-:T]/g, '');
export const GPS_SOURCE = 'GPS (Trakzee)';

/** The trip as a record of the trips table (kept fields: customer, cargo, driver and anything staff added). */
export function tripRecord(plate: string, g: GpsTrip, here: At | null, at: string, old: Record<string, unknown> | null): Record<string, unknown> {
  const { status, stage } = tripStatus(g, here);
  return {
    driverId: '', driver: '', customer: '', cargo: '', weight: null, deadline: null, day: null, health: null, late: 0, revenue: null, tstatus: null, why: '', trailer: null,
    ...(old || {}),
    id: (old?.id as string) || gpsTripId(plate, g.opened), plate, source: GPS_SOURCE, tripNo: 'GPS',
    created: g.opened, status, stage, statusAt: at, delivered: g.closed, direction: g.leg,
    route: 'Dar es Salaam – ' + (g.dest || 'offloading point'), near: here?.name || '',
    progress: g.closed ? 1 : g.leg === 'Return' ? 0.6 : g.stages.MINE_OFF ? 0.5 : g.left ? 0.15 : 0.02,
    gps: g,
  };
}
