/* Where a truck is, for live GPS events: inside one of FCL's geofences (HQ yard, border posts) or near
   a town on the Dar es Salaam – Kolwezi corridor. Comparing a truck's place before and after a poll
   gives the events: left / back in the yard, arrived at / left a border, arrived at a town, passed a
   checkpoint town. A town is entered within ENTER_KM and only left beyond LEAVE_KM, so GPS jitter at
   the edge does not make a stream of events. */
import { FCLMAP } from '../../src/data/buildFcl';

export interface Fence { name: string; type: string; poly: [number, number][] }
export interface Place { kind: 'yard' | 'border' | 'town'; name: string; id: string }

const ENTER_KM = 6, LEAVE_KM = 10;
/** Towns where a truck "arrives" (loading, offloading, home). Every other town is a checkpoint. */
export const ARRIVAL_TOWNS = ['dar', 'ndo', 'lub', 'lik', 'fun', 'kol'];

const kmTo = (lat: number, lng: number, tLat: number, tLng: number) => Math.hypot(tLat - lat, (tLng - lng) * Math.cos((lat * Math.PI) / 180)) * 111;

/** Point in polygon; FCL's geofence points are [lng, lat]. */
export function inside(lat: number, lng: number, poly: [number, number][]) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

export function placeOf(lat: number, lng: number, fences: Fence[], was: Place | null = null): Place | null {
  const f = fences.find((x) => Array.isArray(x.poly) && x.poly.length > 2 && inside(lat, lng, x.poly));
  if (f) return { kind: f.type === 'yard' ? 'yard' : 'border', name: f.type === 'yard' ? 'HQ yard' : f.name, id: f.name };
  let best: Place | null = null, bd = Infinity;
  for (const [id, [name, tLat, tLng]] of Object.entries(FCLMAP.LATLNG as Record<string, [string, number, number]>)) {
    const d = kmTo(lat, lng, tLat, tLng);
    const limit = was && was.kind === 'town' && was.id === id ? LEAVE_KM : ENTER_KM;
    if (d <= limit && d < bd) { bd = d; best = { kind: 'town', name, id }; }
  }
  return best;
}

export interface GpsEvent { kind: 'yard_exit' | 'yard_entry' | 'border_in' | 'border_out' | 'arrived' | 'checkpoint'; place: Place; title: string; unread: boolean }

/** The events between a truck's place before and after. */
export function eventsBetween(plate: string, was: Place | null, now: Place | null): GpsEvent[] {
  if ((was?.kind ?? '') + (was?.id ?? '') === (now?.kind ?? '') + (now?.id ?? '')) return [];
  const out: GpsEvent[] = [];
  if (was?.kind === 'yard') out.push({ kind: 'yard_exit', place: was, title: plate + ' left the yard', unread: true });
  if (was?.kind === 'border') out.push({ kind: 'border_out', place: was, title: plate + ' left ' + was.name + ' border', unread: false });
  if (now?.kind === 'yard') out.push({ kind: 'yard_entry', place: now, title: plate + ' is back in the yard', unread: true });
  if (now?.kind === 'border') out.push({ kind: 'border_in', place: now, title: plate + ' arrived at ' + now.name + ' border', unread: true });
  // Leaving the yard puts a truck in Dar es Salaam at once: that is not an arrival.
  if (now?.kind === 'town' && was?.kind !== 'yard') {
    out.push(ARRIVAL_TOWNS.includes(now.id)
      ? { kind: 'arrived', place: now, title: plate + ' arrived at ' + now.name, unread: true }
      : { kind: 'checkpoint', place: now, title: plate + ' passed ' + now.name, unread: false });
  }
  return out;
}
