/* Real map (Leaflet + OpenStreetMap / satellite tiles) with FCL's live truck positions, geofences,
   border counts and the focused truck's last-24 h GPS trail. Every position is the truck's real
   GPS fix from Trakzee; nothing is projected or drawn by hand. */
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { FCLMAP } from '../../data/buildFcl';
import type { Vehicle } from '../../data/types';
import { ago } from '../../lib/format';
import { MAP_COLORS, mapStatus } from '../../lib/trips';
import { useStore } from '../../store/store';

export type MapTheme = 'dark' | 'light';
export type MapBase = 'street' | 'satellite';
export interface LiveMapApi { zoomIn(): void; zoomOut(): void; reset(): void; resize(): void }

/* Esri base maps: dark grey, street and satellite, no key needed. */
const ESRI = (svc: string) => `https://server.arcgisonline.com/ArcGIS/rest/services/${svc}/MapServer/tile/{z}/{y}/{x}`;
const ATTR = 'Powered by <a href="https://www.esri.com" target="_blank" rel="noopener">Esri</a> · Esri, HERE, Garmin, OpenStreetMap contributors';
type Layer = { url: string; max: number; cls?: string };
/* OpenStreetMap standard: colourful road map (trunk roads red/orange, towns, borders) like Google Maps, no key needed. */
const OSM: Layer = { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', max: 19 };
const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';
const ROADS: Layer = { url: ESRI('Reference/World_Transportation'), max: 18 };
/* On the light map the same road layer is tinted dark so highways read clearly at country zoom. */
const ROADS_LIGHT: Layer = { ...ROADS, cls: 'lm-roads' };
const TILES: Record<'dark' | 'light' | 'satellite', { base: Layer; labels: Layer[]; attr: string }> = {
  dark: { base: { url: ESRI('Canvas/World_Dark_Gray_Base'), max: 16 }, labels: [ROADS, { url: ESRI('Canvas/World_Dark_Gray_Reference'), max: 16 }], attr: ATTR },
  light: { base: OSM, labels: [ROADS_LIGHT], attr: OSM_ATTR + ' · roads: Esri' },
  satellite: { base: { url: ESRI('World_Imagery'), max: 18 }, labels: [ROADS, { url: ESRI('Reference/World_Boundaries_and_Places'), max: 18 }], attr: 'Imagery &copy; Esri, Maxar, Earthstar Geographics · ' + ATTR },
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
}

export const LiveMap = forwardRef<LiveMapApi, Props>(function LiveMap({ vehicles, filter, focus, theme, base, labels, fences, onPick, height, focusZoom = 11 }, ref) {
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
    const zcls = () => el.current?.classList.toggle('lm-near', m.getZoom() >= 9);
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
  }), []);

  /* base map */
  useEffect(() => {
    const g = L_.current; if (!g) return;
    g.tiles.clearLayers();
    const t = TILES[base === 'satellite' ? 'satellite' : theme];
    const add = (l: Layer, attribution?: string) => L.tileLayer(l.url, { maxZoom: 18, maxNativeZoom: l.max, attribution, className: l.cls }).addTo(g.tiles);
    const plain = base !== 'satellite' && theme === 'light' && !labels;
    add(plain ? LIGHT_PLAIN : t.base, plain ? ATTR : t.attr);
    if (plain) add(ROADS_LIGHT);
    else if (labels) t.labels.forEach((l) => add(l));
    else if (t.labels[0]?.url === ROADS.url) add(t.labels[0]);
    el.current?.classList.toggle('lm-sat', base === 'satellite');
  }, [theme, base, labels]);

  /* geofences (HQ yard, borders) from fcl-ops */
  useEffect(() => {
    const g = L_.current; if (!g) return;
    g.fences.clearLayers();
    if (!fences) return;
    (F?.geofences || []).forEach((f: { name: string; type: string; poly: [number, number][] }) => {
      const yard = f.type === 'yard';
      L.polygon(f.poly.map((p) => [p[1], p[0]] as [number, number]), { color: yard ? '#F76707' : '#B692F6', weight: 2, fillOpacity: yard ? 0.25 : 0.18, interactive: true })
        .bindTooltip(esc(f.name) + ' · ' + (yard ? 'yard' : 'border') + ' geofence', { sticky: true })
        .addTo(g.fences);
    });
  }, [F, fences]);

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

  /* trucks */
  useEffect(() => {
    const g = L_.current; if (!g) return;
    g.trucks.clearLayers();
    vehicles.filter((v) => v.lat != null && v.lng != null).filter((v) => filter === 'all' || mapStatus(v) === filter).forEach((v) => {
      const s = mapStatus(v), sel = focus === v.plate, moving = (v.speed || 0) > 5;
      const html = `<span class="lm-dot${sel ? ' sel' : ''}${s === 'Breakdown' ? ' alarm' : ''}" style="--c:${MAP_COLORS[s]}"></span><span class="lm-plate">${esc(v.plate)}</span>`;
      L.marker([v.lat!, v.lng!], { icon: L.divIcon({ className: 'lm-truck', html, iconSize: [0, 0] }), zIndexOffset: sel ? 1000 : moving ? 100 : 0, keyboard: true, title: v.plate, alt: v.plate + ' ' + s })
        .bindTooltip(`<b>${esc(v.plate)}</b> · ${s}${moving ? ' ' + v.speed + ' km/h' : ''}<br>Near ${esc(v.near ? v.near.name : '—')} · fix ${ago(v.lastPing)}`, { direction: 'top', offset: [0, -8] })
        .on('click', (e) => { L.DomEvent.stopPropagation(e); pick.current(v.plate); })
        .addTo(g.trucks);
    });
  }, [vehicles, filter, focus]);

  /* focused truck: last-24 h trail + fly to it */
  useEffect(() => {
    const g = L_.current, m = map.current; if (!g || !m) return;
    g.trail.clearLayers();
    const v = focus ? vehicles.find((x) => x.plate === focus) : null;
    if (v && F) {
      const a = F.assets.find((x: { id: unknown }) => x.id === v.aid);
      const trail: [number, number][] = a?.gps?.trail || [];
      if (trail.length > 1) L.polyline(trail, { color: '#F76707', weight: 4, opacity: 0.9, lineJoin: 'round' }).bindTooltip(v.plate + ' · last 24 h GPS trail', { sticky: true }).addTo(g.trail);
    }
    if (focus !== lastFocus.current) {
      const first = lastFocus.current === null && !moved.current;
      lastFocus.current = focus;
      if (v && v.lat != null && v.lng != null) { if (first) m.setView([v.lat, v.lng], focusZoom, { animate: false }); else m.flyTo([v.lat, v.lng], Math.max(m.getZoom(), 11), { duration: 0.8 }); }
    }
  }, [focus, vehicles, F]);

  return <div ref={el} className="lmap" style={height ? { height } : undefined} role="application" aria-label="Map with live truck positions" />;
});
