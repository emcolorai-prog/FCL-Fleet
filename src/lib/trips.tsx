/* Trip helpers shared by the dashboard, trips, fleet and tracking views
   (ported from A.tripDay / dayBadge / forecast / checkpoints / checkpointStrip in actions.js). */
import { CITIES, PATHS, ROUTES } from '../data/reference';
import { FCL_RULE } from '../data/buildFcl';
import type { Trip, Vehicle } from '../data/types';
import { Badge } from '../components/ui';
import { Icon } from '../components/ui/Icon';
import { date, hoursText } from './format';
import type { Tone } from './tone';

export { ACTIVE, isActive } from './tripRules';
export const STAGES = ['Assigned & LPO issued', 'Loaded · seal verified', 'Departed yard', 'Checkpoint / border', 'Arrive destination', 'POD uploaded · invoice raised'];

/** FCL trips carry a health value (null for closed Finance trips); trips entered in the app do not. */
const isFclTrip = (t: Trip) => t.health !== undefined;

export const tstatTone = (s: string | null | undefined): Tone =>
  !s ? 'gray' : /^Stopped/.test(s) ? 'red' : /queue|clearance|documents/.test(s) ? 'purple' : /Waiting/.test(s) ? 'amber' : /Offloaded/.test(s) ? 'green' : 'blue';

export function tripDay(t: Trip): { day: number | null; allowed: number; target: number; real?: boolean } {
  if (isFclTrip(t)) return { day: t.day, allowed: FCL_RULE.allowed, target: FCL_RULE.target, real: true };
  const r = ROUTES.find((x) => x.id === t.routeId) || { days: 3 };
  const day = Math.max(1, Math.ceil((Date.now() - new Date(t.created || Date.now()).getTime()) / 864e5));
  return { day, allowed: Math.ceil(r.days + 1), target: Math.ceil(r.days) };
}

export function DayBadge({ t }: { t: Trip }) {
  const td = tripDay(t);
  if (td.day == null) return <Badge tone="gray">No start date</Badge>;
  return <Badge tone={td.day <= td.target ? 'green' : td.day <= td.allowed ? 'amber' : 'red'}>{'Day ' + td.day + ' · limit ' + td.allowed}</Badge>;
}

const HEALTH_TONE: Record<string, Tone> = { 'On track': 'green', Watch: 'amber', Overdue: 'red', Urgent: 'red' };

/** Health / lateness badge for a trip. */
export function Forecast({ t }: { t: Trip }) {
  const done = ['Delivered', 'Invoiced'].includes(t.status);
  if (isFclTrip(t) && t.status !== 'Delivered') return t.health ? <Badge tone={HEALTH_TONE[t.health]}>{t.health}</Badge> : <Badge tone="gray">No start date</Badge>;
  if (isFclTrip(t)) return <Badge tone="green">{t.day ? 'Completed · ' + t.day + ' d' : 'Completed'}</Badge>;
  if (t.late >= 48 && !done && t.status !== 'Scheduled') return <Badge tone="red">{'+' + hoursText(t.late) + ' late'}</Badge>;
  if (done) return t.late > 0 ? <Badge tone="amber">{'Delivered +' + t.late + ' h'}</Badge> : <Badge tone="green">On time</Badge>;
  if (t.status === 'Scheduled') return <Badge tone="blue">Scheduled</Badge>;
  if (t.late > 0) return <Badge tone={t.late >= 6 ? 'red' : 'amber'}>{'+' + t.late + ' h late'}</Badge>;
  if (t.late < 0) return <Badge tone="green">{Math.abs(t.late) + ' h early'}</Badge>;
  return <Badge tone="green">On time</Badge>;
}

export interface CheckpointView {
  k: string; name: string; plan: number | null; actual: number | null; diff: number | null; in?: string | null; out?: string | null; dwell?: number | null;
  tone: 'todo' | 'ok' | 'warn' | 'late'; at: string | null; current: boolean; real?: boolean;
}

const CP_ORDER = ['Tunduma', 'Nakonde', 'Kasumbalesa / Sakania', 'Whisky', 'Lubumbashi', 'Offloading point'];

export function checkpoints(t: Trip): CheckpointView[] {
  if (Array.isArray(t.cps)) {
    // real checkpoints from FCL's tracking report
    const start = t.created ? Date.parse(t.created) : null;
    const list = t.cps.slice();
    const order = t.direction === 'Return' ? CP_ORDER.slice().reverse() : CP_ORDER;
    order.forEach((n) => { if (!list.some((c) => c.name === n)) list.push({ name: n, in: null, out: null }); });
    list.sort((a, b) => (a.in && b.in ? (a.in < b.in ? -1 : 1) : a.in ? -1 : b.in ? 1 : order.indexOf(a.name) - order.indexOf(b.name)));
    const lastIn = list.reduce((k, c, i) => (c.in ? i : k), -1);
    return list.map((c, i) => {
      const dwell = c.in && c.out ? (Date.parse(c.out) - Date.parse(c.in)) / 864e5 : null;
      const actual = c.in && start ? +((Date.parse(c.in) - start) / 864e5).toFixed(1) : null;
      return { k: c.name + (c.point ? '#' + c.point : '') + '-' + i, name: c.name + (c.point ? ' #' + c.point : ''), plan: null, actual, diff: dwell, in: c.in, out: c.out, dwell,
        tone: !c.in ? 'todo' : dwell == null ? 'warn' : dwell <= 1 ? 'ok' : dwell <= 3 ? 'warn' : 'late', at: c.in, current: i === lastIn && !c.out, real: true };
    });
  }
  const r = ROUTES.find((x) => x.id === t.routeId) || { days: 3 };
  let ids: string[] = ((PATHS as Record<string, readonly string[]>)[t.path] || []).slice();
  if (t.direction === 'Return') ids = ids.reverse();
  const n = ids.length;
  if (n < 2) return [];
  const cur = Math.min(n - 1, Math.floor(t.progress * (n - 1) + 1e-6));
  const delayD = Math.max(0, t.late) / 24;
  const start = new Date(t.created || Date.now()).getTime();
  return ids.map((k, i) => {
    const plan = +((r.days * i) / (n - 1)).toFixed(1);
    const passed = t.progress > 0 && i <= cur;
    const actual = passed ? +(plan + (cur ? (delayD * i) / cur : 0)).toFixed(1) : null;
    const diff = actual == null ? null : actual - plan;
    return { k, name: (CITIES as Record<string, readonly [string, number, number]>)[k][0], plan, actual, diff,
      tone: actual == null ? 'todo' : diff! <= 0.2 ? 'ok' : diff! <= 1 ? 'warn' : 'late', at: passed ? new Date(start + actual! * 864e5).toISOString() : null,
      current: i === cur && !['Delivered', 'Invoiced'].includes(t.status) };
  });
}

export const dwellText = (d: number | null | undefined) => (d == null ? '—' : d < 1 ? Math.round(d * 24) + ' h' : Math.round(d * 10) / 10 + ' d');

/** Row of checkpoint dots used in tables. */
export const CheckpointMini = ({ t }: { t: Trip }) => (
  <span className="cp-mini">{checkpoints(t).map((c) => <i key={c.k} className={c.tone + (c.current ? ' cur' : '')} title={c.name} />)}</span>
);

/** Full checkpoint track used in trip drawers and the checkpoint ticket. */
export function CheckpointStrip({ t }: { t: Trip }) {
  const cps = checkpoints(t);
  if (!cps.length) return <div className="muted small">No checkpoints recorded for this trip.</div>;
  return (
    <div className="cp-track">
      {cps.map((c, i) => {
        const tip = c.real
          ? c.name + (c.in ? '\nIn: ' + date(c.in, true) + '\nOut: ' + (c.out ? date(c.out, true) : 'still there') + (c.dwell != null ? '\nDwell: ' + dwellText(c.dwell) : '') : '\nNot reached yet')
          : c.name + '\nPlanned: day ' + c.plan + (c.actual != null ? '\nActual: day ' + c.actual + (c.diff! > 0 ? ' (+' + Math.round(c.diff! * 24) + ' h)' : ' · on plan') : '\nNot reached');
        const lbl = c.real ? (c.in ? (c.dwell != null ? dwellText(c.dwell) : 'now') : '—') : c.actual != null ? 'D' + c.actual : 'D' + c.plan;
        return (
          <span key={c.k} style={{ display: 'contents' }}>
            {i > 0 ? <span className="cp-line" /> : null}
            <div className={'cp ' + c.tone + (c.current ? ' cur' : '')} data-tip={tip}>
              <span className="cp-dot">{c.current ? <Icon name="truck" size={12} /> : c.tone === 'todo' ? i + 1 : <Icon name="check" size={11} />}</span>
              <span className="cp-name">{c.name}</span>
              <span className="cp-day">{lbl}</span>
            </div>
          </span>
        );
      })}
    </div>
  );
}

/* ---------- live map status of a truck (tracking page, fleet, dashboard) ---------- */
/** Map status colours, one clearly different colour each (same scheme as the Mighty / Yektin GPS map FCL is used to). */
export const MAP_COLORS: Record<string, string> = { Moving: '#22C55E', Stopped: '#EF4444', Loading: '#EAB308', 'At border': '#8B5CF6', Workshop: '#F97316', Breakdown: '#3B82F6', 'GPS silent': '#9CA3AF' };
export function mapStatus(v: Vehicle) {
  return v.status === 'Workshop' ? 'Workshop' : v.status === 'Breakdown' ? 'Breakdown' : v.gps !== 'Online' ? 'GPS silent' : v.status === 'At border' ? 'At border' : (v.speed || 0) > 5 ? 'Moving' : v.status === 'Loading' ? 'Loading' : 'Stopped';
}
export const STATUS_COLORS: Record<string, string> = { 'On trip': 'var(--c1)', Loading: 'var(--c7)', 'At border': 'var(--c3)', Idle: 'var(--c6)', Workshop: 'var(--c2)', Breakdown: 'var(--c5)' };
