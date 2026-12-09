/* GPS-history reports for the WhatsApp assistant: the same calculations and Excel workbooks as the
   Reports page (src/pages/reports/data.ts and books.ts). The reply carries a short summary and a
   signed link to the .xlsx, which WhatsApp downloads and sends as a document. */
import { RP_DEFAULT, addDays, dm, driverPerf, firstDay, general, hm, nights, periodText, today, transitData, visits, TRANSIT_STAGES, type Ctx as RpCtx, type Period, type RpState } from '../../src/pages/reports/data';
import { driverBook, generalBook, geofenceBook, nightBook, overspeedBook, statusBook, transitBook, type Book } from '../../src/pages/reports/books';
import type { Db, FclRaw } from '../../src/data/types';
import { num } from '../../src/lib/format';
import { signToken } from './auth';
import type { Ctx, Params, Reply } from './intents';

export type BookId = 'general' | 'overspeed' | 'night' | 'geofence' | 'drivers' | 'status' | 'transit';
export interface FileReq { book: BookId; s: Partial<RpState>; p: Period }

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

const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** "yesterday", "today", "12-09-0000", "12-09-2026", "2026-09-12", "12 September" → YYYY-MM-DD (EAT), relative to the data's own today. */
export function parseDay(F: FclRaw, x: string | undefined): string | null {
  const t = today(F);
  const v = String(x || '').trim().toLowerCase();
  if (!v || v === 'yesterday') return addDays(t, -1);
  if (v === 'today') return t;
  if (ISO.test(v)) return v;
  let m = v.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) return (m[3] === '0000' ? t.slice(0, 4) : m[3]) + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  m = v.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3})[a-z]*\.?(?:\s+(\d{4}))?$/);
  if (m && MONTHS.includes(m[2])) return (m[3] || t.slice(0, 4)) + '-' + String(MONTHS.indexOf(m[2]) + 1).padStart(2, '0') + '-' + m[1].padStart(2, '0');
  return null;
}

function periodOf(F: FclRaw, p: Params): Period | string {
  const lo = firstDay(F), hi = today(F);
  let from: string | null, to: string | null;
  if (p.date_from || p.date_to) { from = parseDay(F, p.date_from || p.date_to); to = parseDay(F, p.date_to || p.date_from); }
  else if (/week|7 days/i.test(String(p.date || p.time_range || ''))) { from = addDays(hi, -6); to = hi; }
  else if (/month|30 days/i.test(String(p.date || p.time_range || ''))) { from = addDays(hi, -29); to = hi; }
  else from = to = parseDay(F, p.date);
  if (!from || !to) return `I could not read the date "${p.date || p.date_from}". Try "yesterday", "12 September" or "2026-11-30".`;
  if (from > to) [from, to] = [to, from];
  if (to < lo || from > hi) return `The GPS history in FCL Fleet covers ${dm(lo)} – ${dm(hi)} ${hi.slice(0, 4)}. Ask for a day in that range.`;
  from = from < lo ? lo : from; to = to > hi ? hi : to;
  return { from, to, label: from === to ? dm(from) : dm(from) + ' – ' + dm(to) };
}

/* ---------------- intents ---------------- */

function setup(c: Ctx, p: Params): { rc: RpCtx; per: Period } | Reply {
  const F = c.w.F;
  if (!F || !F.gpsDays) return { status: 'not_found', type: 'text', message: 'The FCL data loaded on the server has no GPS history, so this report is not available.' };
  const per = periodOf(F, p);
  if (typeof per === 'string') return { status: 'not_found', type: 'text', message: per };
  const s: RpState = { ...RP_DEFAULT };
  const plate = String(p.vehicle_plate || '').trim();
  if (plate && plate.toLowerCase() !== 'all') {
    const v = c.w.db.vehicles.find((x) => x.plate.replace(/\s/g, '').toUpperCase() === plate.replace(/\s/g, '').toUpperCase());
    if (!v) return { status: 'not_found', type: 'text', message: `I could not find a truck with plate "${plate}".` };
    s.scope = 'truck'; s.truck = v.plate;
  }
  return { rc: { F, db: c.w.db, s }, per };
}

function withFile(c: Ctx, book: BookId, s: Partial<RpState>, per: Period, message: string): Reply {
  const b = buildBook(c.w.F!, c.w.db, { book, s, p: per });
  const req = { book, s: { scope: s.scope, truck: s.truck }, p: per } satisfies FileReq;
  const token = signToken(req);
  return { status: 'ok', type: 'file', message, file: { url: c.origin + '/api/fleet-chat-file?t=' + token, filename: b.file, req } };
}

const top = <T,>(rows: T[], n: number, line: (r: T) => string) => rows.slice(0, n).map(line).join('\n');
const scopeText = (s: RpState) => (s.scope === 'truck' ? ' · ' + s.truck : ' · all trucks');

function movement(c: Ctx, p: Params): Reply {
  const r = setup(c, p); if ('status' in r) return r;
  const rows = general(r.rc, r.per).sort((a, b) => b.km - a.km);
  const km = rows.reduce((a, x) => a + x.km, 0);
  const msg = `*Daily movement report* · ${periodText(r.per)}${scopeText(r.rc.s)}\n${rows.length} ${rows.length === 1 ? 'row' : 'rows'} with movement · ${num(km)} km in total\n` +
    (rows.length ? 'Most distance:\n' + top(rows, 5, (x) => `• ${x.plate} · ${num(x.km)} km · ${x.startLoc} → ${x.endLoc}`) : 'No GPS movement in this period.') + '\n\nFull report attached (Excel).';
  return withFile(c, 'general', r.rc.s, r.per, msg);
}

function overspeed(c: Ctx, p: Params): Reply {
  const r = setup(c, p); if ('status' in r) return r;
  const lim = r.rc.s.limit;
  const rows = general(r.rc, r.per).filter((x) => x.os > 0).sort((a, b) => b.mx - a.mx);
  const msg = `*Overspeed report* · ${periodText(r.per)}${scopeText(r.rc.s)} · limit ${lim} km/h\n` +
    (rows.length ? `${rows.length} truck${rows.length === 1 ? "" : "s"} overspeeding · ${rows.reduce((a, x) => a + x.os, 0)} incidents\nHighest speeds:\n` + top(rows, 5, (x) => `• ${x.plate} · ${x.mx} km/h · ${x.os} incident${x.os > 1 ? 's' : ''}${x.driver ? ' · ' + x.driver : ''}`) : `No overspeeding above ${lim} km/h.`) +
    '\n\nFull report attached (Excel).';
  return withFile(c, 'overspeed', r.rc.s, r.per, msg);
}

function night(c: Ctx, p: Params): Reply {
  const r = setup(c, p); if ('status' in r) return r;
  const rows = nights(r.rc, r.per).sort((a, b) => b.km - a.km);
  const br = rows.filter((x) => x.breach);
  const msg = `*Night driving report* · ${periodText(r.per)}${scopeText(r.rc.s)} · after ${r.rc.s.curfew}:00 EAT\n` +
    (rows.length ? `${br.length} curfew breach${br.length === 1 ? '' : 'es'} · ${rows.length - br.length} short moves\n` + top(br, 6, (x) => `• ${x.plate} · ${dm(x.date)} · drove until ${hm(x.last)} · ${x.km} km`) : 'No night driving.') +
    '\n\nFull report attached (Excel).';
  return withFile(c, 'night', r.rc.s, r.per, msg);
}

function geofence(c: Ctx, p: Params): Reply {
  const r = setup(c, p); if ('status' in r) return r;
  const all = visits(r.rc, r.per);
  const bord = all.filter((v) => v.kind === 'Border' && v.exit);
  const inside = all.filter((v) => !v.exit);
  const msg = `*Geofence report* · ${periodText(r.per)}${scopeText(r.rc.s)}\n${all.length} visits (HQ yard and borders) · ${bord.length} border crossings completed` +
    (bord.length ? ` · average ${num(bord.reduce((a, v) => a + v.dur, 0) / bord.length, 1)} h, longest ${Math.max(...bord.map((v) => v.dur))} h` : '') +
    (inside.length ? `\nStill inside at data time:\n` + top(inside, 8, (v) => `• ${v.plate} · ${v.zone} · ${v.dur} h`) : '') + '\n\nFull report attached (Excel).';
  return withFile(c, 'geofence', r.rc.s, r.per, msg);
}

function drivers(c: Ctx, p: Params): Reply {
  const r = setup(c, p); if ('status' in r) return r;
  const all = driverPerf(r.rc, r.per).sort((a, b) => a.score - b.score);
  const msg = `*Driver performance* · ${periodText(r.per)}\n${all.length} drivers named on the GPS units` +
    (all.length ? `\nLowest scores:\n` + top(all, 5, (d) => `• ${d.name || 'Unnamed'} · ${d.score} (${d.grade}) · ${d.os} overspeed, ${d.nights} night drives`) : '') + '\n\nFull report attached (Excel).';
  return withFile(c, 'drivers', r.rc.s, r.per, msg);
}

function transit(c: Ctx): Reply {
  const F = c.w.F;
  if (!F) return { status: 'not_found', type: 'text', message: 'No FCL data is loaded on the server.' };
  const data = transitData(F, c.w.db);
  const perf = data.filter((x) => !x.np);
  const per: Period = { from: today(F), to: today(F), label: dm(today(F)) };
  const lines = TRANSIT_STAGES.map((st) => [st, perf.filter((x) => x.stage === st).length] as const).filter(([, n]) => n).map(([st, n]) => `• ${st}: ${n}`);
  const msg = `*Transit position* · ${dm(today(F))}\n${lines.join('\n')}\nNon-performing: ${data.length - perf.length} · Total: ${data.length}\n\nTruck-by-truck detail attached (Excel).`;
  return withFile(c, 'transit', {}, per, msg);
}

export const REPORT_INTENTS = {
  daily_movement_report: movement,
  overspeed_report: overspeed,
  night_driving_report: night,
  geofence_report: geofence,
  driver_performance_report: drivers,
  transit_position_report: transit,
};
