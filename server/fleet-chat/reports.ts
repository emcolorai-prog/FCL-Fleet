/* GPS-history reports for the WhatsApp assistant: the same calculations and Excel workbooks as the
   Reports page (src/pages/reports/data.ts and books.ts). The reply carries a short summary and a
   signed link to the .xlsx, which WhatsApp downloads and sends as a document. */
import { RP_DEFAULT, addDays, dm, driverPerf, eatDate, general, hm, nights, periodText, today, transitData, visits, TRANSIT_STAGES, type Ctx as RpCtx, type Period, type RpState } from '../../src/pages/reports/data';
import { driverBook, generalBook, geofenceBook, nightBook, overspeedBook, statusBook, transitBook, type Book } from '../../src/pages/reports/books';
import type { Db, FclRaw } from '../../src/data/types';
import { num } from '../../src/lib/format';
import { signToken } from './auth';
import type { Ctx, Params, Reply } from './intents';
import type { Workspace } from './data';
import { coverage, dayRanges, reportData } from './liveReports';
import { isFuture, readPeriod } from '../../src/lib/dateWords';

export type BookId = 'general' | 'overspeed' | 'night' | 'geofence' | 'drivers' | 'status' | 'transit';
export interface FileReq { book: BookId; s: Partial<RpState>; p: Period }

/** Builds a workbook from a (signed) file request, with the live GPS history for its period. */
export async function bookFor(w: Workspace, r: FileReq): Promise<Book> {
  return buildBook(await reportData(w, r.book === 'status' || r.book === 'transit' ? undefined : r.p), w.db, r);
}

/** Builds a workbook from a (signed) file request. */
export function buildBook(F: FclRaw, db: Db, r: FileReq): Book {
  const c: RpCtx = { F, db, s: { ...RP_DEFAULT, ...r.s } };
  switch (r.book) {
    case 'general': return generalBook(c, r.p);
    case 'overspeed': return overspeedBook(c, r.p);
    case 'night': return nightBook(c, r.p);
    case 'geofence': return geofenceBook(c, r.p);
    case 'drivers': return driverBook(c, r.p);
    case 'status': return statusBook(F, db);
    case 'transit': return transitBook(F, db);
  }
}

/* ---------------- dates ---------------- */

/** "yesterday", "today", "12-09-0000", "12-09-2026", "2026-09-12", "12 September" … → YYYY-MM-DD (EAT),
    counted from `t` (today). Null when the text names no day. */
export function parseDay(t: string, x: string | undefined): string | null {
  const r = readPeriod(String(x || ''), t);
  return r ? r.from : null;
}

/** Period words from the request: the AI's date fields first, then the message itself. Default: yesterday. */
function wordsOf(p: Params): { from?: string; to?: string; text?: string; said: string } {
  if (p.date_from || p.date_to) return { from: p.date_from || p.date_to, to: p.date_to || p.date_from, said: [p.date_from, p.date_to].filter(Boolean).join(' – ') };
  const given = [p.date, p.time_range].filter(Boolean).join(' ').trim();
  return { text: given, said: given || String(p.incoming_message || '') };
}

async function periodOf(w: Workspace, p: Params): Promise<Period | string> {
  const F = w.F!;
  const cov = await coverage(w);
  const t = cov.hi;
  const ask = wordsOf(p);
  if (isFuture(ask.said) || isFuture(String(p.incoming_message || ''))) return `That day has not come yet. Ask for today, yesterday or an earlier day (GPS history: ${cov.text}).`;
  let r: { from: string; to: string } | null = null;
  if (ask.from) {
    const a = readPeriod(ask.from, t), b = readPeriod(ask.to || ask.from, t);
    if (a && b) r = { from: a.from, to: b.to };
  } else if (ask.text) r = readPeriod(ask.text, t);
  // the AI may leave the date out or pass words it did not understand: read the message itself
  if (!r) r = readPeriod(String(p.incoming_message || ''), t);
  if (!r && (ask.from || ask.text)) return `I could not read the date "${ask.said}". Try "yesterday", "3 days ago", "last week", "5 Dec" or "05/12/2026".`;
  if (!r) r = { from: addDays(t, -1), to: addDays(t, -1) };
  let { from, to } = r;
  if (from > to) [from, to] = [to, from];
  if (from > t) return `That day has not come yet. GPS history: ${cov.text}.`;
  if (to < cov.lo) return `The GPS history in FCL Fleet starts on ${dm(cov.lo)} ${cov.lo.slice(0, 4)}. GPS history: ${cov.text}.`;
  from = from < cov.lo ? cov.lo : from; to = to > t ? t : to;
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  const missing = days.filter((d) => !cov.has(d));
  const label = from === to ? dm(from) : dm(from) + ' – ' + dm(to);
  if (missing.length === days.length) return `There is no GPS history for ${label}${F.meta.gpsTo && to > eatDate(Date.parse(F.meta.gpsTo)) ? ': live tracking was not running then' : ''}. GPS history: ${cov.text}.`;
  const per: Period & { note?: string } = { from, to, label };
  if (missing.length) per.note = `No GPS for ${dayRanges(missing)}: ${missing.length === 1 ? 'that day is' : 'those days are'} not in the report.`;
  if (w.live && to === t) per.note = [per.note, `Today is counted to ${hm(minuteNow())} EAT.`].filter(Boolean).join(' ');
  return per;
}
const minuteNow = () => Math.floor(((Date.now() + 3 * 36e5) % 864e5) / 6e4);

/* ---------------- intents ---------------- */

async function setup(c: Ctx, p: Params): Promise<{ rc: RpCtx; per: Period } | Reply> {
  if (!c.w.F || !c.w.F.gpsDays) return { status: 'not_found', type: 'text', message: 'The FCL data loaded on the server has no GPS history, so this report is not available.' };
  const per = await periodOf(c.w, p);
  if (typeof per === 'string') return { status: 'not_found', type: 'text', message: per };
  const F = await reportData(c.w, per);
  const s: RpState = { ...RP_DEFAULT };
  const plate = String(p.vehicle_plate || '').trim();
  if (plate && plate.toLowerCase() !== 'all') {
    const v = c.w.db.vehicles.find((x) => x.plate.replace(/\s/g, '').toUpperCase() === plate.replace(/\s/g, '').toUpperCase());
    if (!v) return { status: 'not_found', type: 'text', message: `I could not find a truck with plate "${plate}".` };
    s.scope = 'truck'; s.truck = v.plate;
  }
  return { rc: { F, db: c.w.db, s }, per };
}

function withFile(c: Ctx, F: FclRaw, book: BookId, s: Partial<RpState>, per: Period & { note?: string }, message: string): Reply {
  const b = buildBook(F, c.w.db, { book, s, p: per });
  const req = { book, s: { scope: s.scope, truck: s.truck }, p: { from: per.from, to: per.to, label: per.label } } satisfies FileReq;
  if (per.note) message = message.replace(/\n\n(Full report|Truck-by-truck)/, `\n_${per.note}_\n\n$1`);
  const token = signToken(req);
  return { status: 'ok', type: 'file', message, file: { url: c.origin + '/api/fleet-chat-file?t=' + token, filename: b.file, req } };
}

const top = <T,>(rows: T[], n: number, line: (r: T) => string) => rows.slice(0, n).map(line).join('\n');
const scopeText = (s: RpState) => (s.scope === 'truck' ? ' · ' + s.truck : ' · all trucks');

async function movement(c: Ctx, p: Params): Promise<Reply> {
  const r = await setup(c, p); if ('status' in r) return r;
  const rows = general(r.rc, r.per).sort((a, b) => b.km - a.km);
  const km = rows.reduce((a, x) => a + x.km, 0);
  const msg = `*Daily movement report* · ${periodText(r.per)}${scopeText(r.rc.s)}\n${rows.length} ${rows.length === 1 ? 'row' : 'rows'} with movement · ${num(km)} km in total\n` +
    (rows.length ? 'Most distance:\n' + top(rows, 5, (x) => `• ${x.plate} · ${num(x.km)} km · ${x.startLoc} → ${x.endLoc}`) : 'No GPS movement in this period.') + '\n\nFull report attached (Excel).';
  return withFile(c, r.rc.F, 'general', r.rc.s, r.per, msg);
}

async function overspeed(c: Ctx, p: Params): Promise<Reply> {
  const r = await setup(c, p); if ('status' in r) return r;
  const lim = r.rc.s.limit;
  const rows = general(r.rc, r.per).filter((x) => x.os > 0).sort((a, b) => b.mx - a.mx);
  const msg = `*Overspeed report* · ${periodText(r.per)}${scopeText(r.rc.s)} · limit ${lim} km/h\n` +
    (rows.length ? `${rows.length} truck${rows.length === 1 ? "" : "s"} overspeeding · ${rows.reduce((a, x) => a + x.os, 0)} incidents\nHighest speeds:\n` + top(rows, 5, (x) => `• ${x.plate} · ${x.mx} km/h · ${x.os} incident${x.os > 1 ? 's' : ''}${x.driver ? ' · ' + x.driver : ''}`) : `No overspeeding above ${lim} km/h.`) +
    '\n\nFull report attached (Excel).';
  return withFile(c, r.rc.F, 'overspeed', r.rc.s, r.per, msg);
}

async function night(c: Ctx, p: Params): Promise<Reply> {
  const r = await setup(c, p); if ('status' in r) return r;
  const rows = nights(r.rc, r.per).sort((a, b) => b.km - a.km);
  const br = rows.filter((x) => x.breach);
  const msg = `*Night driving report* · ${periodText(r.per)}${scopeText(r.rc.s)} · after ${r.rc.s.curfew}:00 EAT\n` +
    (rows.length ? `${br.length} curfew breach${br.length === 1 ? '' : 'es'} · ${rows.length - br.length} short moves\n` + top(br, 6, (x) => `• ${x.plate} · ${dm(x.date)} · drove until ${hm(x.last)} · ${x.km} km`) : 'No night driving.') +
    '\n\nFull report attached (Excel).';
  return withFile(c, r.rc.F, 'night', r.rc.s, r.per, msg);
}

async function geofence(c: Ctx, p: Params): Promise<Reply> {
  const r = await setup(c, p); if ('status' in r) return r;
  const all = visits(r.rc, r.per);
  const bord = all.filter((v) => v.kind === 'Border' && v.exit);
  const inside = all.filter((v) => !v.exit);
  const msg = `*Geofence report* · ${periodText(r.per)}${scopeText(r.rc.s)}\n${all.length} visits (HQ yard and borders) · ${bord.length} border crossings completed` +
    (bord.length ? ` · average ${num(bord.reduce((a, v) => a + v.dur, 0) / bord.length, 1)} h, longest ${Math.max(...bord.map((v) => v.dur))} h` : '') +
    (inside.length ? `\nStill inside at data time:\n` + top(inside, 8, (v) => `• ${v.plate} · ${v.zone} · ${v.dur} h`) : '') + '\n\nFull report attached (Excel).';
  return withFile(c, r.rc.F, 'geofence', r.rc.s, r.per, msg);
}

async function drivers(c: Ctx, p: Params): Promise<Reply> {
  const r = await setup(c, p); if ('status' in r) return r;
  const all = driverPerf(r.rc, r.per).sort((a, b) => a.score - b.score);
  const msg = `*Driver performance* · ${periodText(r.per)}\n${all.length} drivers named on the GPS units` +
    (all.length ? `\nLowest scores:\n` + top(all, 5, (d) => `• ${d.name || 'Unnamed'} · ${d.score} (${d.grade}) · ${d.os} overspeed, ${d.nights} night drives`) : '') + '\n\nFull report attached (Excel).';
  return withFile(c, r.rc.F, 'drivers', r.rc.s, r.per, msg);
}

async function transit(c: Ctx): Promise<Reply> {
  if (!c.w.F) return { status: 'not_found', type: 'text', message: 'No FCL data is loaded on the server.' };
  const F = await reportData(c.w);
  const data = transitData(F, c.w.db);
  const perf = data.filter((x) => !x.np);
  const per: Period = { from: today(F), to: today(F), label: dm(today(F)) };
  const lines = TRANSIT_STAGES.map((st) => [st, perf.filter((x) => x.stage === st).length] as const).filter(([, n]) => n).map(([st, n]) => `• ${st}: ${n}`);
  const msg = `*Transit position* · ${dm(today(F))}\n${lines.join('\n')}\nNon-performing: ${data.length - perf.length} · Total: ${data.length}\n\nTruck-by-truck detail attached (Excel).`;
  return withFile(c, F, 'transit', {}, per, msg);
}

export const REPORT_INTENTS = {
  daily_movement_report: movement,
  overspeed_report: overspeed,
  night_driving_report: night,
  geofence_report: geofence,
  driver_performance_report: drivers,
  transit_position_report: transit,
};
