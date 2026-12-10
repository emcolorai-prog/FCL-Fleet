/* Real map (Leaflet + OpenStreetMap / satellite tiles) with FCL's live truck positions, geofences,
   border counts and the focused truck's last-24 h GPS trail. Every position is the truck's real
   GPS fix from Trakzee; nothing is projected or drawn by hand. */
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { FCLMAP } from '../../data/buildFcl';
import type { Vehicle } from '../../data/types';
import { ago } from '../../lib/format';
import { MAP_COLORS, mapStatus } from '../../lib/trips';
import { useStore } from '../../store/store';
import { liveTrail } from '../../lib/gpsLive';

export type MapTheme = 'dark' | 'light';
export type MapBase = 'street' | 'satellite';
export interface LiveMapApi { zoomIn(): void; zoomOut(): void; reset(): void; resize(): void; start(): void; latest(): void; fitRoute(): void }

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

/* Esri base maps: dark grey, street and satellite, no key needed. */
const ESRI = (svc: string) => `https://server.arcgisonline.com/ArcGIS/rest/services/${svc}/MapServer/tile/{z}/{y}/{x}`;
const ATTR = 'Powered by <a href="https://www.esri.com" target="_blank" rel="noopener">Esri</a> · Esri, HERE, Garmin, OpenStreetMap contributors';
type Layer = { url: string; max: number; cls?: string; upto?: number };
/* OpenStreetMap standard: colourful road map (trunk roads red/orange, towns, borders) like Google Maps, no key needed. */
const OSM: Layer = { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', max: 19 };
const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';
const ROADS: Layer = { url: ESRI('Reference/World_Transportation'), max: 18 };
/* On the light map the same road layer is tinted dark so highways read clearly at country zoom. */
const ROADS_LIGHT: Layer = { ...ROADS, cls: 'lm-roads', upto: 10 };
const TILES: Record<'dark' | 'light' | 'satellite', { base: Layer; labels: Layer[]; attr: string }> = {
  dark: { base: { url: ESRI('Canvas/World_Dark_Gray_Base'), max: 16 }, labels: [ROADS, { url: ESRI('Canvas/World_Dark_Gray_Reference'), max: 16 }], attr: ATTR },
  light: { base: OSM, labels: [ROADS_LIGHT], attr: OSM_ATTR + ' · roads: Esri' },
  /* imagery: native tiles to z17 only; much of the corridor has none at 18, and waiting for them was the zoom lag */
  satellite: { base: { url: ESRI('World_Imagery'), max: 17 }, labels: [ROADS, { url: ESRI('Reference/World_Boundaries_and_Places'), max: 18 }], attr: 'Imagery &copy; Esri, Maxar, Earthstar Geographics · ' + ATTR },
};
/* Labels off on the light map: plain grey base with just the roads on top. */
const LIGHT_PLAIN: Layer = { url: ESRI('Canvas/World_Light_Gray_Base'), max: 16 };

/** The whole corridor, Dar es Salaam to Kolwezi. */
const CORRIDOR_BOUNDS = L.latLngBounds(Object.values(FCLMAP.LATLNG).map((c) => [c[1], c[2]] as [number, number]));
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

interface Props {
  vehicles: Vehicle[];
  filter: string;
  focus: string | null;
  theme: MapTheme;
  base: MapBase;
  labels: boolean;
  fences: boolean;
  onPick: (plate: string | null) => void;
  height?: number;
  /** Zoom used when the map first opens on the focused truck. */
  focusZoom?: number;
  /** Draw the focused truck's last-24 h route (default on). */
  showTrail?: boolean;
  /** Hide every truck except the focused one. */
  only?: boolean;
  /** Group trucks into count bubbles when zoomed out (default on). */
  cluster?: boolean;
}

export const LiveMap = forwardRef<LiveMapApi, Props>(function LiveMap({ vehicles, filter, focus, theme, base, labels, fences, onPick, height, focusZoom = 11, showTrail = true, only = false, cluster = true }, ref) {
  const [zoom, setZoom] = useState(0);
  const trailRef = useRef<TrailPt[]>([]);
  /** The focused truck's position, for "back to the truck" when it has no route. */
  const posRef = useRef<TrailPt | null>(null);
  const F = useStore((s) => s.F);
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const L_ = useRef<{ tiles: L.LayerGroup; fences: L.LayerGroup; borders: L.LayerGroup; trail: L.LayerGroup; trucks: L.LayerGroup } | null>(null);
  const pick = useRef(onPick);
  pick.current = onPick;
  const lastFocus = useRef<string | null>(null);
  const moved = useRef(false);

  /* create once */
  useEffect(() => {
    if (!el.current) return;
    const m = L.map(el.current, { zoomControl: false, minZoom: 4, maxZoom: 18, worldCopyJump: false, attributionControl: true });
    m.attributionControl.setPrefix(false);
    m.fitBounds(CORRIDOR_BOUNDS, { padding: [30, 30] });
    const g = { tiles: L.layerGroup().addTo(m), fences: L.layerGroup().addTo(m), borders: L.layerGroup().addTo(m), trail: L.layerGroup().addTo(m), trucks: L.layerGroup().addTo(m) };
    L_.current = g;
    const zcls = () => { el.current?.classList.toggle('lm-near', m.getZoom() >= 9); setZoom(m.getZoom()); };
    m.on('zoomend', zcls); zcls();
    m.on('click', () => pick.current(null));
    m.on('movestart', () => { moved.current = true; });
    map.current = m;
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(el.current);
    return () => { ro.disconnect(); m.remove(); map.current = null; L_.current = null; lastFocus.current = null; moved.current = false; };
  }, []);

  useImperativeHandle(ref, () => ({
    zoomIn: () => map.current?.zoomIn(),
    zoomOut: () => map.current?.zoomOut(),
    reset: () => map.current?.flyToBounds(CORRIDOR_BOUNDS, { padding: [30, 30], duration: 0.6 }),
    resize: () => map.current?.invalidateSize(),
    start: () => { const t = trailRef.current; if (t.length) map.current?.flyTo([t[0][0], t[0][1]], Math.max(map.current.getZoom(), 12), { duration: 0.8 }); },
    latest: () => { const t = trailRef.current, p = t.length ? t[t.length - 1] : posRef.current; if (p) map.current?.flyTo([p[0], p[1]], Math.max(map.current.getZoom(), 12), { duration: 0.8 }); },
    fitRoute: () => { const t = trailRef.current; if (t.length > 1) map.current?.flyToBounds(L.latLngBounds(t.map((p) => [p[0], p[1]] as [number, number])), { padding: [60, 60], maxZoom: 13, duration: 0.8 }); },
  }), []);

  /* base map */
  useEffect(() => {
    const g = L_.current; if (!g) return;
    g.tiles.clearLayers();
    const t = TILES[base === 'satellite' ? 'satellite' : theme];
    /* Zoom lag (Hassan, 10 Dec): no tiles are fetched mid-zoom (only for the level the map lands on),
       a wider ring of tiles is kept for panning back, and the base map loads before the label layers. */
    let first = true;
    const add = (l: Layer, attribution?: string) => {
      L.tileLayer(l.url, { maxZoom: l.upto ?? 18, maxNativeZoom: l.max, attribution, className: l.cls, updateWhenZooming: false, keepBuffer: 4, updateWhenIdle: !first }).addTo(g.tiles);
      first = false;
    };
    const plain = base !== 'satellite' && theme === 'light' && !labels;
    add(plain ? LIGHT_PLAIN : t.base, plain ? ATTR : t.attr);
    if (plain) add(ROADS_LIGHT);
    else if (labels) t.labels.forEach((l) => add(l));
    else if (t.labels[0]?.url === ROADS.url) add(t.labels[0]);
    el.current?.classList.toggle('lm-sat', base === 'satellite');
  }, [theme, base, labels]);

  /* geofences (HQ yard, borders) from fcl-ops. Zoomed in, a fence fills the whole screen, so it is
     drawn as a dashed outline with only a faint tint: the ground under it stays visible. */
  const close = zoom >= 12;
  useEffect(() => {
    const g = L_.current; if (!g) return;
    g.fences.clearLayers();
    if (!fences) return;
    (F?.geofences || []).forEach((f: { name: string; type: string; poly: [number, number][] }) => {
      const yard = f.type === 'yard';
      L.polygon(f.poly.map((p) => [p[1], p[0]] as [number, number]), { color: yard ? '#F76707' : '#B692F6', weight: close ? 3 : 2, dashArray: close ? '8 6' : undefined, fillOpacity: close ? 0.04 : yard ? 0.25 : 0.18, interactive: !close })
        .bindTooltip(esc(f.name) + ' · ' + (yard ? 'yard' : 'border') + ' geofence', { sticky: true })
        .addTo(g.fences);
    });
  }, [F, fences, close]);

  /* border counts */
  useEffect(() => {
    const g = L_.current; if (!g) return;
    g.borders.clearLayers();
    const stats = F?.borderStats || {};
    Object.values(FCLMAP.borders).forEach((key) => {
      const fence = (F?.geofences || []).find((f: { name: string }) => f.name === key) as { poly: [number, number][] } | undefined;
      if (!fence) return;
      const lat = fence.poly.reduce((a, p) => a + p[1], 0) / fence.poly.length, lng = fence.poly.reduce((a, p) => a + p[0], 0) / fence.poly.length;
      const n = vehicles.filter((v) => v.border === key).length;
      const s = stats[key] || {};
      L.marker([lat, lng], { icon: L.divIcon({ className: 'lm-border', html: `<span>${n}</span>`, iconSize: [26, 22], iconAnchor: [13, -8] }), keyboard: false })
        .bindTooltip(`<b>${esc(key)} border</b><br>${n} FCL trucks inside now<br>30-day average ${s.avg ? Math.round(s.avg) + ' h' : '—'}`, { direction: 'top' })
        .addTo(g.borders);
    });
  }, [F, vehicles]);

  /* trucks: from zoom 9 up nothing is grouped, so zooming further does not redraw them */
  const cz = Math.min(zoom, 9);
  /* trucks */
  useEffect(() => {
    const g = L_.current; if (!g) return;
    const m = map.current;
    g.trucks.clearLayers();
    const shown = vehicles.filter((v) => v.lat != null && v.lng != null).filter((v) => (only && focus ? v.plate === focus : filter === 'all' || mapStatus(v) === filter));
    const tip = (v: Vehicle) => {
      const s = mapStatus(v), a = F?.assets.find((x: { id: unknown }) => x.id === v.aid), tr = a?.tracker;
      const route = tr?.from || tr?.to ? esc([tr.from, tr.to].filter(Boolean).join(' → ')) : '—';
      const drv = a?.gps?.driver || '—';
      const row = (k: string, val: string) => `<tr><td>${k}</td><td>${val}</td></tr>`;
      return `<div class="lm-tip"><b>${esc(v.plate)}</b><table>${row('Route', route)}${row('Driver', esc(drv))}${row('Speed', (v.speed || 0) + ' km/h')}${row('Daily km', (v.km24 ?? 0) + ' km')}${row('Max speed', (a?.gps?.max24 ?? '—') + ' km/h')}${row('Status', s)}${row('Near', esc(v.near ? v.near.name : '—'))}${row('Last fix', ago(v.lastPing))}</table></div>`;
    };
    const marker = (v: Vehicle) => {
      const s = mapStatus(v), sel = focus === v.plate, moving = (v.speed || 0) > 5;
      const html = `<span class="lm-dot${sel ? ' sel' : ''}${s === 'Breakdown' ? ' alarm' : ''}" style="--c:${MAP_COLORS[s]}"></span><span class="lm-plate">${esc(v.plate)}</span>`;
      L.marker([v.lat!, v.lng!], { icon: L.divIcon({ className: 'lm-truck', html, iconSize: [0, 0] }), zIndexOffset: sel ? 1000 : moving ? 100 : 0, keyboard: true, title: v.plate, alt: v.plate + ' ' + s })
        .bindTooltip(tip(v), { direction: 'top', offset: [0, -10], className: 'lm-tipwrap' })
        .on('click', (e) => { L.DomEvent.stopPropagation(e); pick.current(v.plate); })
        .addTo(g.trucks);
    };
    /* zoomed out: trucks close together on screen become one count bubble, like a fleet overview */
    if (!m || !cluster || cz >= 9 || (only && focus)) { shown.forEach(marker); return; }
    const cells: Record<string, Vehicle[]> = {};
    shown.forEach((v) => {
      if (v.plate === focus) { marker(v); return; }
      const p = m.project([v.lat!, v.lng!], cz);
      (cells[Math.floor(p.x / 48) + ':' + Math.floor(p.y / 48)] ??= []).push(v);
    });
    Object.values(cells).forEach((vs) => {
      if (vs.length < 3) { vs.forEach(marker); return; }
      const lat = vs.reduce((a, v) => a + v.lat!, 0) / vs.length, lng = vs.reduce((a, v) => a + v.lng!, 0) / vs.length;
      const by: Record<string, number> = {};
      vs.forEach((v) => { const s = mapStatus(v); by[s] = (by[s] || 0) + 1; });
      const ring = Object.entries(by).sort((a, b) => b[1] - a[1]);
      let acc = 0;
      const grad = ring.map(([s, n]) => { const a = (acc / vs.length) * 360; acc += n; return `${MAP_COLORS[s]} ${a}deg ${(acc / vs.length) * 360}deg`; }).join(',');
      const size = vs.length >= 10 ? 46 : 38;
      const near = vs.map((v) => v.near?.name).filter(Boolean);
      const place = near.sort((a, b) => near.filter((x) => x === b).length - near.filter((x) => x === a).length)[0];
      L.marker([lat, lng], { icon: L.divIcon({ className: 'lm-cluster', html: `<span style="width:${size}px;height:${size}px;background:conic-gradient(${grad})"><b>${vs.length}</b></span>`, iconSize: [size, size], iconAnchor: [size / 2, size / 2] }), zIndexOffset: 500, keyboard: true, title: vs.length + ' trucks', alt: vs.length + ' trucks' })
        .bindTooltip(`<b>${vs.length} trucks</b>${place ? ' · near ' + esc(place) : ''}<br>${ring.map(([s, n]) => `<i class="lm-sw" style="background:${MAP_COLORS[s]}"></i>${n} ${s.toLowerCase()}`).join('<br>')}<br><span class="lm-hint">Click to zoom in</span>`, { direction: 'top', offset: [0, -size / 2] })
        .on('click', (e) => { L.DomEvent.stopPropagation(e); m.flyToBounds(L.latLngBounds(vs.map((v) => [v.lat!, v.lng!] as [number, number])), { padding: [80, 80], maxZoom: 12, duration: 0.7 }); })
        .addTo(g.trucks);
    });
  }, [vehicles, filter, focus, only, cluster, cz, F]);

  /* live route of the focused truck (gps_track), fetched again when a new position comes in */
  const [live, setLive] = useState<{ plate: string; pts: TrailPt[] } | null>(null);
  const focusPing = focus ? vehicles.find((x) => x.plate === focus)?.lastPing : null;
  const liveOn = !!useStore((s) => s.ui.gpsLive);
  useEffect(() => {
    if (!focus || !liveOn) { setLive(null); return; }
    let gone = false;
    void liveTrail(focus).then((pts) => { if (!gone) setLive({ plate: focus, pts }); }).catch(() => undefined);
    return () => { gone = true; };
  }, [focus, focusPing, liveOn]);

  /* focused truck: last-24 h trail + fly to it */
  useEffect(() => {
    const g = L_.current, m = map.current; if (!g || !m) return;
    g.trail.clearLayers();
    const v = focus ? vehicles.find((x) => x.plate === focus) : null;
    let trail: TrailPt[] = [];
    if (v && F) {
      const a = F.assets.find((x: { id: unknown }) => x.id === v.aid);
      trail = liveOn ? (live && live.plate === v.plate ? live.pts : []) : a?.gps?.trail || [];
      if (v.lat != null && v.lng != null && trail.length && (trail[trail.length - 1][0] !== v.lat || trail[trail.length - 1][1] !== v.lng)) trail = [...trail, [v.lat, v.lng, v.speed ?? undefined, undefined]];
    }
    trailRef.current = trail;
    posRef.current = v && v.lat != null && v.lng != null ? [v.lat, v.lng] : null;
    if (v && showTrail && trail.length > 1) {
      const ll = (p: TrailPt) => [p[0], p[1]] as [number, number];
      /* casing under the coloured line so the route reads on any base map */
      L.polyline(trail.map(ll), { color: '#0B1220', weight: 8, opacity: 0.55, lineJoin: 'round', interactive: false }).addTo(g.trail);
      /* each stretch is coloured by its average speed (distance ÷ time between the two GPS points);
         the GPS speed reading at the point is used when it is higher or the time is unknown */
      const segSpeed = (a: TrailPt, b: TrailPt) => {
        const km = L.latLng(a[0], a[1]).distanceTo(L.latLng(b[0], b[1])) / 1000;
        const h = a[3] != null && b[3] != null ? (b[3] - a[3]) / 60 : 0;
        return Math.min(140, Math.round(Math.max(h > 0 ? km / h : 0, b[2] ?? 0)));
      };
      let moved = 0;
      for (let i = 1; i < trail.length; i++) {
        const a = trail[i - 1], b = trail[i], sp = segSpeed(a, b);
        L.polyline([ll(a), ll(b)], { color: speedColor(sp), weight: 5, opacity: 0.95, lineCap: 'round' })
          .bindTooltip(`<b>${esc(v.plate)}</b> · ${clock(a[3])}–${clock(b[3]) || 'now'} · about ${sp} km/h`, { sticky: true }).addTo(g.trail);
        /* direction arrow on every other moving stretch */
        if (sp >= 10 && !(a[0] === b[0] && a[1] === b[1]) && moved++ % 2 === 0) {
          const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
          L.marker(mid, { icon: L.divIcon({ className: 'lm-arrow', html: `<span style="--c:${speedColor(sp)};transform:rotate(${Math.round(bearing(a, b))}deg)"><svg viewBox="0 0 24 24" width="12" height="12"><path d="M12 3 20 20 12 15 4 20z" fill="#fff"/></svg></span>`, iconSize: [20, 20], iconAnchor: [10, 10] }), keyboard: false, zIndexOffset: -100 })
            .bindTooltip(`${clock(a[3])}–${clock(b[3]) || 'now'} · about ${sp} km/h`, { direction: 'top', offset: [0, -8] }).addTo(g.trail);
        }
      }
      /* stops of 30 min or more */
      routeStops(trail).forEach((s) => {
        const mins = s.to - s.from, dur = mins >= 60 ? Math.floor(mins / 60) + ' h ' + (mins % 60) + ' min' : mins + ' min';
        L.marker(ll(trail[s.i]), { icon: L.divIcon({ className: 'lm-stop', html: '<span>P</span>', iconSize: [20, 20], iconAnchor: [10, 10] }), keyboard: false })
          .bindTooltip(`<b>Stopped ${dur}</b><br>${clock(s.from)} – ${clock(s.to)}`, { direction: 'top', offset: [0, -8] }).addTo(g.trail);
      });
      L.marker(ll(trail[0]), { icon: L.divIcon({ className: 'lm-start', html: '<span><svg viewBox="0 0 24 24" width="10" height="10"><path d="M7 4v16l13-8z" fill="#fff"/></svg></span>', iconSize: [22, 22], iconAnchor: [11, 11] }), keyboard: false })
        .bindTooltip(`<b>Start of last 24 h</b><br>${clock(trail[0][3])}`, { direction: 'top', offset: [0, -10] }).addTo(g.trail);
    }
    if (focus !== lastFocus.current) {
      const first = lastFocus.current === null && !moved.current;
      lastFocus.current = focus;
      if (v && v.lat != null && v.lng != null) {
        const span = trail.length > 1 ? L.latLngBounds(trail.map((p) => [p[0], p[1]] as [number, number])) : null;
        const wide = span && span.getNorthEast().distanceTo(span.getSouthWest()) > 3000;
        if (showTrail && wide && span) { if (first) m.fitBounds(span, { padding: [60, 60], maxZoom: 13, animate: false }); else m.flyToBounds(span, { padding: [60, 60], maxZoom: 13, duration: 0.8 }); }
        else if (first) m.setView([v.lat, v.lng], focusZoom, { animate: false }); else m.flyTo([v.lat, v.lng], Math.max(m.getZoom(), 11), { duration: 0.8 });
      }
    }
  }, [focus, vehicles, F, showTrail, live, liveOn]);

  return <div ref={el} className="lmap" style={height ? { height } : undefined} role="application" aria-label="Map with live truck positions" />;
});
