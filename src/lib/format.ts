/* Formatting helpers (ported from UI.* in the legacy ui.js).
   FCL works in Tanzania: every date and time is shown in East Africa Time (UTC+3),
   whatever the viewer's computer is set to. */

export const TZ_OFFSET = 3 * 36e5;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const p2 = (n: number) => String(n).padStart(2, '0');

type DateIn = string | number | Date | null | undefined;

export const money = (n: number | null | undefined, d?: number | 'k'): string => {
  if (n == null || isNaN(n)) return '—';
  const neg = n < 0;
  const a = Math.abs(n);
  let s: string;
  if (d === 'k') s = a >= 1e6 ? '$' + (a / 1e6).toFixed(2) + 'M' : a >= 1e3 ? '$' + (a / 1e3).toFixed(a >= 1e5 ? 0 : 1) + 'k' : '$' + Math.round(a);
  else s = '$' + a.toLocaleString('en-US', { maximumFractionDigits: d == null ? 0 : d, minimumFractionDigits: d == null ? 0 : d });
  return (neg ? '−' : '') + s;
};
/** Compact money: $1.23M above a million, else $12.3k. */
export const kd = (n: number) => (Math.abs(n) >= 1e6 ? '$' + (n / 1e6).toFixed(2) + 'M' : money(n, 'k'));
export const num = (n: number | null | undefined, d = 0) =>
  n == null || isNaN(n) ? '—' : Number(n).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
export const pct = (n: number | null | undefined, d = 0) => (n == null || isNaN(n) ? '—' : (n * 100).toFixed(d) + '%');
/** Whole-number percentage of a over b (0 when b is 0). */
export const share = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
export const sum = <T,>(arr: T[], f: (x: T) => number | null | undefined) => arr.reduce((a, x) => a + (f(x) || 0), 0);

export const eat = (x: DateIn) => new Date(new Date(x as string).getTime() + TZ_OFFSET);

export const date = (iso: DateIn, withTime?: boolean): string => {
  if (!iso) return '—';
  const t = new Date(iso as string);
  if (isNaN(t.getTime())) return String(iso);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(String(iso)) ? t : eat(t);
  return withTime
    ? d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ', ' + p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes())
    : d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
};
export const time = (iso: DateIn) => {
  const d = eat(iso);
  return p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes());
};
export const longDate = (x: DateIn = new Date()) => {
  const d = eat(x);
  return DAY[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
};
export const eatHour = () => eat(Date.now()).getUTCHours();
export const greet = () => {
  const h = eatHour();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};
export const monthLabel = (k: string) => MON[+k.slice(5, 7) - 1] + ' ' + k.slice(2, 4);

/* Reference 'now' for relative times. With a data snapshot loaded, times are measured from the
   snapshot, so "2 h ago" stays true to the data however many days later the app is opened. */
let refTime: number | null = null;
export const setRefTime = (t: number | null) => {
  refTime = t;
};
export const now = () => (refTime != null ? refTime : Date.now());
export const daysFrom = (iso: DateIn) => Math.ceil((new Date(iso as string).getTime() - now()) / 864e5);
export const ago = (iso: DateIn) => {
  if (!iso) return '—';
  const m = Math.round((now() - new Date(iso as string).getTime()) / 6e4);
  if (m < 1) return 'just now';
  if (m < 60) return m + ' min ago';
  const h = Math.round(m / 60);
  if (h < 24) return h + ' h ago';
  return Math.round(h / 24) + ' d ago';
};
/** Hours as "36 h" or, from 48 h, "3 d". */
export const hoursText = (h: number) => (h >= 48 ? Math.round(h / 24) + ' d' : h + ' h');
export const minsText = (m: number | null | undefined) =>
  m == null ? '—' : m >= 1440 ? Math.round(m / 1440) + ' d' : m >= 60 ? Math.round(m / 60) + ' h' : m + ' min';

export const initials = (n: string | null | undefined) =>
  String(n || '?')
    .replace(/[^A-Za-z ]/g, ' ')
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
export const uid = (p: string) => p + Math.random().toString(36).slice(2, 7).toUpperCase();

const AV = ['#475467', '#C2410C', '#175CD3', '#067647', '#5925DC', '#B54708', '#0E7090'];
export const avColor = (s: string) => {
  let h = 0;
  for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AV[h % AV.length];
};
