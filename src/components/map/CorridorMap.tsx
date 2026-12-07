/* SVG map of the Dar es Salaam – Kolwezi corridor with live truck positions, geofences, border
   queues and the focused truck's 24 h trail. Port of fclMap() in the legacy pages-fcl.js. */
import { FCLMAP } from '../../data/buildFcl';
import type { Vehicle } from '../../data/types';
import { ago } from '../../lib/format';
import { MAP_COLORS, mapStatus } from '../../lib/trips';
import { useStore } from '../../store/store';

/** Default frame: the whole corridor with room for the legend (bottom) and zoom controls (right). */
export const BASE_VB: [number, number, number, number] = [10, 30, 1030, 640];
export const VB_RATIO = BASE_VB[3] / BASE_VB[2];

export const MAP_PAL = {
  dark: { grid: '#18212B', sea0: '#0B3A5B', sea1: '#0E1419', country: '#263241', ocean: '#1E3A52', water: '#1E3A52', road: '#2C3846', dash: '#4A5868', bigDot: '#FFFFFF', dot: '#8C99A8', bigText: '#F2F4F7', text: '#8C99A8', halo: '#0E1419' },
  light: { grid: '#DFE6EE', sea0: '#B9D8F0', sea1: '#EEF2F6', country: '#B3BFCC', ocean: '#7FA7C9', water: '#A9CBE8', road: '#C9D3DE', dash: '#8D9AAA', bigDot: '#1D2939', dot: '#667085', bigText: '#101828', text: '#475467', halo: '#FFFFFF' },
};
export type MapTheme = keyof typeof MAP_PAL;

const path = (pts: [number, number][]) => pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');

interface Props {
  vehicles: Vehicle[];
  filter: string;
  focus: string | null;
  vb: [number, number, number, number];
  theme: MapTheme;
  labels: boolean;
  onPick: (plate: string) => void;
}

export function CorridorMap({ vehicles, filter, focus, vb, theme, labels, onPick }: Props) {
  const F = useStore((s) => s.F);
  const C = FCLMAP.CITIES;
  const P = MAP_PAL[theme];
  const road = FCLMAP.PATHS.corridor.map((k, i) => (i ? 'L' : 'M') + C[k][1] + ' ' + C[k][2]).join(' ');
  const trucks = vehicles.filter((v) => v.x != null && v.y != null).filter((v) => filter === 'all' || mapStatus(v) === filter);
  const fv = focus ? vehicles.find((v) => v.plate === focus) : null;
  const fa = fv && F ? F.assets.find((a) => a.id === fv.aid) : null;
  const trail: [number, number][] = fa?.gps?.trail?.length > 1 ? fa.gps.trail.map((p: [number, number]) => FCLMAP.proj(p[0], p[1])) : [];
  const geofences: { name: string; type: string; poly: [number, number][] }[] = F?.geofences || [];
  const borderStats = F?.borderStats || {};
  const inBorder = (key: string) => vehicles.filter((v) => v.border === key).length;

  return (
    <svg id="mapsvg" viewBox={vb.join(' ')} role="img" aria-label="Corridor map with live truck positions" style={{ aspectRatio: `${vb[2]}/${vb[3]}` }}>
      <defs>
        <pattern id="gridp" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke={P.grid} strokeWidth={1} /></pattern>
        <radialGradient id="sea" cx="100%" cy="40%" r="35%"><stop offset="0" stopColor={P.sea0} /><stop offset="1" stopColor={P.sea1} stopOpacity="0" /></radialGradient>
      </defs>
      <rect x="-500" y="-500" width="2100" height="1700" fill="url(#gridp)" />
      <rect x="760" y="0" width="340" height="700" fill="url(#sea)" />
      <g fontFamily="Inter,sans-serif" fontSize="13" fontWeight="800" fill={P.country} letterSpacing="6">
        {FCLMAP.labels.map((l) => <text key={l[0]} x={l[1]} y={l[2]}>{l[0]}</text>)}
        <text x="1000" y="470" transform="rotate(90 1000 470)" fill={P.ocean}>INDIAN OCEAN</text>
      </g>
      <g fill="none" stroke={P.water} strokeWidth={5} strokeLinecap="round" opacity=".8">
        {FCLMAP.water.map((w) => <path key={w} d={w} />)}
      </g>
      <g>
        {geofences.map((g) => (
          <path key={g.name + g.type} d={path(g.poly.map((p) => FCLMAP.proj(p[1], p[0]))) + 'Z'}
            fill={g.type === 'yard' ? 'rgba(247,103,7,.25)' : 'rgba(182,146,246,.18)'} stroke={g.type === 'yard' ? '#F76707' : '#B692F6'} strokeWidth={1}
            data-tip={g.name + ' · ' + g.type + ' geofence'} />
        ))}
      </g>
      <path d={road} fill="none" stroke={P.road} strokeWidth={9} strokeLinecap="round" strokeLinejoin="round" />
      <path d={road} fill="none" stroke={P.dash} strokeWidth={1.4} strokeDasharray="5 7" />
      {trail.length ? <path d={path(trail)} fill="none" stroke="#F76707" strokeWidth={2.4} strokeLinejoin="round" opacity=".9" /> : null}
      <g fontFamily="Inter,sans-serif" fontSize="12">
        {Object.entries(C).map(([k, c]) => {
          const big = FCLMAP.big.includes(k);
          return (
            <g key={k}>
              <circle cx={c[1]} cy={c[2]} r={big ? 6 : 3.5} fill={k === 'dar' ? '#F76707' : big ? P.bigDot : P.dot} />
              {labels ? (
                <text x={c[1] > 900 ? c[1] + 6 : c[1] + 9} y={c[1] > 900 ? c[2] + 22 : c[2] - 8} textAnchor={c[1] > 900 ? 'end' : 'start'} fill={big ? P.bigText : P.text} fontWeight={big ? 700 : 500}>{c[0]}</text>
              ) : null}
            </g>
          );
        })}
      </g>
      <g>
        {Object.entries(FCLMAP.borders).map(([k, key]) => {
          const c = C[k];
          const n = inBorder(key);
          const s = borderStats[key] || {};
          return (
            <g key={k} data-tip={c[0] + ' border\n' + n + ' FCL trucks inside now\n30-day average dwell ' + (s.avg ? Math.round(s.avg) + ' h' : '—')} style={{ cursor: 'help' }}>
              <rect x={c[1] - 11} y={c[2] + 10} width={22} height={20} rx={5} fill="#B54708" stroke="#FDB022" strokeWidth={2} />
              <text x={c[1]} y={c[2] + 24} textAnchor="middle" fontSize="11" fontWeight="800" fill="#fff" fontFamily="Inter">{n}</text>
            </g>
          );
        })}
      </g>
      <g id="truck-layer">
        {trucks.map((v) => {
          const s = mapStatus(v);
          const sel = focus === v.plate;
          return (
            <g key={v.id}>
              {s === 'Breakdown' || sel ? <circle cx={v.x!} cy={v.y!} r={7} fill="none" stroke={MAP_COLORS[s]} strokeWidth={2} className="pulse" pointerEvents="none" /> : null}
              <circle className="map-truck" data-plate={v.plate} cx={+v.x!.toFixed(1)} cy={+v.y!.toFixed(1)} r={sel ? 8 : 4.6} fill={MAP_COLORS[s]} stroke={P.halo} strokeWidth={1.5}
                data-tip={v.plate + ' · ' + s + ((v.speed || 0) > 5 ? ' ' + v.speed + ' km/h' : '') + '\nNear ' + (v.near ? v.near.name : '—') + ' · fix ' + ago(v.lastPing)}
                onClick={() => onPick(v.plate)} />
            </g>
          );
        })}
      </g>
    </svg>
  );
}
