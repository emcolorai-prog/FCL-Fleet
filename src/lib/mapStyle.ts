/* How the live map shows a truck and its route: status colours, route speed bands, direction, stops.
   Plain functions (no Leaflet, no React), so the app's Live map (components/map/LiveMap) and the
   WhatsApp map snapshot (server/fleet-chat/mapImage) draw a truck the same way. */
import type { Vehicle } from '../data/types';

/** Map status colours, one clearly different colour each (same scheme as the Mighty / Yektin GPS map FCL is used to). */
export const MAP_COLORS: Record<string, string> = { Moving: '#22C55E', Stopped: '#EF4444', Loading: '#EAB308', 'At border': '#8B5CF6', Workshop: '#F97316', Breakdown: '#3B82F6', 'GPS silent': '#9CA3AF' };
export function mapStatus(v: Vehicle) {
  return v.status === 'Workshop' ? 'Workshop' : v.status === 'Breakdown' ? 'Breakdown' : v.gps !== 'Online' ? 'GPS silent' : v.status === 'At border' ? 'At border' : (v.speed || 0) > 5 ? 'Moving' : v.status === 'Loading' ? 'Loading' : 'Stopped';
}

/** One point of the last-24 h route: [lat, lng, km/h, minutes since the epoch]. */
export type TrailPt = [number, number, number?, number?];
/** Route speed bands, as on the map legend. */
export const SPEED_BANDS: [number, string, string][] = [[80, '#12B76A', '>80 km/h'], [40, '#84CC16', '40–80 km/h'], [10, '#FDB022', '10–40 km/h'], [-1, '#98A2B3', '<10 km/h']];
export const speedColor = (sp: number | undefined) => (sp == null ? '#F76707' : SPEED_BANDS.find((b) => sp > b[0])![1]);
export const clock = (min: number | undefined) => (min == null ? '' : new Date(min * 6e4).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dar_es_Salaam' }));
export const bearing = (a: TrailPt, b: TrailPt) => {
  const r = Math.PI / 180, y = Math.sin((b[1] - a[1]) * r) * Math.cos(b[0] * r);
  const x = Math.cos(a[0] * r) * Math.sin(b[0] * r) - Math.sin(a[0] * r) * Math.cos(b[0] * r) * Math.cos((b[1] - a[1]) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
};
/** Distance in km between two points (haversine). */
export const kmBetween = (a: TrailPt, b: TrailPt) => {
  const r = Math.PI / 180, dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
};
/** A stretch's speed: its average (distance ÷ time between the two GPS points), or the GPS reading at the
    point when that is higher or the time is unknown. */
export const segSpeed = (a: TrailPt, b: TrailPt) => {
  const h = a[3] != null && b[3] != null ? (b[3] - a[3]) / 60 : 0;
  return Math.min(140, Math.round(Math.max(h > 0 ? kmBetween(a, b) / h : 0, b[2] ?? 0)));
};
/** Stops on a route: runs of points under 10 km/h lasting 30 min or more. */
export function routeStops(trail: TrailPt[]) {
  const out: { i: number; from: number; to: number }[] = [];
  let s = -1;
  trail.forEach((p, i) => {
    const slow = (p[2] ?? 99) < 10;
    if (slow && s < 0) s = i;
    if ((!slow || i === trail.length - 1) && s >= 0) {
      const e = slow ? i : i - 1;
      if ((trail[e][3] ?? 0) - (trail[s][3] ?? 0) >= 30) out.push({ i: Math.round((s + e) / 2), from: trail[s][3]!, to: trail[e][3]! });
      s = -1;
    }
  });
  return out;
}
