/* Answers any WhatsApp question from the live FCL data, the direct chat (n8n, intent "ask_fleet") and the
   WhatsApp groups that may be answered (server/whatsapp/agent.ts) alike.
   The whole workspace is written out as a plain-text brief (every truck with its position, speed, driver,
   trip and latest WhatsApp remark; truck details, drivers, customers, the whole trip history, breakdowns,
   job cards, incidents, alerts, insurance, yard, fuel orders) and Google Gemini answers the question from
   that brief only. Finance is in the brief for managers (administrators) and the groups the bot answers in.
   GEMINI_API_KEY  the Gemini API key (Google AI Studio → Get API key). Server only. Without it askFleet
                   returns null and the caller answers with the fleet status instead.
   GEMINI_MODEL           optional, defaults to gemini-3.6-flash (careful and complete, ~15-25 s).
   GEMINI_FALLBACK_MODEL  optional, defaults to gemini-flash-lite-latest (a few seconds): used when the
                          first model is too slow or busy, so a WhatsApp question always gets an answer.
   (gemini-3.8-flash was measured at 20-55 s even for a one-line question, too slow for WhatsApp.)
   Nothing is written: questions only. */
import { FCL_RULE } from '../../src/data/buildFcl';
import type { Trip, Vehicle } from '../../src/data/types';
import { ago, date, money, num, pct, sum } from '../../src/lib/format';
import { asOf, supabaseAdmin, type Workspace } from './data';
import type { Receipt } from '../../src/lib/receiptTypes';
import { addDays } from '../../src/pages/reports/data';
import { dayOfReceipt, eatDay, fmtCur, isIncome, periodRange, spendIn, spentByTruck, type Spend } from '../../src/lib/spend';
import type { Ctx, Params, Reply } from './intents';
import type { TruckMap } from './mapImage';
import { mapStatus } from '../../src/lib/mapStyle';

const MODEL = () => (process.env.GEMINI_MODEL || 'gemini-3.6-flash').trim();
const FALLBACK = () => (process.env.GEMINI_FALLBACK_MODEL || 'gemini-flash-lite-latest').trim();
/** Seconds each model gets: together under the 60 s the Vercel functions may run (vercel.json). */
const WAIT = { first: 30_000, fallback: 20_000 };
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models/';
/** WhatsApp takes 4,096 characters a message; the footer needs the rest. */
const MAX_CHARS = 3800;
const ACTIVE = ['Loading', 'In transit', 'At border'];

export const aiConfigured = () => !!process.env.GEMINI_API_KEY;

const BASE = `You are the FCL Fleet assistant on WhatsApp. FCL is a trucking company in Tanzania; its staff ask you about trucks, trips, drivers, borders, breakdowns, fuel and compliance. Times are East Africa Time (EAT).

The FLEET DATA below is everything FCL Fleet knows right now, built from live GPS and the company's records. Answer from it:
- Use only what the FLEET DATA says. Never invent a figure, plate, name, place or time. When something is not in the data, say so plainly and give what the data does show instead.
- Give the full picture the person needs in one message: the relevant figures, truck plates, places, drivers, trip day, how long ago the GPS last reported, and the latest WhatsApp remark when it matters. When you list trucks, list each one (up to about 40 lines), then give the rest as a count.
- Count carefully: when the question asks "how many", count the matching lines in the data and give the number with the list.
- For a truck's position, add a Google Maps link from its coordinates: https://maps.google.com/?q=<lat>,<lng>
- Write for WhatsApp: *bold* for key figures and plates, • for bullets, short lines. No markdown headings, no tables, no code blocks. Stay under 3,500 characters.
- Reply in the language of the question (English or Swahili).
- A message that is only a greeting, thanks or "what can you do" (no question about the fleet in it): answer in one friendly line, give a three-line snapshot of the fleet now, and three example questions. A message with a question in it gets the answer straight away, with no greeting, snapshot or examples.
- You cannot change anything. To open a job card, issue a fuel LPO or report a breakdown in a direct chat, give the exact words to send, e.g. "Job card for T 123 ABC — work: check brakes", "LPO for T 123 ABC, 300 litres", "Breakdown T 123 ABC at Mbeya — tyre burst". In a group, breakdowns, repairs and accidents posted in the group are recorded automatically.
- GPS-history reports with an Excel file (daily movement, overspeed, night driving, geofence, driver performance, transit position) come from asking for them by name, e.g. "overspeed report yesterday". Point to these when the question is about a past day's driving.
- Do not add a note on how fresh the data is: one is added after your answer.`;

/** The rules, with what this person may be told about money. A manager (administrator) and a group the bot
    answers in get everything, so they are never told figures are kept from them. */
const systemFor = (finance: boolean) => BASE + '\n' + (finance
  ? '- Money is all in the data (revenue, profit, customers, and every expense and payment posted on a truck\'s file under TRUCK MONEY): give it whenever it is asked for. When a figure the question needs is not in the data, say only that it is not recorded, never that it is kept from anyone.'
  : '- Revenue, profit, customer and expense figures are not in this data: say finance figures are shared with managers only.');

/* ---------------- the brief ---------------- */

const clip = (s: unknown, n: number) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
/** A value worth writing: not empty and not a "—" / "not on file" placeholder. */
const known = (s: unknown) => { const t = String(s ?? '').trim(); return t && t !== '—' && !/not on file/i.test(t) ? t : ''; };
/** One record as "- a | b | c", leaving out the empty fields. */
const line = (...parts: unknown[]) => '- ' + parts.filter((p) => p !== false && p != null && p !== '' && p !== 0).map(String).join(' | ');

function whereOf(v: Vehicle) {
  if (v.border) return 'at ' + v.border.replace(/_/g, ' ') + ' border' + (v.borderSince ? ' since ' + date(v.borderSince, true) : '');
  if (v.inYard) return 'in the HQ yard';
  if (v.near) return 'near ' + v.near.name + (v.near.km ? ' (' + num(v.near.km) + ' km)' : '');
  return 'position unknown';
}

/** A trip's money, for the finance brief: "revenue $…, profit $…" ('' when the trip has none). */
const tripMoney = (t: Trip) => [t.revenue != null ? 'revenue ' + money(t.revenue) : '', t.profit != null ? 'profit ' + money(t.profit) : ''].filter(Boolean).join(', ');

function truckLine(w: Workspace, v: Vehicle, trip: Trip | undefined, driver: string | null, finance: boolean) {
  const parts = [
    v.plate, v.status, whereOf(v),
    v.lat != null && v.lng != null ? `coords ${v.lat.toFixed(5)},${v.lng.toFixed(5)}` : '',
    v.speed != null ? `speed ${num(v.speed)} km/h` : '',
    `GPS ${v.gps}${v.lastPing ? ', last fix ' + ago(v.lastPing) : ''}`,
    `driver ${driver || 'not known'}`,
    v.supervisor ? `supervisor ${v.supervisor}` : '',
    v.km24 != null ? `${num(v.km24)} km in 24 h` : '',
    v.owner ? `owner ${v.owner}` : '',
    trip ? `trip ${trip.id} ${trip.direction} ${trip.route || ''} for ${trip.customer || 'customer not stated'}, cargo ${trip.cargo || '—'}, ${trip.tstatus || trip.status}${trip.near ? ' (' + trip.near + ')' : ''}, day ${trip.day ?? '—'}${trip.health ? ' ' + trip.health : ''}${finance && tripMoney(trip) ? ', ' + tripMoney(trip) : ''}` : 'no active trip',
    trip?.eta ? `ETA${trip.etaTo ? ' ' + trip.etaTo : ''} ${trip.eta} (given in WhatsApp${trip.etaBy ? ' by ' + trip.etaBy : ''}${trip.etaAt ? ' ' + ago(trip.etaAt) : ''})` : '',
    trip?.why ? `latest remark${trip.waAt ? ' ' + ago(trip.waAt) : ''}${trip.waBy ? ' by ' + trip.waBy : ''}: "${clip(trip.why, 160)}"` : '',
  ];
  return '- ' + parts.filter(Boolean).join(' | ');
}

/** The workspace as plain text, for the model. */
export function fleetBrief(w: Workspace, finance: boolean, onFile: Receipt[] = []): string {
  const { db } = w;
  const now = Date.now();
  const drv = new Map(db.drivers.map((d) => [d.id, d.name]));
  const tripOf = new Map<string, Trip>();
  db.trips.filter((t) => ACTIVE.includes(t.status)).forEach((t) => { const o = tripOf.get(t.plate); if (!o || String(t.created) > String(o.created)) tripOf.set(t.plate, t); });
  const by: Record<string, number> = {};
  db.vehicles.forEach((v) => (by[v.status] = (by[v.status] || 0) + 1));
  const act = [...tripOf.values()];
  const out: string[] = [];
  const section = (title: string, lines: string[], empty = 'none') => out.push('', `## ${title}`, ...(lines.length ? lines : [empty]));

  out.push(
    `FLEET DATA · now ${date(new Date(now).toISOString(), true)} EAT · ` +
      (w.mode === 'demo' ? `demo snapshot of ${date(w.F?.meta.snapshot, true)}, not live` : w.live ? `live GPS updated ${date(w.live.at, true)}` : `records as of ${date(w.F?.meta.snapshot, true)}, live GPS not available`),
    `Trucks: ${db.vehicles.length} · ` + Object.entries(by).sort((a, b) => b[1] - a[1]).map(([s, n]) => `${s} ${n}`).join(', '),
    `Moving (over 5 km/h): ${db.vehicles.filter((v) => (v.speed || 0) > 5).length} · GPS online: ${db.vehicles.filter((v) => v.gps === 'Online').length} · at a border: ${db.vehicles.filter((v) => v.border).length} · in HQ yard: ${db.vehicles.filter((v) => v.inYard).length}`,
    `Active trips: ${act.length} (going ${act.filter((t) => t.direction === 'Going').length}, return ${act.filter((t) => t.direction === 'Return').length}) · past day ${FCL_RULE.allowed} (FCL allows ${FCL_RULE.allowed} days a round trip): ${act.filter((t) => (t.day || 0) > FCL_RULE.allowed).length}`,
  );

  const byPlate = (a: { plate: string }, b: { plate: string }) => a.plate.localeCompare(b.plate);
  const newest = <T,>(f: (x: T) => unknown) => (a: T, b: T) => String(f(b) || '').localeCompare(String(f(a) || ''));
  section('TRUCKS (one line each)', db.vehicles.slice().sort(byPlate).map((v) => truckLine(w, v, tripOf.get(v.plate), v.driverId ? drv.get(v.driverId) || null : null, finance)));

  section('TRUCK DETAILS', db.vehicles.slice().sort(byPlate).map((v) => line(
    v.plate, known([v.make, v.model, v.year].filter(known).join(' ')), v.owner && 'owner ' + v.owner, v.branch && 'branch ' + v.branch,
    v.trailer && 'trailer ' + v.trailer, v.chassis && 'chassis ' + v.chassis, v.odometer != null && 'odometer ' + num(v.odometer) + ' km',
    v.nextService && 'next service ' + v.nextService, v.tank && 'tank ' + v.tank + ' L', v.kpl && num(v.kpl, 1) + ' km/L',
    v.km7 != null && num(v.km7) + ' km in 7 days', v.km30 != null && num(v.km30) + ' km in 30 days', v.trips30 != null && v.trips30 + ' trips in 30 days',
    v.ins && `insurance ${v.ins.status || ''} ${v.ins.insurer || ''}${v.ins.end ? ' to ' + date(v.ins.end) : ''}${v.ins.premium ? ', premium ' + (v.ins.cur || '') + ' ' + num(v.ins.premium) : ''}`,
    v.oos && 'OUT OF SERVICE', v.fine?.has && `unpaid police fines ${v.fine.count || ''} (TZS ${num(v.fine.amount)})`,
    finance && (v.revenueMtd || v.costMtd) && `this month revenue ${money(v.revenueMtd)}, cost ${money(v.costMtd)}, profit ${money(v.profitMtd)}`,
  )));

  section(`DRIVERS (${db.drivers.length})`, db.drivers.slice().sort((a, b) => a.name.localeCompare(b.name)).map((d) => line(
    d.name, d.status, (d.plate || d.lastTruck) && 'truck ' + (d.plate || d.lastTruck), d.phone && 'phone ' + d.phone, known(d.nat) && 'nationality ' + d.nat,
    known(d.licClass) && 'licence ' + d.licClass, d.licNo && 'no. ' + d.licNo, d.licExpiry && 'licence expires ' + date(d.licExpiry), d.medExpiry && 'medical expires ' + date(d.medExpiry),
    d.score != null && 'score ' + d.score, d.ontime != null && 'on time ' + d.ontime + '%', d.kpl && num(d.kpl, 1) + ' km/L', d.harsh != null && 'harsh events ' + d.harsh,
    d.trips30 != null && d.trips30 + ' trips in 30 days', d.daysDriven != null && d.daysDriven + ' days driven', d.joined && 'since ' + date(d.joined), d.lastSeen && 'last seen ' + ago(d.lastSeen),
    finance && d.advance ? 'advance ' + money(d.advance) : '',
  )));

  section('CUSTOMERS', db.customers.slice().sort((a, b) => (b.trips || 0) - (a.trips || 0)).map((c) => line(
    c.name, known(c.industry), c.status, `${c.trips} trips` + (c.legs ? ' (' + Object.entries(c.legs).map(([k, n]) => `${k} ${n}`).join(', ') + ')' : ''),
    c.last && 'last trip ' + date(c.last), c.since && 'customer since ' + date(c.since), c.ontime != null && 'on time ' + c.ontime + '%',
    c.contact && 'contact ' + c.contact, c.phone && 'phone ' + c.phone, c.email && 'email ' + c.email, known(c.city) && 'city ' + c.city,
    finance && `revenue all years ${money(c.revenue)}, 2026 ${money(c.rev26)}`, finance && c.outstanding != null && 'outstanding ' + money(c.outstanding),
    finance && c.limit != null && 'credit limit ' + money(c.limit), finance && c.dso != null && 'DSO ' + c.dso + ' days',
  )));

  // every trip that is not running now (the running ones are on the truck lines), newest first
  const past = db.trips.filter((t) => !ACTIVE.includes(t.status)).sort(newest<Trip>((t) => t.delivered || t.created));
  section(`TRIP HISTORY (${past.length} trips, newest first)`, past.map((t) => line(
    t.id, t.plate, `${t.direction} ${t.route || ''}`.trim(), t.customer || 'customer not stated', t.cargo && 'cargo ' + t.cargo, t.driver && 'driver ' + t.driver,
    t.created && 'started ' + date(t.created), t.delivered ? 'delivered ' + date(t.delivered) : t.status, t.day != null && t.day + ' days',
    finance && tripMoney(t),
  )));

  const bd = (db.breakdowns || []).filter((b) => b.status !== 'Back on road').sort(newest((b) => b.reported));
  section('OPEN BREAKDOWNS', bd.map((b) => `- ${b.id} | ${b.plate} | ${clip(b.reason, 100)} | ${b.location || '—'} | reported ${date(b.reported, true)} (${ago(b.reported)}) | ${b.status} | mechanic ${b.mechanic || '—'}`));
  const fixed = (db.breakdowns || []).filter((b) => b.status === 'Back on road').sort(newest((b) => b.resolved || b.reported));
  section(`BREAKDOWN HISTORY (${fixed.length} back on road, newest first)`, fixed.map((b) => line(b.id, b.plate, clip(b.reason, 70), known(b.location), 'reported ' + date(b.reported), b.resolved && 'back on road ' + date(b.resolved), b.downH != null && 'down ' + num(b.downH) + ' h')));

  const jobs = db.jobCards.filter((j) => j.stage !== 'Closed').sort(newest((j) => j.opened));
  section('OPEN JOB CARDS', jobs.map((j) => `- ${j.id} | ${j.plate} | ${clip(j.issue, 120)} | ${j.stage} | ${j.prio} | opened ${date(j.opened)}`));
  const closedJobs = db.jobCards.filter((j) => j.stage === 'Closed').sort(newest((j) => j.opened));
  section(`CLOSED JOB CARDS (${closedJobs.length})`, closedJobs.map((j) => line(j.id, j.plate, clip(j.issue, 80), j.type, known(j.loc), 'opened ' + date(j.opened), j.fixed && 'fixed ' + date(j.fixed), j.daysDown != null && j.daysDown + ' days down', finance && j.cost && 'cost ' + money(j.cost))));

  // accidents, weighbridge (mizani), traffic and other charges: all of them
  const inc = (db.incidents || []).slice().sort(newest((i) => i.date));
  section(`INCIDENTS AND CHARGES (accidents, mizani, traffic…; all ${inc.length}, newest first)`, inc.map((i) => `- ${i.id} | ${i.plate} | ${clip(i.title, 80)}${i.detail ? ' · ' + clip(i.detail, 80) : ''} | ${i.status} | ${date(i.date)}${i.amount ? ' | ' + (i.cur || '') + ' ' + num(i.native ?? i.amount) : ''}${i.downDays ? ' | ' + i.downDays + ' days down' : ''}`));

  const alerts = db.notifications.filter((n) => !n.resolved).sort(newest((n) => n.time));
  section('OPEN ALERTS', alerts.slice(0, 160).map((n) => `- ${n.title}: ${clip(n.text, 140)} (${ago(n.time)})`).concat(alerts.length > 160 ? [`…and ${alerts.length - 160} more`] : []));

  const days = (x: string) => Math.floor((Date.parse(x) - now) / 864e5);
  const docs = db.documents.filter((x) => x.expiry);
  const fines = (w.F?.assets || []).filter((a) => a.fine && a.fine.has);
  section('COMPLIANCE', [
    ...docs.filter((x) => days(x.expiry) < 0).map((x) => `- insurance LAPSED: ${x.owner} · ended ${date(x.expiry)}`),
    ...docs.filter((x) => days(x.expiry) >= 0 && days(x.expiry) <= 30).map((x) => `- insurance ends in ${days(x.expiry)} days: ${x.owner} · ${date(x.expiry)}`),
    ...fines.map((a) => `- unpaid Tanzania Police fine: ${a.reg} · TZS ${num(a.fine.amount)}`),
    '(Only insurance expiry is held; road licence and permit dates are not in the data.)',
  ]);
  section(`INSURANCE POLICIES (${docs.length}, trucks and trailers)`, docs.slice().sort((a, b) => String(a.owner).localeCompare(String(b.owner))).map((x) => line(
    x.owner, x.kind, x.name, 'ends ' + date(x.expiry), x.renewal, x.note && 'policy ' + x.note, x.premium && 'premium ' + (x.cur || '') + ' ' + num(x.premium), x.oos && 'out of service')));

  const gate = (db.gateLog || []).slice().sort(newest((g) => g.time));
  section('HQ YARD GATE MOVEMENTS (newest first)', gate.map((g) => `- ${date(g.time, true)} | ${g.plate || '—'} | ${g.type}${g.driver ? ' | ' + g.driver : ''}${g.reason ? ' | ' + clip(g.reason, 60) : ''}${g.mins != null ? ' | ' + num(g.mins) + ' min' : ''}`));

  const stats = Object.entries(w.F?.borderStats || {});
  section('BORDER TIMES (GPS geofences, history)', stats.map(([b, s]) => `- ${b}: average ${s.avg != null ? num(s.avg, 1) + ' h' : '—'} over ${s.n ?? 0} crossings, longest ${s.max != null ? num(s.max) + ' h' : '—'}`));

  const lpos = db.lpos.slice().sort(newest((l) => l.issued));
  section('FUEL LPOs (newest first)', lpos.map((l) => `- ${l.id} | ${l.plate} | ${l.station || '—'} | ${l.approved ?? '—'} L approved${l.pumped != null ? ', ' + l.pumped + ' L pumped' : ''} | ${l.status} | issued ${date(l.issued as string)}`));

  if (finance) {
    const key = (t: Trip) => (t.delivered || t.created || '').slice(0, 7);
    const y = db.trips.filter((t) => t.fin && key(t) >= '2026-01');
    const r = sum(y, (t) => t.revenue), p = sum(y, (t) => t.profit);
    const months = new Map<string, Trip[]>();
    y.forEach((t) => { const k = key(t); months.set(k, [...(months.get(k) || []), t]); });
    section('FINANCE', [
      `Trip P&L 2026 (Finance register, ${y.length} trips): revenue ${money(r)}, core profit ${money(p)} (${r ? pct(p / r) : '—'} margin). Currency not confirmed by FCL Finance (magnitudes indicate USD).`,
      ...[...months.entries()].sort().map(([m, ts]) => { const rv = sum(ts, (t) => t.revenue), pf = sum(ts, (t) => t.profit); return `- ${m}: ${ts.length} trips, revenue ${money(rv)}, profit ${money(pf)} (${rv ? pct(pf / rv) : '—'})`; }),
      '(Per-trip revenue and profit are on the truck and trip-history lines, per-customer revenue under CUSTOMERS, where the Finance register has them.)',
    ]);
  }
  if (finance) moneySection(onFile, section);
  return out.join('\n');
}

/** How far back the expenses on the trucks' files go in the brief. */
const MONEY_DAYS = 31;

/** The expenses and payments posted on the trucks' files (Receipts & expenses: picked up from the WhatsApp
    groups or read from receipts) of the last MONEY_DAYS days, with each truck's totals today, this week and
    this month. Amounts stay in their own currency. */
function moneySection(all: Receipt[], section: (title: string, lines: string[], empty?: string) => void) {
  const today = eatDay();
  const [w0] = periodRange('week', today), [m0] = periodRange('month', today);
  const day = spentByTruck(all, today, today), week = spentByTruck(all, w0, today), month = spentByTruck(all, m0, today);
  const sum = (t: Spend, label: string) => `${label}: ${fmtCur(t.total, 'nothing')} spent on ${t.n} expenses` + (t.income.length ? `, money in ${fmtCur(t.income)}` : '') + (t.waiting ? ` (${t.waiting} more waiting to be checked, not counted)` : '');
  section(`TRUCK MONEY: totals (EAT days; today is ${today}; amounts in their own currency, no exchange rate)`, [
    sum(spendIn(all, today, today), 'Today'), sum(spendIn(all, w0, today), 'This week (from Monday ' + w0 + ')'), sum(spendIn(all, m0, today), 'This month (from ' + m0 + ')'),
    ...[...month.keys()].sort().map((p) => `- ${p}: today ${fmtCur(day.get(p)?.total || [], '0')} | this week ${fmtCur(week.get(p)?.total || [], '0')} | this month ${fmtCur(month.get(p)!.total)}`),
  ]);
  const recent = all.filter((r) => dayOfReceipt(r) >= addDays(today, -MONEY_DAYS)).sort((a, b) => dayOfReceipt(b).localeCompare(dayOfReceipt(a)));
  section(`TRUCK MONEY: every expense and payment of the last ${MONEY_DAYS} days, newest first (month-day | truck | type | what | amount | posted by)`, recent.flatMap((r) => {
    const flag = isIncome(r) ? 'MONEY IN' : r.checked ? '' : 'not checked yet';
    const by = r.wa ? 'by ' + (r.wa.who || '?') : clip(known(r.vendor) || 'receipt', 30);
    return (r.lines.length ? r.lines : [null]).map((l) => line(dayOfReceipt(r).slice(5), l && (l.plate || 'no truck'), flag, l && l.type, l && clip(l.description, 45), l && `${l.currency || ''} ${num(l.amount)}`.trim(), l?.litres ? l.litres + ' L' : '', by));
  }));
}

/** The expenses and payments on the trucks' files of the last MONEY_DAYS days (Supabase only; none in demo
    mode or when they cannot be read: the answer goes on without them). */
async function moneyOf(w: Workspace): Promise<Receipt[]> {
  const sb = w.mode === 'supabase' ? supabaseAdmin() : null;
  if (!sb) return [];
  const since = addDays(eatDay(), -MONEY_DAYS - 1);
  const { data, error } = await sb.from('receipts').select('data').or(`receipt_date.gte.${since},updated_at.gte.${since}`).limit(3000);
  if (error) { console.error('fleet-chat ask: receipts', error.message); return []; }
  return (data || []).map((r) => r.data as Receipt).filter((r) => r && Array.isArray(r.lines));
}

/* ---------------- the answer ---------------- */

export interface AskExtra {
  /** The person's previous question and the answer they got (direct chat). */
  previous?: { question: string; answer: string };
  /** The group's latest messages, oldest first (group chat). */
  group?: { name: string; sender: string; recent: { who: string; text: string; t: number }[] };
}

const hm = (t: number) => new Date(t + 3 * 36e5).toISOString().slice(11, 16);

interface GeminiPart { text?: string; thought?: boolean }
interface GeminiReply {
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  error?: { code?: number; message?: string; status?: string };
}

/** A failed call to Gemini, with words for the reply. */
export class AskError extends Error {
  constructor(message: string, readonly say: string, readonly retry = false) { super(message); }
}

/** Gemini's answer to a question, from the live data, with the freshness footer. Null when
    GEMINI_API_KEY is not set. Throws (AskError) when Gemini cannot be reached or gives no answer. */
export async function askFleet(c: Ctx, question: string, extra: AskExtra = {}): Promise<Reply | null> {
  if (!aiConfigured()) return null;
  const q = clip(question, 1500);
  const contents: { role: 'user' | 'model'; parts: { text: string }[] }[] = [];
  if (extra.previous?.question && extra.previous.answer) {
    contents.push({ role: 'user', parts: [{ text: clip(extra.previous.question, 1500) }] }, { role: 'model', parts: [{ text: clip(extra.previous.answer, 3000) }] });
  }
  const g = extra.group;
  const ask = g
    ? `This question was asked in the WhatsApp group "${g.name}" by ${g.sender || 'a member'}.` +
      (g.recent.length ? `\nThe group's latest messages, oldest first (for context only):\n${g.recent.map((m) => `[${hm(m.t)}] ${m.who || '?'}: ${clip(m.text, 300)}`).join('\n')}` : '') +
      `\n\nQuestion: ${q}`
    : q;
  contents.push({ role: 'user', parts: [{ text: ask }] });

  // money on the trucks' files, for those who may see finance
  const finance = c.role === 'manager';
  const onFile = finance ? await moneyOf(c.w) : [];
  // the rules, then the data: the same long start on every question, which Gemini can reuse
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: systemFor(finance) + '\n\n' + fleetBrief(c.w, finance, onFile) }] },
    contents,
    generationConfig: { maxOutputTokens: 8192 },
  });
  let j: GeminiReply;
  try {
    j = await callGemini(MODEL(), body, WAIT.first);
  } catch (e) {
    // too slow, busy, retired or empty: the quick model answers instead (a bad key would fail there too)
    if (!(e instanceof AskError) || !e.retry || FALLBACK() === MODEL()) throw e;
    console.warn('fleet-chat ask: ' + e.message + '; asking ' + FALLBACK());
    j = await callGemini(FALLBACK(), body, WAIT.fallback);
  }
  const cand = j.candidates?.[0];
  const blocked = j.promptFeedback?.blockReason || (cand && /SAFETY|BLOCKLIST|PROHIBITED|SPII/.test(cand.finishReason || '') ? cand.finishReason : '');
  if (blocked) return { status: 'ok', type: 'text', message: "I can't answer that one. Ask me about the trucks, trips, drivers, borders, breakdowns, fuel or compliance." };
  let text = forWhatsApp(answerText(j));
  if (text.length > MAX_CHARS) text = text.slice(0, MAX_CHARS).replace(/\n[^\n]*$/, '') + '\n…(shortened: ask about fewer trucks for the full list)';
  const map = oneTruck(c.w, q, text);
  return { status: 'ok', type: 'text', message: text + asOf(c.w), ...(map ? { map } : {}) };
}

/** The map of a truck (null without a GPS position). */
export function truckMap(w: Workspace, v: Vehicle): TruckMap | undefined {
  if (v.lat == null || v.lng == null) return undefined;
  // its running trip (the newest one) and its driver, for the card on the picture
  const trip = w.db.trips.filter((t) => t.plate === v.plate && ACTIVE.includes(t.status)).sort((a, b) => String(b.created).localeCompare(String(a.created)))[0];
  const driver = (v.driverId ? w.db.drivers.find((d) => d.id === v.driverId)?.name : '') || trip?.driver || '';
  return {
    lat: v.lat, lng: v.lng, plate: v.plate, where: whereOf(v), status: mapStatus(v), speed: v.speed, fix: v.lastPing, km24: v.km24,
    ...(driver ? { driver } : {}),
    ...(trip ? { route: [trip.direction, trip.route].filter(Boolean).join(' · '), trip: [trip.id, trip.day != null ? 'day ' + trip.day : '', trip.health || ''].filter(Boolean).join(' · ') } : {}),
  };
}

/** A message that is only a greeting, thanks or "what can you do": its answer's example questions may name
    a truck, which is no reason for a map. */
const SMALL_TALK = /^[\s\p{P}\p{S}]*(hi|hey|hello|hallo|helo|habari\w*|mambo|vipi|salam\w*|shikamoo|asante\w*|thanks?|thank you|thx|ok(ay)?|good (morning|afternoon|evening|night)|what can you do|help|msaada)[\s\p{P}\p{S}]*$/iu;
/** A question that asks where a truck is, or asks for its map or picture: only these get the picture (a
    picture with every answer about a truck was too many). English and Swahili. */
export const WANTS_MAP = /\b(where|whereabouts|location|locate|position|map|maps|snapshot|picture|pic|photo|image|track(?:ing)?|trail|wapi|ramani|eneo|mahali|picha)\b/i;

/** When a question asks where one fleet truck is (or for its map) and the answer is about that truck, its
    map. A question that names truck numbers gets a map only of a truck it named. */
function oneTruck(w: Workspace, question: string, text: string): TruckMap | undefined {
  if (SMALL_TALK.test(question) || !WANTS_MAP.test(question)) return undefined;
  const key = (p: string) => p.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const said = new Set([...text.matchAll(/\bT\s?\d{3}\s?[A-Z]{3}\b/gi)].map((m) => key(m[0])));
  if (said.size !== 1) return undefined;
  const [p] = said;
  const v = w.db.vehicles.find((x) => key(x.plate) === p);
  if (!v) return undefined;
  const asked = question.match(/\d{3}/g);
  return !asked || asked.includes(p.slice(1, 4)) ? truckMap(w, v) : undefined;
}

/** The answer's text (thought parts are the model's reasoning, not the answer). */
const answerText = (j: GeminiReply) => (j.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('').trim();

/** Markdown the model may still write, in WhatsApp's own formatting: **bold** → *bold*, headings → bold
    lines, "- " / "* " bullets → •. */
export const forWhatsApp = (t: string) => t
  .replace(/\*\*(.+?)\*\*/g, '*$1*')
  .replace(/__(.+?)__/g, '_$1_')
  .replace(/^#{1,6}\s+(.+)$/gm, '*$1*')
  .replace(/^(\s*)[-*]\s+/gm, '$1• ');

/** One generateContent call. Throws AskError; retry = another model may do better. */
async function callGemini(model: string, body: string, ms: number): Promise<GeminiReply> {
  let r: Response;
  try {
    r = await fetch(GEMINI + encodeURIComponent(model) + ':generateContent', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY! },
      body,
      signal: AbortSignal.timeout(ms),
    });
  } catch (e) {
    const timeout = (e as Error).name === 'TimeoutError' || (e as Error).name === 'AbortError';
    throw new AskError(model + ': ' + (timeout ? 'no answer within ' + ms / 1000 + ' s' : (e as Error).message), timeout ? 'it took too long' : 'Gemini could not be reached', true);
  }
  const j = (await r.json().catch(() => ({}))) as GeminiReply;
  if (!r.ok) {
    const msg = model + ' ' + r.status + ': ' + (j.error?.message || '').slice(0, 200);
    if ((r.status === 400 && /api key/i.test(j.error?.message || '')) || r.status === 401 || r.status === 403) throw new AskError(msg, 'the Gemini key on the server is not valid');
    if (r.status === 429) throw new AskError(msg, 'too many questions at once', true);
    if (r.status === 404) throw new AskError(msg, 'the Gemini model "' + model + '" was not found', true);
    throw new AskError(msg, 'Gemini answered ' + r.status, r.status >= 500);
  }
  const cand = j.candidates?.[0];
  const blocked = j.promptFeedback?.blockReason || /SAFETY|BLOCKLIST|PROHIBITED|SPII/.test(cand?.finishReason || '');
  if (!blocked && !answerText(j)) throw new AskError(model + ': empty answer (' + (cand?.finishReason || 'no candidate') + ')', 'the answer came back empty', true);
  return j;
}

/** Why the AI answer failed, in words for the reply. */
export const askError = (e: unknown): string => (e instanceof AskError ? e.say : (e as Error).message);

/** The question in the params: the message itself. */
export const questionOf = (p: Params) => String(p.incoming_message || p.question || '').trim();
