/* Report rows from live GPS (gps_track), in the same shapes as the FCL export's GPS history
   (src/pages/reports/data.ts GpsDay / GeoVisit), so the Reports calculations and Excel books work on
   days after the export. The same rules as tools/build-fcl-data.cjs: km from point to point (jumps over
   140 km/h ignored), motion time, top speed, overspeed runs from 80 km/h, night driving from 18:00,
   stops (5–60 min) and parkings (60 min +), and HQ-yard / border visits from FCL's geofences.
   gps_track has no ignition or odometer, so engine hours and odometer stay empty on these days.
   The driver is the one given for the truck now (Trakzee's, else FCL's records). Pure: no I/O. */
import type { FclRaw } from '../data/types';
import type { GeoVisit, GpsDay } from '../pages/reports/data';

export interface TrackPt { plate: string; t: number; lat: number; lng: number; sp: number }

const EAT = 3 * 36e5, DAY = 864e5;
const eatDay = (t: number) => new Date(t + EAT).toISOString().slice(0, 10);
const minOfDay = (t: number) => Math.floor(((t + EAT) % DAY) / 6e4);
const r5 = (x: number) => Math.round(x * 1e5) / 1e5;
const key = (s: string) => { const m = String(s || '').toUpperCase().match(/T\s*(\d{3})\s*([A-Z]{3})/); return m ? 'T' + m[1] + m[2] : String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); };
const hav = (lat1: number, lng1: number, lat2: number, lng2: number) => {
  const r = Math.PI / 180, dLat = (lat2 - lat1) * r, dLng = (lng2 - lng1) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};
/** Point in polygon; FCL's geofence points are [lng, lat]. */
function inPoly(lng: number, lat: number, poly: [number, number][]) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
const title = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).trim();

interface Rep { d: string; s: [number, number, number]; e: [number, number, number]; km: number; mot: number; mx: number; stops: number; parks: number; os: [number, number, number][]; nt: Record<number, [number, number, number, number, number]> }

export interface TrackOut { gpsDays: Record<string, GpsDay[]>; geoVisits: GeoVisit[]; drivers: FclRaw['drivers'] }

/** Day rows (only for days from..to) and zone visits from points sorted by plate, then time. */
export function trackDays(F: FclRaw, pts: TrackPt[], from: string, to: string, truckDrivers: Record<string, [string, string]> = {}): TrackOut {
  const tidOf = new Map<string, string>();
  for (const a of F.assets || []) if (a && a.reg && a.type === 'truck') tidOf.set(key(a.reg), String(a.id));
  const fences = (F.geofences || []) as { name: string; type: string; poly: [number, number][] }[];
  const hq = fences.find((g) => g.type === 'yard' && Array.isArray(g.poly) && g.poly.length > 2);
  const borders = fences.filter((g) => g.type === 'border' && Array.isArray(g.poly) && g.poly.length > 2);

  // drivers: FCL's list, plus any name Trakzee shows that is not in it yet
  const drivers = [...(F.drivers || [])];
  const ix = new Map(drivers.map((d, i) => [String(d?.name || '').toUpperCase().replace(/\s+/g, ' ').trim(), i]));
  const driverOf = (plate: string): number | null => {
    const hit = Object.entries(truckDrivers).find(([p]) => key(p) === key(plate));
    const name = hit ? String(hit[1][0] || '').replace(/\s+/g, ' ').trim().toUpperCase() : '';
    if (!name) return null;
    if (!ix.has(name)) { ix.set(name, drivers.length); drivers.push({ name: title(name) }); }
    return ix.get(name)!;
  };

  const gpsDays: Record<string, GpsDay[]> = {};
  const geoVisits: GeoVisit[] = [];
  let i = 0;
  while (i < pts.length) {
    const plate = pts[i].plate;
    let j = i; while (j < pts.length && pts[j].plate === plate) j++;
    const tid = tidOf.get(key(plate));
    if (tid) one(tid, pts.slice(i, j), driverOf(plate));
    i = j;
  }
  return { gpsDays, geoVisits, drivers };

  function one(tid: string, list: TrackPt[], drv: number | null) {
    let prev: TrackPt | null = null, R: Rep | null = null;
    let osCur: { o: [number, number, number]; t: number } | null = null, still: number | null = null;
    let zn: string | null = null, znSince = 0, znLast = 0, znMov = 0;
    const push = (r: Rep) => {
      if (r.d < from || r.d > to || (r.km < 1 && !r.os.length)) return;
      (gpsDays[tid] = gpsDays[tid] || []).push([r.d, r.s[0], r.s[1], r.s[2], r.e[0], r.e[1], r.e[2], Math.round(r.km), 0, Math.round(r.mot), Math.round(r.mx), null, r.stops, r.parks,
        r.os.map((o) => [o[0], o[1], Math.round(o[2])] as [number, number, number]), Object.values(r.nt).map((n) => [n[0], Math.round(n[1] * 10) / 10, n[2], n[3], Math.round(n[4])] as [number, number, number, number, number]), drv]);
    };
    for (const p of list) {
      const { t, lat, lng } = p; const sp = p.sp || 0;
      if (!isFinite(lat) || !isFinite(lng) || (lat === 0 && lng === 0)) continue;
      const dayK = eatDay(t), mod = minOfDay(t);
      if (!R || R.d !== dayK) { if (R) push(R); R = { d: dayK, s: [mod, r5(lat), r5(lng)], e: [mod, r5(lat), r5(lng)], km: 0, mot: 0, mx: 0, stops: 0, parks: 0, os: [], nt: {} }; osCur = null; }
      R.e = [mod, r5(lat), r5(lng)];
      const spOk = sp <= 140;
      if (spOk && sp > R.mx) R.mx = sp;
      if (prev && t > prev.t) {
        const dtm = Math.min((t - prev.t) / 6e4, 30);
        let dd = hav(prev.lat, prev.lng, lat, lng); if (dd / ((t - prev.t) / 36e5) > 140) dd = 0;
        if (dd > 0.05) R.km += dd;
        const moving = sp > 5 || prev.sp > 5;
        if (moving) R.mot += dtm;
        if (moving && dd > 0.05) { const h = Math.floor(mod / 60); if (h >= 18) { const n = R.nt[h] || (R.nt[h] = [h, 0, mod, mod, 0]); n[1] += dd; n[3] = mod; if (spOk) n[4] = Math.max(n[4], sp); } }
      }
      // overspeed incidents (>= 80 km/h; the report filters by the chosen limit)
      if (spOk && sp >= 80) { if (osCur && t - osCur.t <= 15 * 6e4) { osCur.o[1] = mod; osCur.o[2] = Math.max(osCur.o[2], sp); osCur.t = t; } else { const o: [number, number, number] = [mod, mod, sp]; R.os.push(o); osCur = { o, t }; } } else if (sp < 80) osCur = null;
      // stops (5–60 min stationary) and parking (60 min +)
      if (sp <= 5) { if (still == null) still = t; } else if (still != null) { const len = (t - still) / 6e4; if (len >= 60) R.parks++; else if (len >= 5) R.stops++; still = null; }
      // HQ yard / border visits
      const bn = borders.find((b) => inPoly(lng, lat, b.poly))?.name || null;
      const z = bn || (hq && inPoly(lng, lat, hq.poly) ? 'HQ yard' : null);
      if (z !== zn) { if (zn) geoVisits.push([tid, zn, Math.round(znSince / 6e4), Math.round(znLast / 6e4), Math.round(znMov)]); zn = z; znSince = t; znMov = 0; }
      if (zn) { if (prev && sp > 5) znMov += Math.min((t - prev.t) / 6e4, 30); znLast = t; }
      prev = { ...p, sp };
    }
    if (R) push(R);
    if (zn) geoVisits.push([tid, zn, Math.round(znSince / 6e4), null, Math.round(znMov)]);
  }
}
