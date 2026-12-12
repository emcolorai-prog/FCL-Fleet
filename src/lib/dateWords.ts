/* A day or period from the words people use in WhatsApp: "yesterday" (and typos like "yestrday"),
   "today", "day before yesterday", "3 days ago", "last monday", "this week", "last week",
   "last 5 days", "this month", "last month", Swahili "jana" / "juzi" / "leo", and dates such as
   "5 Dec", "December 5th", "05/12", "05/12/2026", "2026-12-05", "5-12-0000", or ranges
   "5-8 Dec", "from 5 Dec to 8 Dec". Dates are day-month (East Africa). All days are YYYY-MM-DD, EAT,
   counted from `today`. Pure: no clock, no I/O. */

export interface DayRange { from: string; to: string; /** what was understood, e.g. "last week" */ words: string }

const DAY = 864e5;
export const addDay = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
const weekday = (d: string) => (new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7; // Monday 0 … Sunday 6
const pad = (n: number | string) => String(n).padStart(2, '0');
const valid = (y: number, m: number, d: number) => m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate();

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MON = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const ORD = '(?:st|nd|rd|th)?';
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const WEEKDAY = /\b(last|past|previous|on|this)?\s*(mon|tue|wed|thu|fri|sat|sun)(?:day|s|sday|nesday|rsday|urday)?\b/;

/** "yesterday", "yestrday", "yesterdy", "yday", "ystday" … */
const YESTERDAY = /\b(?:y[ae]?s?t[ae]?r?d[ae]?y(?:'?s)?|y'?day|ystd|jana)\b/;
const BEFORE_YESTERDAY = /\b(?:day before (?:y[ae]?s?t[ae]?r?d[ae]?y|y'?day)|juzi)\b/;
const TODAY = /\b(?:today|todays|tday|2day|leo)\b/;

/** A day + month (+ year) as YYYY-MM-DD. A date without a year that would be in the future is last year's. */
function ymd(today: string, d: number, m: number, y?: number | null): string | null {
  const ty = +today.slice(0, 4);
  let year = y && y > 0 ? (y < 100 ? 2000 + y : y) : ty;
  if (!valid(year, m, d)) return null;
  let s = `${year}-${pad(m)}-${pad(d)}`;
  if ((!y || y <= 0) && s > today) { year -= 1; if (!valid(year, m, d)) return null; s = `${year}-${pad(m)}-${pad(d)}`; }
  return s;
}
const monthOf = (w: string) => MONTHS.indexOf(w.slice(0, 3)) + 1;

/** Every explicit date in the text, in order of appearance. */
function explicitDates(t: string, today: string): { at: number; day: string }[] {
  const out: { at: number; day: string }[] = [];
  const take = (re: RegExp, f: (m: RegExpExecArray) => string | null) => {
    for (let m = re.exec(t); m; m = re.exec(t)) { const day = f(m); if (day && !out.some((o) => Math.abs(o.at - m!.index) < 3)) out.push({ at: m.index, day }); }
  };
  take(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g, (m) => ymd(today, +m[3], +m[2], +m[1]));
  take(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})\b/g, (m) => ymd(today, +m[1], +m[2], +m[3]));
  take(new RegExp(`\\b(\\d{1,2})${ORD}\\s*(?:of\\s+)?${MON}\\b\\.?(?:,?\\s*(\\d{4}))?`, 'g'), (m) => ymd(today, +m[1], monthOf(m[2]), m[3] ? +m[3] : null));
  take(new RegExp(`\\b${MON}\\.?\\s+(\\d{1,2})${ORD}\\b(?:,?\\s*(\\d{4}))?`, 'g'), (m) => ymd(today, +m[2], monthOf(m[1]), m[3] ? +m[3] : null));
  // "05/12" or "5-12" without a year (not "10.30", a time)
  take(/(?<![\d/.-])(\d{1,2})[/-](\d{1,2})(?![\d/.-])/g, (m) => ymd(today, +m[1], +m[2], null));
  return out.sort((a, b) => a.at - b.at);
}

/** The day or period the text names, or null when it names none. */
export function readPeriod(text: string, today: string): DayRange | null {
  const t = ' ' + String(text || '').toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, ' ') + ' ';
  const one = (d: string, words: string): DayRange => ({ from: d, to: d, words });

  // ranges first: "5-8 dec", "5 to 8 december", "between 5 and 8 dec"
  let m = new RegExp(`\\b(\\d{1,2})${ORD}\\s*(?:-|–|to|till|until|and)\\s*(\\d{1,2})${ORD}\\s*(?:of\\s+)?${MON}\\b(?:,?\\s*(\\d{4}))?`).exec(t);
  if (m) {
    const a = ymd(today, +m[1], monthOf(m[3]), m[4] ? +m[4] : null), b = ymd(today, +m[2], monthOf(m[3]), m[4] ? +m[4] : null);
    if (a && b) return { from: a < b ? a : b, to: a < b ? b : a, words: m[0].trim() };
  }
  const dates = explicitDates(t, today);
  if (dates.length >= 2 && /\b(from|between|to|till|until|and|-|–)\b|\s[-–]\s/.test(t)) {
    const [a, b] = [dates[0].day, dates[1].day];
    return { from: a < b ? a : b, to: a < b ? b : a, words: 'from ' + a + ' to ' + b };
  }

  if (BEFORE_YESTERDAY.test(t)) return one(addDay(today, -2), 'the day before yesterday');
  if (YESTERDAY.test(t)) return one(addDay(today, -1), 'yesterday');
  m = /\b(\d{1,3}|a|one|two|three|four|five|six|seven) days? ago\b/.exec(t);
  if (m) return one(addDay(today, -wordNum(m[1])), m[0]);
  m = /\b(?:last|past|previous|the last) (\d{1,3}|two|three|four|five|six|seven|ten|fourteen|thirty) days\b/.exec(t);
  if (m) { const n = wordNum(m[1]); return { from: addDay(today, -(n - 1)), to: today, words: m[0] }; }
  if (/\bpast week\b/.test(t)) return { from: addDay(today, -6), to: today, words: 'the past 7 days' };
  if (/\b(last|previous) week\b/.test(t)) {
    const mon = addDay(today, -weekday(today) - 7);
    return { from: mon, to: addDay(mon, 6), words: 'last week (Mon – Sun)' };
  }
  if (/\bthis week\b/.test(t)) return { from: addDay(today, -weekday(today)), to: today, words: 'this week' };
  if (/\b(last|previous) month\b/.test(t)) {
    const first = today.slice(0, 8) + '01', prevLast = addDay(first, -1);
    return { from: prevLast.slice(0, 8) + '01', to: prevLast, words: 'last month' };
  }
  if (/\bthis month\b/.test(t)) return { from: today.slice(0, 8) + '01', to: today, words: 'this month' };
  if (/\b(week|weekly|7 days)\b/.test(t)) return { from: addDay(today, -6), to: today, words: 'the last 7 days' };
  if (/\b(month|monthly|30 days)\b/.test(t)) return { from: addDay(today, -29), to: today, words: 'the last 30 days' };

  if (dates.length) return one(dates[0].day, dates[0].day);
  if (TODAY.test(t)) return one(today, 'today');

  m = WEEKDAY.exec(t);
  if (m) {
    const want = DAYS.findIndex((d) => d.startsWith(m![2]));
    let back = (weekday(today) - want + 7) % 7;
    if (m[1] && m[1] !== 'this' && m[1] !== 'on' && back === 0) back = 7;
    return one(addDay(today, -back), (m[1] ? m[1] + ' ' : '') + DAYS[want]);
  }
  return null;
}

/** The text names a day that has not come yet ("tomorrow", "kesho"). */
export const isFuture = (text: string) => /\b(tomorrow|tmrw|kesho|next (week|month|mon|tue|wed|thu|fri|sat|sun))/i.test(text || '');

const WORDS: Record<string, number> = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10, fourteen: 14, thirty: 30 };
const wordNum = (w: string) => WORDS[w] ?? Math.max(1, Math.min(365, +w || 1));
