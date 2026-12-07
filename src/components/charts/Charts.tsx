/* SVG charts, ported from the legacy UI.spark / barChart / areaChart / donut / hbars / stackbar.
   Hover text uses data-tip (see Tooltip in Overlays.tsx). */
import { useId, type ReactNode } from 'react';
import { num } from '../../lib/format';

type Fmt = (v: number, axis?: boolean) => string | number;

const niceMax = (v: number) => {
  const p = Math.pow(10, Math.floor(Math.log10(v || 1)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
};
const safeId = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, '');

export function Spark({ values, color = 'var(--c1)', w = 84, h = 28 }: { values: number[]; color?: string; w?: number; h?: number }) {
  const gid = 'sg' + safeId(useId());
  if (!values || !values.length) return null;
  const mn = Math.min(...values), mx = Math.max(...values), r = mx - mn || 1;
  const pts = values.map((v, i) => [(i / Math.max(1, values.length - 1)) * w, h - 3 - ((v - mn) / r) * (h - 6)]);
  const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <defs>
        <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={color} stopOpacity=".25" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient>
      </defs>
      <path d={`${d} L${w} ${h} L0 ${h}Z`} fill={`url(#${gid})`} />
      <path d={d} fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export interface Series { name: string; color: string; values: number[]; type?: 'line'; dash?: boolean }

/** Grouped bars with optional line series. */
export function BarChart({ labels, series, height = 260, format = (v) => v, label = 'Chart' }: { labels: string[]; series: Series[]; height?: number; format?: Fmt; label?: string }) {
  const W = 760, H = height, L = 48, R = 12, T = 12, B = 28;
  const n = labels.length;
  const bars = series.filter((s) => s.type !== 'line');
  const lines = series.filter((s) => s.type === 'line');
  const mx = niceMax(Math.max(0, ...series.flatMap((s) => s.values)) * 1.08);
  const y = (v: number) => T + (H - T - B) * (1 - v / mx);
  const slot = (W - L - R) / Math.max(1, n);
  const bw = Math.min(22, (slot * 0.7) / Math.max(1, bars.length));
  const every = Math.ceil(n / 12);
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
      {[0, 1, 2, 3, 4].map((i) => {
        const v = (mx / 4) * i;
        return (
          <g key={'g' + i}>
            <line className="grid-line" x1={L} x2={W - R} y1={y(v)} y2={y(v)} />
            <text x={L - 8} y={y(v) + 4} textAnchor="end">{format(v, true)}</text>
          </g>
        );
      })}
      {labels.map((lab, i) => {
        const cx = L + slot * i + slot / 2;
        const tip = lab + '\n' + series.map((s) => s.name + ': ' + format(s.values[i])).join('\n');
        return (
          <g key={'b' + i}>
            <rect x={L + slot * i} y={T} width={slot} height={H - T - B} fill="transparent" data-tip={tip} className="hit" />
            {bars.map((s, j) => {
              const x = cx - (bw * bars.length) / 2 + j * bw + 1;
              const yy = y(s.values[i]);
              return <rect key={s.name} x={x} y={yy} width={Math.max(0, bw - 2)} height={Math.max(0, H - B - yy)} rx={3} fill={s.color} pointerEvents="none" />;
            })}
            {i % every === 0 ? <text x={cx} y={H - 8} textAnchor="middle">{lab}</text> : null}
          </g>
        );
      })}
      {lines.map((s) => {
        const pts = s.values.map((v, i) => [L + slot * i + slot / 2, y(v)]);
        return (
          <g key={'l' + s.name}>
            <path d={pts.map((p, i) => (i ? 'L' : 'M') + p[0] + ' ' + p[1]).join(' ')} fill="none" stroke={s.color} strokeWidth={2.5} strokeLinejoin="round" pointerEvents="none" />
            {pts.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r={3.5} fill="var(--surface)" stroke={s.color} strokeWidth={2} pointerEvents="none" />)}
          </g>
        );
      })}
    </svg>
  );
}

export function AreaChart({ labels, series, height = 220, format = (v) => v, label = 'Chart' }: { labels: string[]; series: Series[]; height?: number; format?: Fmt; label?: string }) {
  const uid = safeId(useId());
  const W = 760, H = height, L = 44, R = 10, T = 10, B = 26;
  const mx = niceMax(Math.max(0, ...series.flatMap((s) => s.values)) * 1.1);
  const n = labels.length;
  const x = (i: number) => L + ((W - L - R) * i) / Math.max(1, n - 1);
  const y = (v: number) => T + (H - T - B) * (1 - v / mx);
  const slotW = (W - L - R) / Math.max(1, n - 1);
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
      {[0, 1, 2, 3, 4].map((i) => {
        const v = (mx / 4) * i;
        return (
          <g key={'g' + i}>
            <line className="grid-line" x1={L} x2={W - R} y1={y(v)} y2={y(v)} />
            <text x={L - 8} y={y(v) + 4} textAnchor="end">{format(v, true)}</text>
          </g>
        );
      })}
      {series.map((s, k) => {
        const d = s.values.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join(' ');
        const gid = 'ag' + k + uid;
        return (
          <g key={s.name}>
            <defs><linearGradient id={gid} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={s.color} stopOpacity=".22" /><stop offset="1" stopColor={s.color} stopOpacity="0" /></linearGradient></defs>
            <path d={`${d} L${x(n - 1)} ${H - B} L${x(0)} ${H - B}Z`} fill={`url(#${gid})`} />
            <path d={d} fill="none" stroke={s.color} strokeWidth={2.4} strokeLinejoin="round" strokeDasharray={s.dash ? '5 5' : undefined} />
          </g>
        );
      })}
      {labels.map((lab, i) => (n > 14 && i % 2 ? null : <text key={'x' + i} x={x(i)} y={H - 7} textAnchor="middle">{lab}</text>))}
      {labels.map((lab, i) => (
        <rect key={'h' + i} x={x(i) - slotW / 2} y={T} width={slotW} height={H - T - B} fill="transparent" data-tip={lab + '\n' + series.map((s) => s.name + ': ' + format(s.values[i])).join('\n')} />
      ))}
    </svg>
  );
}

export interface DonutSeg { label: string; value: number; color: string; onClick?: () => void }
export function Donut({ segments, center, centerSub, size = 170, fmt, label = '', noLegend }: { segments: DonutSeg[]; center?: ReactNode; centerSub?: string; size?: number; fmt?: (v: number) => string; label?: string; noLegend?: boolean }) {
  const r = size / 2 - 12, c = 2 * Math.PI * r;
  const tot = segments.reduce((a, s) => a + s.value, 0) || 1;
  let off = 0;
  const f = (v: number) => (fmt ? fmt(v) : num(v));
  return (
    <div className="donut-wrap">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-3)" strokeWidth={20} />
        {segments.map((s) => {
          const len = (s.value / tot) * c;
          const el = (
            <circle key={s.label} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={s.color} strokeWidth={20}
              strokeDasharray={`${Math.max(0, len - 2)} ${c}`} strokeDashoffset={-off} transform={`rotate(-90 ${size / 2} ${size / 2})`}
              data-tip={`${s.label}: ${fmt ? fmt(s.value) : s.value} (${Math.round((s.value / tot) * 100)}%)`} style={{ cursor: 'pointer' }} onClick={s.onClick} />
          );
          off += len;
          return el;
        })}
        <text x="50%" y="47%" textAnchor="middle" style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 700, fill: 'var(--text)' }}>{center}</text>
        <text x="50%" y="61%" textAnchor="middle" style={{ fontSize: 11, fill: 'var(--muted)' }}>{centerSub}</text>
      </svg>
      {noLegend ? null : (
        <div className="donut-legend">
          {segments.map((s) => (
            <div key={s.label} className="li" onClick={s.onClick} style={s.onClick ? { cursor: 'pointer' } : undefined}>
              <i style={{ background: s.color }} />
              <span className="grow">{s.label}</span>
              <span className="strong num">{f(s.value)}</span>
              <span className="muted small num" style={{ width: 38, textAlign: 'right' }}>{Math.round((s.value / tot) * 100)}%</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export interface HBarItem { label: string; value: number; color?: string; text?: ReactNode; mono?: boolean; cls?: string; marker?: number }
export function HBars({ items, max, cols }: { items: HBarItem[]; max?: number; cols?: string }) {
  const mx = max || Math.max(...items.map((i) => Math.abs(i.value))) || 1;
  return (
    <>
      {items.map((i, k) => (
        <div key={i.label + k} className="hbar" style={cols ? { gridTemplateColumns: cols } : undefined}>
          <span className={i.mono ? 'mono strong' : ''} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i.label}</span>
          <div className="track">
            {i.marker != null ? <b style={{ position: 'absolute', top: -3, bottom: -3, width: 3, borderRadius: 2, background: 'var(--text)', left: (i.marker / mx) * 100 + '%' }} title="Norm" /> : null}
            <span style={{ width: Math.max(2, (Math.abs(i.value) / mx) * 100) + '%', background: i.color || 'var(--c1)' }} />
          </div>
          <span className={'right strong num ' + (i.cls || '')}>{i.text != null ? i.text : num(i.value)}</span>
        </div>
      ))}
    </>
  );
}

export const StackBar = ({ segs }: { segs: { label: string; value: number; color: string; text: string }[] }) => (
  <div className="stackbar">{segs.map((s) => <div key={s.label} style={{ flexGrow: s.value, background: s.color }} data-tip={s.label + ': ' + s.text} />)}</div>
);
