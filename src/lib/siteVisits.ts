/* When each truck arrived at and left the places FCL's Trip Tracker has dates for, from live GPS: the 34
   sites (lib/sites), the border posts, Whisky, Lubumbashi and the HQ yard. One visit per stay. The poller
   (server/trakzee/poll.ts) keeps them in the table site_visits, because GPS points are deleted after 14 days
   and a round trip takes 44 or more. Pure: the same code runs in the poller and over stored points. */
import { kmBetween, siteAt, siteById } from './sites';

/** A place a visit is kept for. ids: a site's id (lib/sites), 'yard', or one of these. Placed from where FCL's
    trucks stood in the groups' and the tracker's days there (18 Dec 2026 to 1 Jan 2027). The sheet's 114 is
    the Zambian side of the Kasumbalesa / Sakania border and 200 the DRC side. */
export const POSTS: { id: string; name: string; lat: number; lng: number; km: number }[] = [
  // 13 km: the queue on the Tanzanian side stands at -9.24, 32.84
  { id: 'tunduma', name: 'Tunduma', lat: -9.3, lng: 32.7736, km: 13 },
  { id: 'nakonde', name: 'Nakonde', lat: -9.3314, lng: 32.7617, km: 10 },
  { id: 'kas', name: 'Kasumbalesa', lat: -12.27, lng: 27.8, km: 7 },
  { id: 'sak114', name: 'Sakania 114 (Zambian side)', lat: -12.8565, lng: 28.5458, km: 4 },
  { id: 'sak200', name: 'Sakania 200 (DRC side)', lat: -12.7495, lng: 28.5664, km: 7 },
  { id: 'whisky', name: 'Whisky', lat: -12.1798, lng: 27.7798, km: 3 },
  { id: 'lubumbashi', name: 'Lubumbashi', lat: -11.66, lng: 27.48, km: 10 },
];

export interface Visit {
  plate: string; place: string;
  /** First and last GPS point there (ISO). */
  arrived: string; seen: string;
  /** First point away from it; null while the truck is there. */
  left: string | null;
  /** Longest time it stood still there, in minutes: a truck passing on the road is not a stop. */
  still: number;
  /** When the current standstill began (working value). */
  stopAt: string | null;
  /** The truck was already there at its first stored GPS point: when it arrived is not known. */
  early?: boolean;
}
export interface Point { at: string; lat: number; lng: number; speed: number | null }

/** The border line at Kasumbalesa: 114 is south of it, 200 north. A truck changes side once it is this far over. */
const KAS_LAT = -12.267, KAS_OVER = 0.002;
const PLACE_NAMES: Record<string, string> = { yard: 'HQ yard', kas114: 'Kasumbalesa 114 (Zambian side)', kas200: 'Kasumbalesa 200 (DRC side)' };
export const placeName = (id: string) => PLACE_NAMES[id] || siteById(id)?.name || POSTS.find((p) => p.id === id)?.name || id;

/** Standing this long at a site is a visit for loading or offloading. */
export const STOP_MIN = 30;
/** Away this long ends a visit; shorter (a GPS gap, a trip round the gate) and it goes on. */
const AWAY_MIN = 90;

/** Where a point is: in the yard, at a site, else at a border post or Lubumbashi. */
export function placeIdAt(lat: number, lng: number, inYard: boolean, was: string | null): string | null {
  if (inYard) return 'yard';
  const s = siteAt(lat, lng, was);
  if (s) return s.id;
  const near = POSTS.map((p) => ({ p, d: kmBetween(lat, lng, p.lat, p.lng) })).filter((x) => x.d <= x.p.km).sort((a, b) => a.d - b.d)[0];
  if (near?.p.id !== 'kas') return near ? near.p.id : null;
  const line = KAS_LAT + (was === 'kas114' ? KAS_OVER : was === 'kas200' ? -KAS_OVER : 0);
  return lat > line ? 'kas200' : 'kas114';
}

const min = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 60e3;

/** One GPS point of a truck, after its last visit `v` (open or ended; `first`: its first stored point).
    Returns the visits that changed. */
export function visitStep(v: Visit | null, plate: string, q: Point, place: string | null, first = false): Visit[] {
  const still = (q.speed ?? 0) <= 3;
  if (v && !v.left && v.place === place) {
    const n: Visit = { ...v, seen: q.at, stopAt: still ? v.stopAt || q.at : null };
    if (n.stopAt) n.still = Math.max(v.still, Math.round(min(n.stopAt, q.at)));
    return [n];
  }
  const out: Visit[] = [];
  if (v && !v.left) out.push({ ...v, left: q.at, stopAt: null });
  if (place) {
    // back within AWAY_MIN of leaving: the same visit goes on
    if (v && v.left && v.place === place && min(v.left, q.at) < AWAY_MIN) return [{ ...v, left: null, seen: q.at, stopAt: still ? q.at : null }];
    out.push({ plate, place, arrived: q.at, seen: q.at, left: null, still: 0, stopAt: still ? q.at : null, ...(first ? { early: true } : {}) });
  }
  return out;
}

/** The visits in a truck's stored points, oldest first. */
export function visitsOf(plate: string, pts: Point[], inYard: (lat: number, lng: number) => boolean): Visit[] {
  const all: Visit[] = [];
  let cur: Visit | null = null;
  for (const q of pts) {
    const place = placeIdAt(q.lat, q.lng, inYard(q.lat, q.lng), cur && !cur.left ? cur.place : null);
    for (const n of visitStep(cur, plate, q, place, q === pts[0])) {
      const i = all.findIndex((x) => x.place === n.place && x.arrived === n.arrived);
      if (i < 0) all.push(n); else all[i] = n;
      cur = n;
    }
  }
  return all;
}
