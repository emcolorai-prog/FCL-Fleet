/* FCL's trackers, filled by FCL Fleet: the same sheets and the same columns as the seven Excel workbooks, each
   value with where it came from. While both run side by side a value FCL Fleet has wins over the typed one, and
   the typed one is kept beside it so the two can be compared; a column it has nothing for shows what staff
   typed. Worked out on every read from records already saved: nothing here writes. Pure. */
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Db, FclRaw, Trip } from '../../data/types';
import { GPS_SOURCE } from '../gpsTrips';
import { healthOf } from '../liveData';
import type { RType, Receipt } from '../receiptTypes';
import { siteById, siteNamed } from '../sites';
import { STOP_MIN, placeName, type Visit } from '../siteVisits';
import { dayOfReceipt, fuelSpend, isIncome } from '../spend';
import { fuelRecs } from '../fuel';
import { allocations, podsCollected, type WaMsg } from './messages';
import { tripDates, type AutoTrip } from './tripDates';

/** gps: live GPS · wa: a group message · paper: a receipt or payment posted in a group · calc: worked out from
    the row · file: entered once on the truck or trip in the app · excel: typed in the workbook. */
export type Src = 'gps' | 'wa' | 'paper' | 'calc' | 'file' | 'excel';
export interface Cell { v: string | number | null; src?: Src; /** What the workbook says, when it says something else. */ typed?: string | number; /** Where it was read, for the hover text. */ note?: string }
export interface Row { id: string; cells: Record<string, Cell>; /** Not in the workbook: FCL Fleet made the row. */ made?: boolean }
export type TrackerId = 'trips' | 'breakdowns' | 'fines' | 'claims' | 'finance' | 'master' | 'ledger';
export interface Tracker { id: TrackerId; label: string; book: string; columns: string[]; rows: Row[] }
export interface Inputs { db: Db; F: FclRaw; visits: Visit[]; msgs: WaMsg[]; receipts: Receipt[]; now: number }

const DAY = 864e5, EAT = 3 * 36e5;
/** Day in East Africa Time, as the sheets keep dates. */
export const dayOf = (t: string | number | null | undefined): string | null => {
  if (t == null || t === '') return null;
  if (typeof t === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const n = typeof t === 'number' ? t : Date.parse(t);
  return isNaN(n) ? null : new Date(n + EAT).toISOString().slice(0, 10);
};
export const daysBetween = (a: string | null | undefined, b: string | null | undefined): number | null => (a && b ? Math.round((Date.parse(b) - Date.parse(a)) / DAY) : null);
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const r2 = (n: number) => Math.round(n * 100) / 100;
const clip = (s: unknown, n = 220) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };
const key = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z0-9.]/g, '');

/** Do the two say the same? Dates a day apart do: staff type the day they heard of it. */
export function agrees(a: unknown, b: unknown): boolean {
  if (isDay(a) && isDay(b)) return Math.abs(daysBetween(a, b)!) <= 1;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 0.01 * Math.max(1, Math.abs(b));
  return key(a) === key(b);
}
const has = (v: unknown): v is string | number => v != null && v !== '';
/** The cell: FCL Fleet's value when it has one (with the typed one beside it when they differ), else the typed one. */
function cell(auto: string | number | null | undefined, src: Src, typed: string | number | null | undefined, note?: string): Cell {
  if (!has(auto)) return has(typed) ? { v: typed, src: 'excel' } : { v: null };
  return { v: auto, src, ...(has(typed) && !agrees(auto, typed) ? { typed } : {}), ...(note ? { note } : {}) };
}
const typedOnly = (v: unknown): Cell => (has(v) ? { v: v as string | number, src: 'excel' } : { v: null });

/* ---------- 1. FCL Trip Tracker ---------- */
const TRIP_COLS = ['Trip Ref', 'Truck', 'Trailer', 'Dangler', 'Driver', 'Client', 'Trip No', 'Status', 'Current Location', 'Workshop In', 'Workshop Out', 'OB Cargo', 'OB Loading Point', 'OB Tons', 'OB Destination', 'OB Arrive Loading', 'OB Loading Date', 'OB Exit Port', 'OB Start Date', 'OB Tunduma In', 'OB Tunduma Out', 'OB Nakonde In', 'OB Nakonde Out', 'OB Kasumbalesa 114 In', 'OB Kasumbalesa 114 Out', 'OB Kasumbalesa 200 In', 'OB Kasumbalesa 200 Out', 'OB Whisky In', 'OB Whisky Out', 'OB Arrive Offloading', 'OB Offloaded', 'OB POD', 'IB Allocation Mine', 'IB Client', 'IB Cargo', 'IB Tons', 'IB Destination', 'IB Arrive Mine', 'IB Loaded Mine', 'IB Docs eSeal', 'IB Exit Mine', 'IB Lubumbashi In', 'IB Lubumbashi Out', 'IB Whisky In', 'IB Whisky Out', 'IB Kasumbalesa 200 In', 'IB Kasumbalesa 200 Out', 'IB Kasumbalesa 114 In', 'IB Kasumbalesa 114 Out', 'IB Nakonde In', 'IB Nakonde Out', 'IB Tunduma In', 'IB Tunduma Out', 'IB Arrive Offloading', 'IB Offloaded', 'Remarks', 'Delay Reason', 'Loading Wait Days', 'Trip Age Days', 'Days Since Mine Loading', 'Days At Current Location', 'Trip Flag', 'Data Check', 'Check Note'];
const TYPED_DATE: Record<string, string> = { 'Workshop In': 'wsIn', 'Workshop Out': 'wsOut', 'OB Arrive Loading': 'atLoading', 'OB Loading Date': 'loaded', 'OB Exit Port': 'exitPort', 'OB Start Date': 'start', 'OB Arrive Offloading': 'atOffload', 'OB Offloaded': 'offloaded', 'OB POD': 'pod', 'IB Arrive Mine': 'atMine', 'IB Loaded Mine': 'loadedMine', 'IB Docs eSeal': 'eseal', 'IB Exit Mine': 'escortExit', 'IB Arrive Offloading': 'atOffloadRet', 'IB Offloaded': 'offloadedRet' };
const DATE_COLS = TRIP_COLS.filter((c) => TYPED_DATE[c] || / (In|Out)$/.test(c));
/** The dates in the order a trip goes through them, for the data check. */
const IN_ORDER = DATE_COLS.filter((c) => !/^(OB POD|IB Docs eSeal)$/.test(c));

/** The typed date of a Trip Tracker column, from the tracker as the sync keeps it. */
function typedDate(tr: any, col: string): string | null {
  const k = TYPED_DATE[col];
  if (k) return tr?.dates?.[k] || null;
  const m = col.match(/^(OB|IB) (Tunduma|Nakonde|Kasumbalesa|Whisky|Lubumbashi) ?(114|200)? (In|Out)$/);
  if (!m) return null;
  const c = (tr?.cps || []).find((x: any) => x.leg === (m[1] === 'OB' ? 'Going' : 'Return') && x.name.startsWith(m[2]) && (!m[3] || String(x.point) === m[3]));
  return dayOf(c?.[m[4] === 'In' ? 'in' : 'out']);
}

interface TruckTrip { plate: string; auto: AutoTrip; tr: any; trip: Trip | undefined; row: Row; typedTrip: boolean }
const ACTIVE = new Set(['Loading', 'In transit', 'At border']);

function truckTrips(I: Inputs): TruckTrip[] {
  const { db, F } = I;
  const fleet = db.vehicles.map((v) => v.plate);
  const byPlate = new Map<string, Visit[]>();
  I.visits.forEach((v) => byPlate.set(v.plate, [...(byPlate.get(v.plate) || []), v]));
  const alloc = allocations(I.msgs, fleet), pods = podsCollected(I.msgs, fleet);
  const assets = new Map(F.assets.filter((a) => a.type === 'truck').map((a) => [a.reg as string, a]));
  const today = dayOf(I.now)!;
  const out: TruckTrip[] = [];
  for (const v of db.vehicles) {
    const a = assets.get(v.plate), tr0 = a?.tracker;
    const gpsTrip = db.trips.filter((t) => t.plate === v.plate && t.source === GPS_SOURCE).sort((x, y) => String(y.created).localeCompare(String(x.created)))[0];
    const repTrip = tr0 ? db.trips.find((t) => t.plate === v.plate && t.tripRef === tr0.ref) || db.trips.find((t) => t.plate === v.plate && ACTIVE.has(t.status) && t.source !== GPS_SOURCE) : undefined;
    const visits = byPlate.get(v.plate) || [];
    if (!tr0 && !gpsTrip && !visits.length) continue;
    if (/WRITTEN OFF/.test(tr0?.phase || '')) continue;
    const d0 = tr0?.dates || {};
    const since = d0.wsIn || d0.atLoading || d0.loaded || d0.start || null;
    const midnight = (d: string | null | undefined) => (d ? new Date(d + 'T00:00:00+03:00').toISOString() : null);
    const al = alloc.get(v.plate);
    const order = al && al.t >= (Date.parse(midnight(since) || '') || 0) ? al.site : null;
    // a row set back to outbound or workshop that still has the last trip's return dates: those say nothing of this one
    const stale = /OUTBOUND|WORKSHOP/.test(tr0?.phase || '') && !!d0.offloadedRet;
    const auto = tripDates(visits, {
      since: midnight(since), turned: stale ? null : midnight(d0.offloaded || d0.atMine || d0.loadedMine || d0.escortExit), home: !stale && !!(d0.atOffloadRet || d0.offloadedRet),
      from: siteNamed(tr0?.from)?.id, dest: siteNamed(tr0?.to)?.id, alloc: order || siteNamed(tr0?.alloc)?.id,
    });
    // the truck went through the workshop again after the trip in the sheet began: the sheet's row is the trip before
    const typedTrip = !!tr0 && !(auto.isNew && !!auto.from && !!since && daysBetween(since, dayOf(auto.from))! > 2);
    const tr = typedTrip ? tr0 : null;
    const trip = typedTrip ? repTrip : gpsTrip && auto.from && String(gpsTrip.created) >= auto.from ? gpsTrip : undefined;
    const c: Record<string, Cell> = {};
    const no = typedTrip ? +tr.tripNo || null : tr0?.tripNo ? +tr0.tripNo + 1 : null;
    const ref = typedTrip ? tr.ref : no ? v.plate.replace(/\s/g, '') + '-' + String(no).padStart(2, '0') : trip?.id || null;
    c['Trip Ref'] = typedTrip ? typedOnly(ref) : { v: ref, src: 'calc', note: 'The trip after the one in the sheet' };
    c['Trip No'] = typedTrip ? typedOnly(no) : { v: no, src: 'calc' };
    c.Truck = { v: v.plate, src: 'file' };
    c.Trailer = cell(v.trailer, 'file', tr?.trailer);
    c.Dangler = cell(v.dangler, 'file', tr?.dangler);
    c.Driver = typedOnly(tr?.driver || v.driverName || trip?.driver);

    // an order belongs to this trip when it was posted after the trip began
    const startMs = Date.parse(auto.isNew && auto.from ? auto.from : since || '') || 0;
    const mine = al && al.t >= startMs ? al : null;
    const typedFor = (x: any) => (typedTrip ? x : null);
    // the trip in the app carries the return load once the truck turns back, so the sheet's own outbound value stands
    const entered = (typed: unknown, own: string | undefined): Cell => (has(typed) ? typedOnly(typed) : trip && (typedTrip ? auto.leg !== 'INBOUND' : true) && own && own !== '—' ? { v: own, src: 'file' } : { v: null });
    c.Client = entered(tr?.client, trip?.customer);
    c['OB Cargo'] = entered(tr?.cargo, trip?.cargo);
    const siteCell = (col: string, typed: any) => { const id = auto.sites[col]; return cell(id ? siteById(id)!.name : null, 'gps', typed, 'Where the truck stopped'); };
    c['OB Loading Point'] = siteCell('OB Loading Point', typedFor(tr?.from));
    c['OB Tons'] = typedOnly(tr?.tonsOut ?? trip?.weight);
    c['OB Destination'] = siteCell('OB Destination', typedFor(tr?.to));
    c['IB Allocation Mine'] = mine ? cell(mine.mine, 'wa', typedFor(tr?.alloc), mine.msg.group + ' · ' + dayOf(mine.t)) : siteCell('IB Allocation Mine', typedFor(tr?.alloc));
    c['IB Client'] = cell(mine?.client, 'wa', typedFor(tr?.retClient), mine ? mine.msg.group + ' · ' + dayOf(mine.t) : undefined);
    c['IB Cargo'] = typedOnly(tr?.retCargo);
    c['IB Tons'] = typedOnly(tr?.tonsIn);
    c['IB Destination'] = typedOnly(tr?.retTo);

    const start = (typedTrip ? repTrip?.gpsLive?.stages : trip?.gps?.stages)?.DRV_TUN;
    for (const col of DATE_COLS) {
      const at = col === 'OB Start Date' ? start : auto.dates[col];
      c[col] = cell(dayOf(at), 'gps', typedDate(tr, col), at ? 'GPS, ' + new Date(Date.parse(at) + EAT).toISOString().slice(11, 16) : undefined);
    }
    // leaving the loading site is the day it left, not the day it was loaded: a typed day within the stay stands
    const loadedOn = typedDate(tr, 'OB Loading Date'), leftOn = dayOf(auto.dates['OB Loading Date']), cameOn = dayOf(auto.dates['OB Arrive Loading']);
    if (loadedOn && leftOn && loadedOn <= leftOn && (!cameOn || loadedOn >= cameOn)) c['OB Loading Date'] = typedOnly(loadedOn);
    const pod = pods.get(v.plate);
    if (pod && pod.t >= startMs) c['OB POD'] = cell(dayOf(pod.t), 'wa', typedDate(tr, 'OB POD'), pod.group);

    const here = auto.at && siteById(auto.at.place) && auto.at.still < STOP_MIN ? null : auto.at;
    // a truck held for an incident or a driver, or completed, is staff's word: GPS cannot tell
    c.Status = /HELD|COMPLETED/.test(tr?.phase || '') || (tr?.phase === 'INBOUND' && auto.leg === 'OUTBOUND') ? typedOnly(tr.phase) : cell(auto.leg, 'gps', tr?.phase);
    const near = v.near ? (v.near.km <= 8 ? v.near.name : v.near.km + ' km from ' + v.near.name) : null;
    c['Current Location'] = cell(here ? placeName(here.place) : near, 'gps', null, tr?.loc ? 'The sheet says ' + tr.loc : undefined);
    if (!has(c['Current Location'].v)) c['Current Location'] = typedOnly(tr?.loc);
    const waNews = trip?.waAt && trip.why;
    // a remark typed after the newest message stands
    c.Remarks = waNews && (!tr?.at || trip!.waAt > tr.at) ? { v: clip(trip!.why), src: 'wa', note: [trip!.waGroup, dayOf(trip!.waAt)].filter(Boolean).join(' · ') } : typedOnly(tr?.remarks);
    c['Delay Reason'] = typedOnly(tr?.delay);
    const d = (col: string) => c[col].v as string | null;
    const calc = (n: number | null): Cell => (n != null && n >= 0 ? { v: n, src: 'calc' } : { v: null });
    c['Loading Wait Days'] = calc(daysBetween(d('OB Arrive Loading'), d('OB Loading Date')));
    const ended = d('IB Offloaded');
    const age = daysBetween(d('OB Loading Date') || d('OB Start Date'), ended || today);
    c['Trip Age Days'] = calc(age);
    c['Days Since Mine Loading'] = calc(ended ? null : daysBetween(d('IB Loaded Mine'), today));
    c['Days At Current Location'] = here && !here.early ? calc(daysBetween(dayOf(here.arrived), today)) : typedOnly(!here && near ? null : tr?.daysAtLoc);
    const health = c.Status.v === 'WORKSHOP' ? null : healthOf(age);
    c['Trip Flag'] = health ? { v: health.toUpperCase(), src: 'calc' } : { v: null };
    // dates out of order: the earlier column is the later day
    let prev: string | null = null; const wrong: string[] = [];
    for (const col of IN_ORDER) { const x = d(col); if (!x) continue; if (prev && x < d(prev)!) wrong.push(col + ' is before ' + prev); prev = col; }
    c['Data Check'] = wrong.length ? { v: 'CHECK DATES', src: 'calc' } : { v: null };
    c['Check Note'] = wrong.length ? { v: wrong.slice(0, 2).join('; '), src: 'calc' } : { v: null };
    out.push({ plate: v.plate, auto, tr, trip, typedTrip, row: { id: v.plate, cells: c, ...(typedTrip ? {} : { made: true }) } });
  }
  return out.sort((a, b) => a.plate.localeCompare(b.plate));
}

/** Where a truck was at a moment, from its visits; null when it was on the road between places. */
const placeThen = (visits: Visit[], plate: string, t: number) => visits.find((v) => v.plate === plate && Date.parse(v.arrived) <= t && (!v.left || Date.parse(v.left) >= t)) || null;
const ZAMBIA = new Set(['nakonde', 'kas114', 'sak114']), DRC = new Set(['kas200', 'sak200', 'whisky', 'lubumbashi']);
const countryOf = (place: string) => siteById(place)?.country || (ZAMBIA.has(place) ? 'Zambia' : DRC.has(place) ? 'DRC' : 'Tanzania');
const near = (a: string | null, b: string | null, days: number) => !!a && !!b && Math.abs(daysBetween(a, b)!) <= days;

/* ---------- 2. FCL Breakdown Tracker ---------- */
const BD_COLS = ['Breakdown Ref', 'Ref No', 'Date Reported', 'Truck', 'Trip Ref', 'Location', 'Where', 'Category', 'Description', 'Root Cause', 'Status', 'Latest Update', 'Latest Update Date', 'Expected Fix Date', 'Actual Fix Date', 'Paid By', 'Days Down', 'Breakdown Flag', 'Data Check', 'Check Note'];
/** The sheet's own categories, by the words in the message. */
const category = (s: string) => (/\b(accident|overturn|crash|body)\b/i.test(s) ? 'Body/Accident' : /\b(tyre|tire|puncture|burst|rim)s?\b/i.test(s) ? 'Tyres' : /\b(battery|alternator|starter|electric\w*|wiring|lights?)\b/i.test(s) ? 'Electrical' : /\bservic(?:e|ing)\b/i.test(s) ? 'Service' : 'Mechanical');

function breakdowns(I: Inputs, refs: Map<string, string | null>): Row[] {
  const today = dayOf(I.now)!;
  const flag = (open: boolean, days: number | null): Cell => ({ v: !open ? 'CLOSED' : days != null && days > 7 ? 'OPEN TOO LONG' : 'OPEN', src: 'calc' });
  const wa = (I.db.breakdowns || []).filter((b) => b.source === 'WhatsApp group');
  const used = new Set<string>();
  const rows: Row[] = ((I.F.bdManual || []) as any[]).map((b) => {
    // the same breakdown reported in a group: its message and GPS add what the sheet has not
    const m = wa.find((x) => !used.has(x.id) && x.plate === b.reg && near(dayOf(x.reported), b.date, 2));
    if (m) used.add(m.id);
    const last = (m?.waUpdates || []).slice(-1)[0], newer = last && (!b.upd?.length || dayOf(last.at)! > (b.upd[b.upd.length - 1][0] || ''));
    const fixed = m && m.status === 'Back on road' ? dayOf(m.resolved) : null;
    const end = fixed || b.fixed, open = !end && !/fixed|written off|resolved/i.test(b.status || '');
    const down = b.date ? daysBetween(b.date, end || (open ? today : null)) : null;
    return { id: b.ref, cells: {
      'Breakdown Ref': typedOnly(b.ref), 'Date Reported': cell(m ? dayOf(m.reported) : null, 'wa', b.date), Truck: typedOnly(b.reg), 'Trip Ref': typedOnly(b.tripRef), Location: typedOnly(b.loc), Where: typedOnly(b.where), Category: typedOnly(b.cat), Description: typedOnly(b.desc), 'Root Cause': typedOnly(b.cause),
      Status: cell(fixed ? 'Fixed - Moving' : null, 'gps', b.status), 'Latest Update': newer ? { v: clip(last.text), src: 'wa', note: last.group } : typedOnly(b.action), 'Latest Update Date': newer ? { v: dayOf(last.at), src: 'wa' } : typedOnly(b.upd?.length ? b.upd[b.upd.length - 1][0] : null),
      'Expected Fix Date': typedOnly(b.expected), 'Actual Fix Date': cell(fixed, 'gps', b.fixed), 'Paid By': typedOnly(b.paidBy), 'Days Down': down != null && down >= 0 ? { v: down, src: 'calc' } : typedOnly(b.daysDown), 'Breakdown Flag': flag(open, down), 'Data Check': typedOnly(b.check), 'Check Note': typedOnly(b.checkNote),
    } };
  });
  const made: Row[] = wa.filter((b) => !used.has(b.id)).map((b) => {
    const t = Date.parse(b.reported), at = placeThen(I.visits, b.plate, t), open = b.status !== 'Back on road';
    const fixed = open ? null : dayOf(b.resolved), last = (b.waUpdates || []).slice(-1)[0];
    const down = daysBetween(dayOf(b.reported), fixed || today), group = b.wa?.group;
    return { id: b.id, made: true, cells: {
      'Breakdown Ref': { v: b.id, src: 'calc' }, 'Date Reported': { v: dayOf(b.reported), src: 'wa', note: group }, Truck: { v: b.plate, src: 'wa' }, 'Trip Ref': cell(refs.get(b.plate), 'calc', null),
      Location: at ? { v: placeName(at.place), src: 'gps' } : cell(b.location === '—' ? null : b.location, 'gps', null), Where: { v: at?.place === 'yard' ? 'Workshop' : 'On Road', src: 'gps' }, Category: { v: category(b.reason), src: 'wa' }, Description: { v: clip(b.reason), src: 'wa', note: group }, 'Root Cause': { v: null },
      Status: { v: open ? 'Repair In Progress' : 'Fixed - Moving', src: open ? 'wa' : 'gps' }, 'Latest Update': last ? { v: clip(last.text), src: 'wa', note: last.group } : { v: null }, 'Latest Update Date': last ? { v: dayOf(last.at), src: 'wa' } : { v: null }, 'Expected Fix Date': { v: null },
      'Actual Fix Date': fixed ? { v: fixed, src: 'gps' } : { v: null }, 'Paid By': { v: null }, 'Days Down': { v: down, src: 'calc' }, 'Breakdown Flag': flag(open, down), 'Data Check': { v: null }, 'Check Note': { v: 'Root cause and paid by to fill when the job is closed', src: 'calc' },
    } };
  });
  return [...made, ...rows].sort((a, b) => String(b.cells['Date Reported'].v || '').localeCompare(String(a.cells['Date Reported'].v || '')));
}

/* ---------- money ---------- */
/** The groups have been read since this day; older receipts came from a past export the sheets already cover. */
export const READ_FROM = '2026-12-11';
/** Finance's monthly rate (TZS for one unit), the newest month up to the day; null when there is none. */
export function rateOf(F: FclRaw, cur: string, day: string): number | null {
  if (cur === 'TZS') return 1;
  const xs = ((F.meta.fxRates || []) as { month: string; cur: string; rate: number }[]).filter((x) => x.cur === cur).sort((a, b) => a.month.localeCompare(b.month));
  return (xs.filter((x) => x.month <= day.slice(0, 7)).pop() || xs[0])?.rate ?? null;
}

/* ---------- 3. FCL Fines and Penalties ---------- */
const FINE_COLS = ['Fine Ref', 'Date', 'Truck', 'Trip Ref', 'Direction', 'Fine Type', 'Location', 'Country', 'Currency', 'Fine Amount', 'Rearrangement Cost', 'Total TZS', 'Date Sorted And Moving', 'Days Lost', 'Cause Notes', 'Data Check', 'Check Note'];
const FINE_WORDS: [RegExp, string][] = [[/over\s?speed|speeding/i, 'Traffic - Speeding'], [/mizani|over\s?(?:weight|load)|weigh ?bridge/i, 'Mizani / Overweight'], [/council|levy/i, 'Council / Local Levy'], [/licen[cs]e/i, 'Traffic - Driver Licence / Documents'], [/muflap|mud ?flap|lights?|reflect|tyre|sticker|equipment/i, 'Traffic - Vehicle Condition / Equipment'], [/parking|penalt/i, 'Parking Penalty']];

function fines(I: Inputs, trips: Map<string, TruckTrip>): Row[] {
  const typed = (I.F.fines || []) as any[];
  const rows: Row[] = typed.map((f) => ({ id: f.ref, cells: {
    'Fine Ref': typedOnly(f.ref), Date: typedOnly(f.date), Truck: typedOnly(f.reg), 'Trip Ref': typedOnly(f.tripNo), Direction: typedOnly(f.dir), 'Fine Type': typedOnly(f.type), Location: typedOnly(f.loc), Country: typedOnly(f.country), Currency: typedOnly(f.cur), 'Fine Amount': typedOnly(f.amount), 'Rearrangement Cost': typedOnly(f.rearr), 'Total TZS': typedOnly(f.tzs),
    'Date Sorted And Moving': typedOnly(f.resolved), 'Days Lost': typedOnly(f.downDays), 'Cause Notes': typedOnly(f.notes), 'Data Check': typedOnly(f.check), 'Check Note': typedOnly(f.checkNote) } }));
  const seen = new Map<string, string>();
  const made: Row[] = [];
  for (const r of [...I.receipts].sort((a, b) => a.created.localeCompare(b.created))) {
    const day = dayOfReceipt(r);
    if (!r.wa || day < READ_FROM || isIncome(r)) continue;
    const rearrOf = (plate: string, cur: string) => r.lines.filter((l) => l.plate === plate && (l.currency || 'TZS') === cur && /re-?arr/i.test(l.description || '') && l.type !== 'Police fine').reduce((a, l) => a + (+l.amount || 0), 0);
    r.lines.forEach((l, i) => {
      if (l.type !== 'Police fine' || !l.plate || !(+l.amount > 0)) return;
      const cur = l.currency || 'TZS', rearr = rearrOf(l.plate, cur), total = +l.amount + rearr;
      // staff may have typed it already
      if (typed.some((f) => f.reg === l.plate && f.cur === cur && near(f.date, day, 4) && [f.amount, f.native].some((n) => n && Math.abs(n - +l.amount) < 1))) return;
      // the same fine is often posted in two groups, or again the next day
      const k = [l.plate, l.amount, cur].join('|'), was = seen.get(k), twice = !!was && near(was, day, 2);
      if (!twice) seen.set(k, day);
      const at = placeThen(I.visits, l.plate, r.wa!.t), tt = trips.get(l.plate), rate = rateOf(I.F, cur, day), text = (l.description || '') + ' ' + r.text;
      const counts = r.checked && !twice;
      made.push({ id: r.id + '-' + i, made: true, cells: {
        'Fine Ref': { v: 'WA-' + r.id.replace(/^RC-(WA-)?/, '').slice(0, 8) + (i ? '-' + (i + 1) : ''), src: 'calc' }, Date: { v: day, src: 'wa', note: r.wa!.g }, Truck: { v: l.plate, src: 'wa' }, 'Trip Ref': cell(tt?.row.cells['Trip Ref'].v, 'calc', null),
        Direction: cell(tt?.auto.leg === 'INBOUND' ? 'Inbound' : tt?.auto.leg === 'OUTBOUND' ? 'Outbound' : null, 'gps', null), 'Fine Type': { v: FINE_WORDS.find(([re]) => re.test(text))?.[1] || 'Traffic - Unspecified', src: 'wa' },
        Location: at ? { v: placeName(at.place), src: 'gps' } : cell(r.place, 'paper', null), Country: at ? { v: countryOf(at.place), src: 'gps' } : cell(r.country || (cur === 'ZMW' ? 'Zambia' : null), 'paper', null), Currency: { v: cur, src: 'paper' }, 'Fine Amount': { v: +l.amount, src: 'paper' }, 'Rearrangement Cost': rearr ? { v: rearr, src: 'paper' } : { v: null },
        // counted only once approved, and once
        'Total TZS': counts && rate ? { v: Math.round(total * rate), src: 'calc', note: 'At Finance’s rate for the month' } : { v: null }, 'Date Sorted And Moving': { v: null }, 'Days Lost': { v: null }, 'Cause Notes': { v: clip(r.text, 160), src: 'wa', note: r.wa!.g },
        'Data Check': counts ? { v: null } : { v: twice ? 'POSTED TWICE' : 'WAITING FOR CHECK', src: 'calc' }, 'Check Note': counts ? { v: null } : { v: twice ? 'Same truck and amount within 2 days: not counted again' : clip((r.flags || []).join('; ') || 'Finance or ops to check'), src: 'calc' },
      } });
    });
  }
  return [...made, ...rows].sort((a, b) => String(b.cells.Date.v || '').localeCompare(String(a.cells.Date.v || '')));
}

/* ---------- 4. FCL Insurance Claims ---------- */
const CLAIM_COLS = ['Claim Ref', 'Ref No', 'Truck', 'Trip Ref', 'Incident Date', 'Incident Type', 'Location', 'Description', 'Breakdown Ref', 'Date Reported To Insurer', 'Status', 'Latest Update', 'Latest Update Date', 'Date Closed', 'Days Open', 'Days Since Update', 'Claim Flag', 'Data Check', 'Migration Note'];
function claims(I: Inputs, refs: Map<string, string | null>): Row[] {
  const today = dayOf(I.now)!;
  // the message must speak of an accident itself: a parts list or a follow-up filed beside one is no claim
  const acc = I.db.incidents.filter((x) => x.type === 'Collision' && x.source === 'WhatsApp group' && /accident|collision|collided|crash|overturn|knocked|\bhit\b/i.test(x.detail || ''));
  const used = new Set<string>();
  const ages = (from: string | null, upd: string | null, closed: string | null): Pick<Row['cells'], string> => {
    const open = daysBetween(from, closed || today), since = closed ? null : daysBetween(upd, today);
    return { 'Days Open': open != null ? { v: open, src: 'calc' } : { v: null }, 'Days Since Update': since != null ? { v: since, src: 'calc' } : { v: null }, 'Claim Flag': { v: closed ? 'CLOSED' : since != null && since >= 7 ? 'NO UPDATE 7+ DAYS' : 'OPEN', src: 'calc' } };
  };
  const rows: Row[] = ((I.F.claims || []) as any[]).map((k) => {
    const m = acc.find((x) => !used.has(x.id) && x.plate === k.reg && near(dayOf(x.date), k.date, 4));
    if (m) used.add(m.id);
    const last = (m?.waUpdates || []).slice(-1)[0], newer = last && dayOf(last.at)! > (k.updateDate || '');
    const closed = k.closed || (k.flag === 'CLOSED' ? k.updateDate || k.date : null), upd = newer ? dayOf(last.at) : k.updateDate;
    return { id: k.ref, cells: {
      'Claim Ref': typedOnly(k.ref), Truck: typedOnly(k.reg), 'Trip Ref': typedOnly(k.tripRef), 'Incident Date': cell(m ? dayOf(m.date) : null, 'wa', k.date), 'Incident Type': typedOnly(k.type), Location: typedOnly(k.loc), Description: typedOnly(k.desc), 'Breakdown Ref': typedOnly(k.bdRef), 'Date Reported To Insurer': typedOnly(k.reported), Status: typedOnly(k.status),
      'Latest Update': newer ? { v: clip(last.text), src: 'wa', note: last.group } : typedOnly(k.update), 'Latest Update Date': newer ? { v: upd, src: 'wa' } : typedOnly(k.updateDate), 'Date Closed': typedOnly(k.closed), ...ages(k.reported || k.date, upd, closed), 'Data Check': typedOnly(k.check), 'Migration Note': typedOnly(k.note),
    } };
  });
  const made: Row[] = acc.filter((x) => !used.has(x.id)).map((x) => {
    const at = placeThen(I.visits, x.plate, Date.parse(x.date)), day = dayOf(x.date), last = (x.waUpdates || []).slice(-1)[0];
    const bd = (I.db.breakdowns || []).find((b) => b.plate === x.plate && b.source === 'WhatsApp group' && near(dayOf(b.reported), day, 2));
    return { id: x.id, made: true, cells: {
      'Claim Ref': { v: x.id, src: 'calc' }, Truck: { v: x.plate, src: 'wa' }, 'Trip Ref': cell(refs.get(x.plate), 'calc', null), 'Incident Date': { v: day, src: 'wa', note: x.wa?.group }, 'Incident Type': { v: 'Accident', src: 'wa' }, Location: at ? { v: placeName(at.place), src: 'gps' } : { v: null }, Description: { v: clip(x.detail), src: 'wa', note: x.wa?.group }, 'Breakdown Ref': cell(bd?.id, 'wa', null),
      'Date Reported To Insurer': { v: null }, Status: { v: 'Not Reported Yet', src: 'calc' }, 'Latest Update': last ? { v: clip(last.text), src: 'wa', note: last.group } : { v: null }, 'Latest Update Date': last ? { v: dayOf(last.at), src: 'wa' } : { v: null }, 'Date Closed': { v: null }, ...ages(day, last ? dayOf(last.at) : day, null), 'Data Check': { v: null }, 'Migration Note': { v: null },
    } };
  });
  return [...made, ...rows].sort((a, b) => String(b.cells['Incident Date'].v || '').localeCompare(String(a.cells['Incident Date'].v || '')));
}

/* ---------- 5. Fleet_Operations: Trip_Entry (USD, as Finance keeps it) ---------- */
const FIN_COLS = ['Trip ID', 'Truck ID', 'Truck Type (auto)', 'Capacity_MT (auto)', 'Trip Start Date', 'Trip End Date', 'Total Trip Days (auto)', 'Outward Loading Date', 'Round Trip Rate', 'Avg. Pay Load', 'Outward Destination', 'Outward Client', 'Outward Cargo', 'Outward Tons', 'Outward Rate/MT', 'Outward Revenue (auto)', 'Outward Revenue Override', 'Return Offloading Date', 'Return Client', 'Return Cargo', 'Return Tons', 'Return Rate/MT', 'Return Revenue (auto)', 'Return Revenue Override', 'Other Income', 'Total Revenue (auto)', 'Fuel', 'Driver', 'Border/Clearing', 'Road Charges/Permits', 'Repairs', 'Tyres', 'Over weight / rearrangement', 'Misc Cost / parking penalty', 'Other Costs', 'Trip Cost excl Repairs (auto)', 'Demurrage', 'Standing Charge', 'Core Profit (auto)', 'Profit/Day (auto)', 'Total Tons (auto)', 'Profit/Ton (auto)', 'Status', 'Notes'];
const FIN_COST: Record<string, string> = { Fuel: 'fuel', Driver: 'driver', 'Border/Clearing': 'border', 'Road Charges/Permits': 'road', Repairs: 'repairs', Tyres: 'tyres', 'Over weight / rearrangement': 'overweight', 'Misc Cost / parking penalty': 'penalty', 'Other Costs': 'other' };
const COST_COL: Record<RType, string> = { Fuel: 'Fuel', 'Driver & allowances': 'Driver', 'Border & permits': 'Border/Clearing', 'Road toll': 'Road Charges/Permits', Weighbridge: 'Road Charges/Permits', 'Repairs & parts': 'Repairs', Tyres: 'Tyres', 'Police fine': 'Misc Cost / parking penalty', Parking: 'Misc Cost / parking penalty', 'Loading & offloading': 'Other Costs', Other: 'Other Costs' };

interface Spent { day: string; text: string; tzs: number | null; cur: string; amount: number; type: RType; litres: number; place: string; id: string }
/** Approved costs of each truck since the groups are read: receipts, payments and fuel orders. */
function spentBy(I: Inputs): Map<string, Spent[]> {
  const out = new Map<string, Spent[]>();
  for (const r of [...I.receipts, ...fuelSpend(fuelRecs(I.db.lpos || []), I.receipts)]) {
    const day = dayOfReceipt(r);
    if (!r.checked || isIncome(r) || day < READ_FROM) continue;
    for (const l of r.lines) {
      if (!l.plate || !(+l.amount > 0)) continue;
      const cur = l.currency || 'TZS', rate = rateOf(I.F, cur, day);
      const type: RType = /re-?arr/i.test(l.description || '') ? 'Other' : l.type;
      out.set(l.plate, [...(out.get(l.plate) || []), { day, text: clip(l.description || l.type, 120), tzs: rate ? Math.round(+l.amount * rate) : null, cur, amount: +l.amount, type, litres: +l.litres || 0, place: r.place || r.vendor || '', id: r.id + '-' + l.id }]);
    }
  }
  return out;
}

function finance(I: Inputs, trips: TruckTrip[], spent: Map<string, Spent[]>): Row[] {
  const master = new Map(((I.F.finMaster || []) as any[]).map((m) => [m.plate, m]));
  const usd = (day: string) => rateOf(I.F, 'USD', day);
  const list = (I.F.fin || []) as any[];
  const now = new Map<any, TruckTrip>();
  const made: Row[] = [];
  const autoOf = (t: TruckTrip) => {
    const c = t.row.cells, start = (c['OB Loading Date'].v || c['OB Start Date'].v) as string | null;
    // costs before loading (service, allowance, permits) belong to the trip too, from the day it left its last one
    const from = (c['Workshop In'].v as string) || start;
    const ls = from ? (spent.get(t.plate) || []).filter((x) => x.day >= from && (!c['IB Offloaded'].v || x.day <= (c['IB Offloaded'].v as string))) : [];
    const costs: Record<string, number> = {}; let left = 0;
    for (const x of ls) { const r = usd(x.day); if (x.tzs == null || !r) { left++; continue; } const k = /re-?arr/i.test(x.text) ? 'Over weight / rearrangement' : COST_COL[x.type]; costs[k] = (costs[k] || 0) + x.tzs / r; }
    return { c, start, costs, left, partial: !!from && from < READ_FROM };
  };
  for (const t of trips) {
    const a = autoOf(t);
    if (!a.start) continue;
    // Finance's own row for this trip: started within 20 days of it, or its truck's row with no dates yet
    const f = list.find((x) => x.reg === t.plate && x.start && near(x.start, a.start, 20)) || list.find((x) => x.reg === t.plate && !x.start && !x.end);
    if (f) { now.set(f, t); continue; }
    const m = master.get(t.plate), c = a.c, col = (k: string): Cell => ({ ...c[k], typed: undefined });
    const cells: Record<string, Cell> = Object.fromEntries(FIN_COLS.map((k) => [k, { v: null }]));
    const cost = Object.entries(a.costs); cost.forEach(([k, v]) => { cells[k] = { v: r2(v), src: 'paper', note: 'USD at Finance’s monthly rate' }; });
    Object.assign(cells, {
      'Trip ID': { v: c['Trip Ref'].v, src: 'calc' }, 'Truck ID': { v: t.plate, src: 'file' }, 'Truck Type (auto)': typedOnly(m?.type), 'Capacity_MT (auto)': typedOnly(m?.capacity), 'Trip Start Date': col('OB Start Date').v ? col('OB Start Date') : col('OB Loading Date'), 'Trip End Date': col('IB Offloaded'), 'Total Trip Days (auto)': col('Trip Age Days'), 'Outward Loading Date': col('OB Loading Date'),
      'Outward Destination': col('OB Destination'), 'Outward Client': col('Client'), 'Outward Cargo': col('OB Cargo'), 'Outward Tons': col('OB Tons'), 'Return Offloading Date': col('IB Offloaded'), 'Return Client': col('IB Client'), 'Return Cargo': col('IB Cargo'), 'Return Tons': col('IB Tons'),
      'Trip Cost excl Repairs (auto)': cost.length ? { v: r2(cost.filter(([k]) => k !== 'Repairs').reduce((s, [, v]) => s + v, 0)), src: 'calc' } : { v: null }, Status: { v: c['IB Offloaded'].v ? 'Completed' : 'On the road', src: 'calc' },
      Notes: { v: ['Rates and revenue from Finance', a.partial ? 'costs since ' + READ_FROM + ' only' : '', a.left ? a.left + ' cost lines with no exchange rate left out' : ''].filter(Boolean).join('; '), src: 'calc' },
    });
    made.push({ id: 'FF-' + t.plate, made: true, cells });
  }
  const rows: Row[] = list.map((f, i) => {
    const t = now.get(f), a = t ? autoOf(t) : null, c = a?.c, m = master.get(f.reg);
    /** Finance's figure; for the trip the truck is on, FCL Fleet's where Finance has none yet. */
    const or = (v: unknown, k?: string): Cell => (has(v) || !c || !k ? typedOnly(v) : { ...c[k], typed: undefined });
    const cells: Record<string, Cell> = {
      'Trip ID': typedOnly(f.id), 'Truck ID': typedOnly(f.reg), 'Truck Type (auto)': typedOnly(m?.type), 'Capacity_MT (auto)': typedOnly(m?.capacity), 'Trip Start Date': or(f.start, c?.['OB Start Date'].v ? 'OB Start Date' : 'OB Loading Date'), 'Trip End Date': or(f.end, 'IB Offloaded'), 'Total Trip Days (auto)': or(f.days, 'Trip Age Days'), 'Outward Loading Date': or(f.loadDate, 'OB Loading Date'), 'Round Trip Rate': typedOnly(f.roundRate), 'Avg. Pay Load': typedOnly(f.payload),
      'Outward Destination': or(f.outDest, 'OB Destination'), 'Outward Client': or(f.outClient, 'Client'), 'Outward Cargo': or(f.outCargo, 'OB Cargo'), 'Outward Tons': typedOnly(f.outTons), 'Outward Rate/MT': typedOnly(f.outRate), 'Outward Revenue (auto)': typedOnly(f.outRev), 'Return Offloading Date': or(f.retOffload, 'IB Offloaded'), 'Return Client': or(f.retClient, 'IB Client'), 'Return Cargo': typedOnly(f.retCargo), 'Return Tons': typedOnly(f.retTons), 'Return Rate/MT': typedOnly(f.retRate), 'Return Revenue (auto)': typedOnly(f.retRev),
      'Other Income': typedOnly(f.other), 'Total Revenue (auto)': typedOnly(f.rev), 'Trip Cost excl Repairs (auto)': typedOnly(f.costExRep), Demurrage: typedOnly(f.demurrage), 'Standing Charge': typedOnly(f.standing), 'Core Profit (auto)': typedOnly(f.profit), 'Profit/Day (auto)': typedOnly(f.ppd), 'Total Tons (auto)': typedOnly(f.tons), 'Profit/Ton (auto)': typedOnly(f.profitPerTon), Status: typedOnly(f.status), Notes: typedOnly(f.notes),
    };
    // Finance's totals are worked out from its own cost lines: one of ours among them would not add up
    for (const [k, id] of Object.entries(FIN_COST)) cells[k] = typedOnly(f.cost?.[id]);
    return { id: f.id + '-' + i, cells };
  });
  return [...made, ...rows.reverse()];
}

/* ---------- 6. Fleet_Operations: Truck_Master ---------- */
const MASTER: [string, string][] = [['Truck ID', 'plate'], ['Owner', 'owner'], ['Truck Model', 'model'], ['Truck Type', 'type'], ['Capacity_MT', 'capacity'], ['Purchase Price Truck (USD)', 'price'], ['Purchase Year', 'bought'], ['Manufacture Year', 'built'], ['Trailer ID', 'trailer'], ['Owner2', 'trailerOwner'], ['Purchase Price Trailer (USD)', 'trailerPrice'], ['Purchase Year2', 'trailerBought'], ['Manufacture Year2', 'trailerBuilt'], ['Dangler Registration', 'dangler'], ['Owner3', 'danglerOwner'], ['Purchase Price Dangler (USD)', 'danglerPrice'], ['Purchase Year3', 'danglerBought'], ['Manufacture Year3', 'danglerBuilt'], ['Fleet Status', 'fleetStatus']];
function masterRows(I: Inputs): Row[] {
  const list = (I.F.finMaster || []) as any[], known = new Set(list.map((m) => m.plate));
  const rows: Row[] = list.map((m, i) => ({ id: m.plate + '-' + i, cells: Object.fromEntries(MASTER.map(([c, k]) => [c, typedOnly(m[k])])) }));
  const made: Row[] = I.db.vehicles.filter((v) => !known.has(v.plate)).map((v) => ({ id: v.plate, made: true, cells: { ...Object.fromEntries(MASTER.map(([c]) => [c, { v: null }])), 'Truck ID': { v: v.plate, src: 'file' }, 'Truck Model': cell(/not on file/.test(v.model) ? null : v.model, 'file', null), 'Trailer ID': cell(v.trailer, 'file', null), 'Dangler Registration': cell(v.dangler, 'file', null), 'Fleet Status': { v: 'Active', src: 'file' } } }));
  return [...made, ...rows];
}

/* ---------- 7. Truck trip cost ledgers (TZS) ---------- */
const LEDGER_COLS = ['Book', 'Truck', 'Trip No', 'Date', 'Details', 'Amount', 'Cost Group', 'Litres', 'Place'];
function ledger(I: Inputs, trips: TruckTrip[], spent: Map<string, Spent[]>): Row[] {
  const out: Row[] = [];
  const line = (id: string, book: string, truck: string, no: unknown, src: Src, x: { date: string | null; text: string; amount: number | null; group: string | null; litres?: number | null; place?: string | null; note?: string }, made = false): Row => {
    const s = (v: string | number | null | undefined): Cell => (has(v) ? { v, src } : { v: null });
    return { id, ...(made ? { made } : {}), cells: { Book: s(book), Truck: s(truck), 'Trip No': s(no as number), Date: s(x.date), Details: s(x.text), Amount: { ...s(x.amount), ...(x.note ? { note: x.note } : {}) }, 'Cost Group': s(x.group), Litres: s(x.litres || null), Place: s(x.place) } };
  };
  const bookOf = new Map<string, { book: string; last: number }>();
  for (const l of (I.F.tripCosts || []) as any[]) {
    const last = l.trips[l.trips.length - 1];
    if (!last) continue;
    bookOf.set(l.plate, { book: l.book, last: last.no });
    // the sheet's newest trip of each truck; the earlier ones are on the Truck costs page
    [...last.lines, ...last.repairs].forEach((x: any, i: number) => out.push(line(l.book + l.sheet + i, l.book, l.plate, last.no, 'excel', { date: x[0], text: x[1], amount: x[2], group: x[3] })));
    out.push(line(l.book + l.sheet + '-T', l.book, l.plate, last.no, 'excel', { date: last.to, text: 'TOTAL COST', amount: (last.total || 0) + (last.repairsTotal || 0), group: 'Total' }));
  }
  for (const t of trips) {
    const c = t.row.cells, from = (c['Workshop In'].v || c['OB Loading Date'].v) as string | null;
    const ls = (spent.get(t.plate) || []).filter((x) => !from || x.day >= from).sort((a, b) => a.day.localeCompare(b.day));
    if (!ls.length) continue;
    const book = bookOf.get(t.plate)?.book || '', no = c['Trip No'].v;
    ls.forEach((x) => out.push(line(x.id, book, t.plate, no, 'paper', { date: x.day, text: x.cur === 'TZS' ? x.text : x.text + ' (' + x.cur + ' ' + x.amount.toLocaleString('en-US') + ')', amount: x.tzs, group: x.type, litres: x.litres, place: x.place, note: x.tzs == null ? 'No exchange rate for ' + x.cur : undefined }, true)));
    out.push(line('T-' + t.plate, book, t.plate, no, 'calc', { date: null, text: 'TOTAL COST', amount: ls.reduce((a, x) => a + (x.tzs || 0), 0), group: 'Total' }, true));
  }
  return out;
}

/** The seven trackers, each with FCL's columns in FCL's order. */
export function buildTrackers(I: Inputs): Tracker[] {
  const tt = truckTrips(I), by = new Map(tt.map((t) => [t.plate, t])), refs = new Map(tt.map((t) => [t.plate, t.row.cells['Trip Ref'].v as string | null])), spent = spentBy(I);
  return [
    { id: 'trips', label: 'Trip Tracker', book: 'FCL Trip Tracker', columns: TRIP_COLS, rows: tt.map((t) => t.row) },
    { id: 'breakdowns', label: 'Breakdowns', book: 'FCL Breakdown Tracker', columns: BD_COLS, rows: breakdowns(I, refs) },
    { id: 'fines', label: 'Fines & penalties', book: 'FCL Fines and Penalties Tracker', columns: FINE_COLS, rows: fines(I, by) },
    { id: 'claims', label: 'Insurance claims', book: 'FCL Insurance Claims Tracker', columns: CLAIM_COLS, rows: claims(I, refs) },
    { id: 'finance', label: 'Finance trips', book: 'Fleet_Operations, Trip_Entry', columns: FIN_COLS, rows: finance(I, tt, spent) },
    { id: 'master', label: 'Truck master', book: 'Fleet_Operations, Truck_Master', columns: MASTER.map(([c]) => c), rows: masterRows(I) },
    { id: 'ledger', label: 'Trip cost ledgers', book: 'FCL and KHL Truck Trip Costs', columns: LEDGER_COLS, rows: ledger(I, tt, spent) },
  ];
}

/** How much of a tracker FCL Fleet filled, and how often it says something else than the workbook. */
export function coverage(t: Tracker) {
  let filled = 0, auto = 0, differs = 0;
  for (const r of t.rows) for (const c of t.columns) { const x = r.cells[c]; if (!x || !has(x.v)) continue; filled++; if (x.src !== 'excel') auto++; if (x.typed !== undefined) differs++; }
  return { filled, auto, differs, made: t.rows.filter((r) => r.made).length };
}
