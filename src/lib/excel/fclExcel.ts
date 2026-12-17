/* FCL's Excel workbooks (the SharePoint trackers and Finance's registers) read into the shapes the
   app already uses for the fcl-ops export (tools/build-fcl-data.cjs), so every page reads them as before:
     FCL Trip Tracker              → each truck's tracker (trip, stage dates, checkpoints, remarks) + truck list
     FCL Breakdown Tracker         → the manual breakdown log (bdManual), BD-#### refs
     FCL Fines and Penalties       → fines, FN-#### refs, with the tracker's monthly exchange rates
     FCL Insurance Claims Tracker  → insurance claims, IC-#### refs
     Fleet_Operations (Finance)    → the trip register (fin) and the truck master (owner, model, trailer…)
     Truck Trip Cost ledgers       → itemised cost lines per truck and trip (FCL and KHL files)
   A workbook is recognised by its sheets, never by its file name, and columns by their header text,
   so a renamed file or a moved column still reads. Nothing is invented: an empty cell stays empty.
   Pure and JSON-only output: runs in the browser and in Node. */
import type { Cell, XlsxBook } from './readXlsx';

export type BookKind = 'trips' | 'breakdowns' | 'fines' | 'claims' | 'finance' | 'costs';
export const BOOK_LABEL: Record<BookKind, string> = {
  trips: 'Trip tracker', breakdowns: 'Breakdown tracker', fines: 'Fines & penalties tracker', claims: 'Insurance claims tracker', finance: 'Finance trip register (Fleet_Operations)', costs: 'Truck trip cost ledger',
};

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Cell[];
type Rec = Record<string, any>;

/* ---------- values ---------- */
export const str = (v: Cell | undefined): string | null => {
  if (v == null || typeof v === 'boolean') return null;
  const s = String(v).replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
  return s ? s : null;
};
export const num = (v: Cell | undefined): number | null => {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  const s = str(v);
  if (!s) return null;
  const n = +s.replace(/,/g, '');
  return isFinite(n) && /\d/.test(s) ? n : null;
};
const r2 = (n: number | null) => (n == null ? null : Math.round(n * 100) / 100);
const ymd = (y: number, m: number, d: number) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 && y > 1990 && y < 2100 ? y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0') : null);
/** A tracker date: an Excel date, or text typed day first (dd/mm/yyyy, as in Tanzania). */
export const day = (v: Cell | undefined): string | null => {
  const s = str(v);
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[0];
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) { const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; return ymd(y, +m[2], +m[1]); }
  return null;
};

/** 'T 701 EPB' from 'T701EPB', 't701 epb', 'T 701 EPB - REF MAL'… (FCL's known typo T593EHR is T593EHF). */
export function plateOf(v: Cell | undefined): string | null {
  const m = String(v ?? '').toUpperCase().match(/\bT\s*(\d{3})\s*([A-Z]{3})(?![A-Z])/);
  if (!m) return null;
  const p = 'T ' + m[1] + ' ' + m[2];
  return p === 'T 593 EHR' ? 'T 593 EHF' : p;
}
export const compactPlate = (p: string) => p.replace(/\s+/g, '');

/* Name clean-up, as tools/build-fcl-data.cjs does for the export (so both read the same). */
export const title = (s: string | null | undefined) => (s || '').toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\bDrc\b/g, 'DRC').replace(/\bTz\b/g, 'TZ').replace(/\bKcc\b/g, 'KCC').replace(/\bMmt\b/g, 'MMT').replace(/\bTcc\b/g, 'TCC').replace(/\bLcs\b/g, 'LCS').replace(/\bHcm\b/g, 'HCM').replace(/\bTfm\b/g, 'TFM').replace(/\bKpm\b/g, 'KPM').replace(/\bKfm\b/g, 'KFM').replace(/\bKik\b/g, 'KIK').replace(/\bDcg\b/g, 'DCG').replace(/\bAficd\b/g, 'AFICD').replace(/\bKicd\b/g, 'KICD').replace(/\bWh\b/g, 'WH').replace(/\bGps\b/g, 'GPS').replace(/\bPod\b/g, 'POD').replace(/\bKmsa\b/g, 'KMSA');
const CLIENT_CANON: Record<string, string> = { IMPERIAL: 'Imperial', IMPEIRAL: 'Imperial', 'IM[ERIAL': 'Imperial', POSEIDON: 'Poseidon', POSEIODN: 'Poseidon', 'WORLD CO': 'World Co', WORLDCO: 'World Co', RELOAD: 'Reload', POLYTRA: 'Polytra', ALISTAIR: 'Alistair', 'CROSS BORDER': 'Cross Border', VINMART: 'Vinmart', AGL: 'AGL', CBL: 'CBL', KHL: 'KHL', FCL: 'FCL' };
/** A client name as FCL's register spells it; '' for none/EMPTY; null when not a known client. */
export const canonClient = (s: string | null | undefined) => { const k = (s || '').trim().toUpperCase(); if (!k || k === 'EMPTY') return ''; return CLIENT_CANON[k] || null; };
const client = (s: string | null) => canonClient(s) ?? title(s);
export const destCanon = (s: string | null | undefined) => { const k = (s || '').toUpperCase().replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim(); if (!k || /^\d+$/.test(k)) return ''; if (/KOLWEZI/.test(k) && !/MINE/.test(k)) return 'Kolwezi'; if (/LUBUMBASHI|LUMUMBASHI/.test(k)) return 'Lubumbashi'; if (/LUSAKA/.test(k)) return 'Lusaka'; if (/NDOLA/.test(k)) return 'Ndola'; if (/LIKASI/.test(k)) return 'Likasi'; return title(k); };

/* ---------- tables ---------- */
const norm = (s: Cell | undefined) => String(s ?? '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
interface Table { head: number; col: (name: string) => number; rows: { n: number; r: Row }[] }
/** The table whose header row has all of `need` (header text, any case); its rows below, empty ones left out. */
function table(rows: Row[], need: string[]): Table | null {
  const want = need.map(norm);
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const names = (rows[i] || []).map(norm);
    if (!want.every((w) => names.includes(w))) continue;
    const at = new Map<string, number>();
    names.forEach((n, ci) => { if (n && !at.has(n)) at.set(n, ci); });
    const body = rows.slice(i + 1).map((r, k) => ({ n: i + 2 + k, r: r || [] })).filter((x) => x.r.some((v) => str(v) != null));
    return { head: i, col: (name) => at.get(norm(name)) ?? -1, rows: body };
  }
  return null;
}
const getter = (t: Table, r: Row) => (name: string): Cell => { const c = t.col(name); return c < 0 ? null : r[c] ?? null; };

/* ---------- parsed workbook ---------- */
export interface ParsedBook {
  file: string; kind: BookKind;
  /** The day the workbook's figures are as of: its own "Today" cell, else when it was last saved. */
  asOf: string; saved: string | null; savedBy: string | null;
  /** What was read, for the sync summary. */
  counts: Record<string, number>;
  /** Sheets or rows left out, and why. */
  skipped: string[];
  data: Rec;
}

const sheet = (b: XlsxBook, name: string) => b.sheets.find((s) => norm(s.name) === norm(name)) || null;
const PLATE_SHEET = /^\s*T\s*\d{3}\s*[A-Z]{3}/i;

export function kindOf(b: XlsxBook): BookKind | null {
  const has = (n: string) => !!sheet(b, n);
  if (has('Trips') && has('Fleet Status')) return 'trips';
  if (has('Breakdowns')) return 'breakdowns';
  if (has('Fines')) return 'fines';
  if (has('Claims')) return 'claims';
  if (has('Trip_Entry')) return 'finance';
  if (b.sheets.some((s) => PLATE_SHEET.test(s.name) && s.rows.slice(0, 12).some((r) => norm(r?.[1]) === 'trip no'))) return 'costs';
  return null;
}

/** Reads one workbook. Throws when it is not one of FCL's. */
export function readFclBook(file: string, b: XlsxBook): ParsedBook {
  const kind = kindOf(b);
  if (!kind) throw new Error(file + ': not one of the FCL trackers or registers (no Trips, Breakdowns, Fines, Claims, Trip_Entry or truck cost sheets)');
  const saved = b.modified && !isNaN(Date.parse(b.modified)) ? new Date(b.modified).toISOString() : null;
  const out: ParsedBook = { file, kind, asOf: saved || new Date().toISOString(), saved, savedBy: b.modifiedBy, counts: {}, skipped: [], data: {} };
  ({ trips: readTrips, breakdowns: readBreakdowns, fines: readFines, claims: readClaims, finance: readFinance, costs: readCosts })[kind](b, out);
  return out;
}

/* ---------- FCL Trip Tracker ---------- */
/** Checkpoints in the order a truck passes them: [leg, name, point, in column, out column]. */
const CPS: [string, string, string, string, string][] = [
  ['Going', 'Tunduma', '', 'OB Tunduma In', 'OB Tunduma Out'],
  ['Going', 'Nakonde', '', 'OB Nakonde In', 'OB Nakonde Out'],
  ['Going', 'Kasumbalesa / Sakania', '114', 'OB Kasumbalesa 114 In', 'OB Kasumbalesa 114 Out'],
  ['Going', 'Kasumbalesa / Sakania', '200', 'OB Kasumbalesa 200 In', 'OB Kasumbalesa 200 Out'],
  ['Going', 'Whisky', '', 'OB Whisky In', 'OB Whisky Out'],
  ['Going', 'Offloading point', '', 'OB Arrive Offloading', 'OB Offloaded'],
  ['Return', 'Lubumbashi', '', 'IB Lubumbashi In', 'IB Lubumbashi Out'],
  ['Return', 'Whisky', '', 'IB Whisky In', 'IB Whisky Out'],
  ['Return', 'Kasumbalesa / Sakania', '200', 'IB Kasumbalesa 200 In', 'IB Kasumbalesa 200 Out'],
  ['Return', 'Kasumbalesa / Sakania', '114', 'IB Kasumbalesa 114 In', 'IB Kasumbalesa 114 Out'],
  ['Return', 'Nakonde', '', 'IB Nakonde In', 'IB Nakonde Out'],
  ['Return', 'Tunduma', '', 'IB Tunduma In', 'IB Tunduma Out'],
  ['Return', 'Offloading point', '', 'IB Arrive Offloading', 'IB Offloaded'],
];
/** A tracker date as the export kept checkpoint times: midnight East Africa Time, in UTC. */
const eatMidnight = (d: string | null) => (d ? new Date(Date.parse(d + 'T00:00:00+03:00')).toISOString() : null);

export interface TrackerTruck { plate: string; trailer: string | null; dangler: string | null; driver: string | null; make: string | null; model: string | null; status: string | null; added: string | null; notes: string | null }

function readTrips(b: XlsxBook, out: ParsedBook) {
  const fs = sheet(b, 'Fleet Status');
  const today = fs ? fs.rows.slice(0, 6).map((r) => (norm(r?.[0]) === 'today' ? day(r[1]) : null)).find(Boolean) : null;
  if (today) out.asOf = new Date(Date.parse(today + 'T10:30:00+03:00')).toISOString();

  const trucks: TrackerTruck[] = [];
  const tt = sheet(b, 'Trucks');
  const tT = tt && table(tt.rows, ['Truck', 'Trailer', 'Truck Status']);
  if (tT) for (const { r } of tT.rows) {
    const g = getter(tT, r); const plate = plateOf(g('Truck'));
    if (!plate) continue;
    trucks.push({ plate, trailer: plateOf(g('Trailer')) || str(g('Trailer')), dangler: plateOf(g('Dangler')) || str(g('Dangler')), driver: str(g('Current Driver')), make: str(g('Make')), model: str(g('Model')), status: str(g('Truck Status')), added: day(g('Date Added')), notes: str(g('Notes')) });
  }

  const ts = sheet(b, 'Trips')!;
  const T = table(ts.rows, ['Trip Ref', 'Truck', 'Status']);
  if (!T) throw new Error('Trip tracker: the Trips tab has no Trip Ref / Truck / Status header');
  const rows: Rec[] = [];
  const seen = new Set<string>();
  for (const { n, r } of T.rows) {
    const g = getter(T, r);
    const plate = plateOf(g('Truck'));
    if (!plate) { if (str(g('Trip Ref')) || str(g('Status'))) out.skipped.push('Trips row ' + n + ': no truck number'); continue; }
    if (seen.has(plate)) { out.skipped.push('Trips row ' + n + ': ' + plate + ' is on two rows (the first is used)'); continue; }
    seen.add(plate);
    const d = (c: string) => day(g(c));
    const cps = CPS.map(([leg, name, point, ci, co]) => ({ leg, name, point, in: eatMidnight(d(ci)), out: eatMidnight(d(co)) })).filter((c) => c.in || c.out);
    const tripNo = num(g('Trip No'));
    rows.push({
      plate, ref: str(g('Trip Ref')), row: n, tripNo: tripNo != null ? String(tripNo) : null, phase: (str(g('Status')) || '').toUpperCase() || null,
      trailer: plateOf(g('Trailer')) || str(g('Trailer')), dangler: plateOf(g('Dangler')) || str(g('Dangler')), driver: str(g('Driver')),
      client: client(str(g('Client'))), loc: str(g('Current Location')),
      cargo: title(str(g('OB Cargo'))), from: title(str(g('OB Loading Point'))), tonsOut: num(g('OB Tons')), to: destCanon(str(g('OB Destination'))),
      alloc: title(str(g('IB Allocation Mine'))), retClient: client(str(g('IB Client'))), retCargo: (str(g('IB Cargo')) || '').replace(/^Loose:\s*/i, '') || null, tonsIn: num(g('IB Tons')), retTo: str(g('IB Destination')),
      dates: {
        wsIn: d('Workshop In'), wsOut: d('Workshop Out'), atLoading: d('OB Arrive Loading'), loaded: d('OB Loading Date'), exitPort: d('OB Exit Port'), start: d('OB Start Date'),
        atOffload: d('OB Arrive Offloading'), offloaded: d('OB Offloaded'), pod: d('OB POD'),
        atMine: d('IB Arrive Mine'), loadedMine: d('IB Loaded Mine'), eseal: d('IB Docs eSeal'), escortExit: d('IB Exit Mine'), atOffloadRet: d('IB Arrive Offloading'), offloadedRet: d('IB Offloaded'),
      },
      cps, remarks: str(g('Remarks')), delay: str(g('Delay Reason')), loadWait: num(g('Loading Wait Days')), tripDays: num(g('Trip Age Days')), sinceMine: num(g('Days Since Mine Loading')), daysAtLoc: num(g('Days At Current Location')),
      health: str(g('Trip Flag')), check: str(g('Data Check')), checkNote: str(g('Check Note')),
    });
  }
  out.data = { trucks, rows };
  out.counts = { trucks: rows.length, 'truck list': trucks.length, outbound: rows.filter((x) => x.phase === 'OUTBOUND').length, inbound: rows.filter((x) => x.phase === 'INBOUND').length, workshop: rows.filter((x) => x.phase === 'WORKSHOP').length };
}

/* ---------- FCL Breakdown Tracker ---------- */
function readBreakdowns(b: XlsxBook, out: ParsedBook) {
  const s = sheet(b, 'Breakdowns')!;
  const T = table(s.rows, ['Breakdown Ref', 'Truck', 'Status']);
  if (!T) throw new Error('Breakdown tracker: the Breakdowns tab has no Breakdown Ref / Truck / Status header');
  const upd = new Map<string, [string, string][]>();
  const a = sheet(b, 'Old Updates (archive)');
  const A = a && table(a.rows, ['Breakdown Ref', 'Update']);
  if (A) for (const { r } of A.rows) {
    const g = getter(A, r); const ref = str(g('Breakdown Ref')); const text = str(g('Update'));
    if (ref && text) upd.set(ref, [...(upd.get(ref) || []), [day(g('Update Date')) || '', text]]);
  }
  const rows: Rec[] = [];
  for (const { n, r } of T.rows) {
    const g = getter(T, r);
    const ref = str(g('Breakdown Ref')); const plate = plateOf(g('Truck'));
    if (!ref || !plate) { if (ref || plate) out.skipped.push('Breakdowns row ' + n + ': ' + (ref ? 'no truck' : 'no Breakdown Ref')); continue; }
    const latest = str(g('Latest Update')); const latestAt = day(g('Latest Update Date'));
    const u = [...(upd.get(ref) || [])];
    if (latest && !u.some((x) => x[1] === latest)) u.push([latestAt || '', latest]);
    rows.push({
      ref, row: n, reg: plate, date: day(g('Date Reported')), tripRef: str(g('Trip Ref')), loc: title(str(g('Location'))), where: str(g('Where')), cat: str(g('Category')),
      desc: str(g('Description')), cause: str(g('Root Cause')), status: str(g('Status')), action: latest, upd: u, expected: day(g('Expected Fix Date')), fixed: day(g('Actual Fix Date')),
      paidBy: str(g('Paid By')), daysDown: num(g('Days Down')), flag: str(g('Breakdown Flag')), check: str(g('Data Check')), checkNote: str(g('Check Note')),
    });
  }
  out.data = { rows };
  out.counts = { breakdowns: rows.length, open: rows.filter((x) => !/fixed|written off|resolved/i.test(x.status || '')).length };
}

/* ---------- FCL Fines and Penalties Tracker ---------- */
function readFines(b: XlsxBook, out: ParsedBook) {
  // monthly exchange rates (Lists tab): Month, Currency, Rate to TZS
  const rates: { month: string; cur: string; rate: number }[] = [];
  const L = sheet(b, 'Lists');
  if (L) {
    const hr = L.rows.findIndex((r) => (r || []).some((v) => norm(v) === 'rate to tzs'));
    if (hr >= 0) {
      const c = L.rows[hr].findIndex((v) => norm(v) === 'rate to tzs');
      for (const r of L.rows.slice(hr + 1)) {
        const month = day(r?.[c - 2]); const cur = str(r?.[c - 1]); const rate = num(r?.[c]);
        if (month && cur && rate) rates.push({ month: month.slice(0, 7), cur: cur.toUpperCase(), rate });
      }
    }
  }
  /** TZS for one unit of `cur` in the fine's month (latest earlier month when that one is missing). */
  const rateOf = (cur: string, d: string | null) => {
    if (cur === 'TZS') return 1;
    const m = (d || '').slice(0, 7);
    const xs = rates.filter((x) => x.cur === cur).sort((a, b2) => a.month.localeCompare(b2.month));
    return (xs.filter((x) => !m || x.month <= m).pop() || xs[0])?.rate ?? null;
  };
  const rows: Rec[] = [];
  const read = (name: string, archived: boolean) => {
    const s = sheet(b, name);
    const T = s && table(s.rows, ['Fine Ref', 'Truck', 'Total TZS']);
    if (!T) return;
    for (const { n, r } of T.rows) {
      const g = getter(T, r);
      const ref = str(g('Fine Ref')); const plate = plateOf(g('Truck'));
      // the tab keeps numbered empty rows ready for the next fines: a ref alone is not a fine
      if (!ref || !plate) { if (plate || (ref && (day(g('Date')) || num(g('Total TZS')) != null))) out.skipped.push(name + ' row ' + n + ': ' + (ref ? 'no truck' : 'no Fine Ref')); continue; }
      const date = day(g('Date')); const cur = (str(g('Currency')) || 'TZS').toUpperCase();
      const amount = num(g('Fine Amount')), rearr = num(g('Rearrangement Cost'));
      const native = amount == null && rearr == null ? null : (amount || 0) + (rearr || 0);
      const rate = rateOf(cur, date);
      const tzs = num(g('Total TZS')) ?? (native != null && rate ? native * rate : null);
      const usdRate = rateOf('USD', date);
      rows.push({
        ref, row: n, archived, reg: plate, date, tripNo: str(g('Trip Ref')), dir: str(g('Direction')), type: str(g('Fine Type')), loc: title(str(g('Location'))), country: str(g('Country')),
        cur, amount, rearr, native, tzs: r2(tzs), usd: tzs != null && usdRate ? r2(tzs / usdRate) : null, resolved: day(g('Date Sorted And Moving')), downDays: num(g('Days Lost')),
        notes: str(g('Cause Notes')) || '', check: str(g('Data Check')), checkNote: str(g('Check Note')),
      });
    }
  };
  read('Fines', false);
  read('Archive', true);
  const seen = new Set<string>();
  const uniq = rows.filter((x) => { if (seen.has(x.ref)) { out.skipped.push(x.ref + ' is on two rows (the Fines tab one is used)'); return false; } seen.add(x.ref); return true; });
  out.data = { rows: uniq, rates };
  out.counts = { fines: uniq.length, 'this year TZS': Math.round(uniq.filter((x) => (x.date || '').startsWith(out.asOf.slice(0, 4))).reduce((a, x) => a + (x.tzs || 0), 0)) };
}

/* ---------- FCL Insurance Claims Tracker ---------- */
function readClaims(b: XlsxBook, out: ParsedBook) {
  const s = sheet(b, 'Claims')!;
  const T = table(s.rows, ['Claim Ref', 'Truck', 'Status']);
  if (!T) throw new Error('Insurance claims tracker: the Claims tab has no Claim Ref / Truck / Status header');
  const rows: Rec[] = [];
  for (const { n, r } of T.rows) {
    const g = getter(T, r);
    const ref = str(g('Claim Ref')); const plate = plateOf(g('Truck'));
    if (!ref) { if (str(g('Description')) || str(g('Status'))) out.skipped.push('Claims row ' + n + ': no Claim Ref'); continue; }
    rows.push({
      ref, row: n, reg: plate, tripRef: str(g('Trip Ref')), date: day(g('Incident Date')), type: str(g('Incident Type')), loc: title(str(g('Location'))), desc: str(g('Description')),
      bdRef: str(g('Breakdown Ref')), reported: day(g('Date Reported To Insurer')), status: str(g('Status')), update: str(g('Latest Update')), updateDate: day(g('Latest Update Date')),
      closed: day(g('Date Closed')), daysOpen: num(g('Days Open')), sinceUpdate: num(g('Days Since Update')), flag: str(g('Claim Flag')), check: str(g('Data Check')), note: str(g('Migration Note')),
    });
  }
  out.data = { rows };
  out.counts = { claims: rows.length, open: rows.filter((x) => !x.closed && x.flag !== 'CLOSED').length };
}

/* ---------- Fleet_Operations (Finance) ---------- */
function readFinance(b: XlsxBook, out: ParsedBook) {
  const s = sheet(b, 'Trip_Entry')!;
  const T = table(s.rows, ['Trip ID', 'Truck ID', 'Trip Start Date']);
  if (!T) throw new Error('Fleet_Operations: the Trip_Entry tab has no Trip ID / Truck ID / Trip Start Date header');
  const fin: Rec[] = [];
  for (const { n, r } of T.rows) {
    const g = getter(T, r);
    const plate = plateOf(g('Truck ID'));
    const start = day(g('Trip Start Date')), end = day(g('Trip End Date'));
    if (!plate && !start) continue;
    if (!plate) { out.skipped.push('Trip_Entry row ' + n + ': no truck'); continue; }
    const cost: Record<string, number> = {};
    ([['fuel', 'Fuel'], ['driver', 'Driver'], ['border', 'Border/Clearing'], ['road', 'Road Charges/Permits'], ['repairs', 'Repairs'], ['tyres', 'Tyres'], ['overweight', 'Over weight / rearrangement'], ['penalty', 'Misc Cost / parking penalty'], ['other', 'Other Costs']] as const)
      .forEach(([k, c]) => { const v = num(g(c)); if (v != null && v !== 0) cost[k] = v; });
    const retRaw = str(g('Return Client'));
    fin.push({
      id: str(g('Trip ID')) || 'ROW-' + n, reg: plate, start, end, days: num(g('Total Trip Days (auto)')),
      outDest: destCanon(str(g('Outward Destination'))), outClient: canonClient(str(g('Outward Client'))) ?? title(str(g('Outward Client'))), outCargo: title(str(g('Outward Cargo'))), outTons: num(g('Outward Tons')), outRate: num(g('Outward Rate/MT')),
      outRev: r2(num(g('Outward Revenue Override')) ?? num(g('Outward Revenue (auto)'))),
      retClient: canonClient(retRaw) ?? title(retRaw), retClientRaw: retRaw || '', retCargo: title(str(g('Return Cargo'))), retTons: num(g('Return Tons')), retRate: num(g('Return Rate/MT')),
      retRev: r2(num(g('Return Revenue Override')) ?? num(g('Return Revenue (auto)'))), other: num(g('Other Income')), rev: r2(num(g('Total Revenue (auto)'))), cost,
      costExRep: r2(num(g('Trip Cost excl Repairs (auto)'))), demurrage: num(g('Demurrage')), standing: num(g('Standing Charge')), profit: r2(num(g('Core Profit (auto)'))), ppd: r2(num(g('Profit/Day (auto)'))),
      status: str(g('Status')), notes: str(g('Notes')), loadDate: day(g('Outward Loading Date')), retOffload: day(g('Return Offloading Date')), row: n,
      // typed by Finance (rate for the whole round trip, average load) and worked out by the sheet (tons, profit per ton)
      roundRate: num(g('Round Trip Rate')), payload: num(g('Avg. Pay Load')), tons: num(g('Total Tons (auto)')), profitPerTon: r2(num(g('Profit/Ton (auto)'))),
    });
  }
  const master: Rec[] = [];
  const m = sheet(b, 'Truck_Master');
  const M = m && table(m.rows, ['Truck ID', 'Owner', 'Fleet Status']);
  if (M) for (const { r } of M.rows) {
    const g = getter(M, r); const plate = plateOf(g('Truck ID'));
    if (!plate) continue;
    master.push({
      plate, owner: str(g('Owner')), model: str(g('Truck Model')), type: str(g('Truck Type')), capacity: num(g('Capacity_MT')), price: num(g('Purchase Price Truck (USD)')), bought: num(g('Purchase Year')), built: num(g('Manufacture Year')),
      trailer: plateOf(g('Trailer ID')) || str(g('Trailer ID')), trailerOwner: str(g('Owner2')), dangler: plateOf(g('Dangler Registration')) || str(g('Dangler Registration')), danglerOwner: str(g('Owner3')), fleetStatus: str(g('Fleet Status')),
      trailerPrice: num(g('Purchase Price Trailer (USD)')), trailerBought: num(g('Purchase Year2')), trailerBuilt: num(g('Manufacture Year2')),
      danglerPrice: num(g('Purchase Price Dangler (USD)')), danglerBought: num(g('Purchase Year3')), danglerBuilt: num(g('Manufacture Year3')),
    });
  }
  out.data = { fin, master };
  out.counts = { 'round trips': fin.length, 'trucks in master': master.length, latest: fin.map((f) => f.end || f.start).filter(Boolean).sort().pop() || '' } as any;
}

/* ---------- Truck trip cost ledgers (one sheet per truck, a block per trip) ---------- */
/** One ledger line: [date, details, amount TZS, cost group (the label written beside the group's first line)]. */
export type CostLine = [string | null, string, number | null, string | null];
/** One fuel line: [date, litres, place, rate, amount]. */
export type FuelLine = [string | null, number, string | null, number | null, number | null];
export interface LedgerTrip { no: number; lines: CostLine[]; repairs: CostLine[]; fuel: FuelLine[]; total: number | null; repairsTotal: number | null; rate: number | null; from: string | null; to: string | null; local?: LocalTrip;
  /** Lines written below the block's TOTAL COST (e.g. a "General Service" list): kept, but outside the trip's totals. */
  extra?: CostLine[] }
/** A local (in-country) trip from the trip list of a local-trips sheet. Amounts in TZS. */
export interface LocalTrip {
  trailer: string | null; client: string | null; dest: string | null; cargo: string | null; loaded: string | null; offloaded: string | null; days: number | null;
  /** Sale amount before VAT, VAT (or container offloading), total: outbound and return load. */
  saleOut: number | null; vatOut: number | null; totalOut: number | null; saleIn: number | null; vatIn: number | null; totalIn: number | null;
  cost: number | null; repairs: number | null; gp: number | null; status: string | null; payment: string | null;
}
export interface Ledger { book: string; sheet: string; plate: string; trips: LedgerTrip[]; kind?: 'local' }

const LABEL = /^(total cost|ex\.? ?rate|usd|in usd|total|total litres|total value|allowable litres)$/i;
/** A ledger date: an Excel date, or text typed month first (11/15/2025). Kept as [date, sure?]. */
function ledgerDate(v: Cell | undefined): [string, boolean] | null {
  const s = str(v);
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m && (+m[1] < 2000 || +m[1] > 2100)) return null; // a mistyped year (2325): left undated, not guessed
  // Excel turned month-first text such as 11/12/2025 into 11 Dec: only a day above 12 is certain
  if (m) return [m[0], +m[3] > 12];
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) {
    const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; const a = +m[1], b2 = +m[2];
    const d = a > 12 ? ymd(y, b2, a) : ymd(y, a, b2);
    return d ? [d, true] : null;
  }
  return null;
}
/** Picks, for each date that could be read either way, the reading nearest the trip's certain dates. */
function settleDates(raw: ([string, boolean] | null)[], around: string[]): (string | null)[] {
  const t = (d: string) => Date.parse(d + 'T00:00:00Z');
  const sure = raw.filter((x): x is [string, boolean] => !!x && x[1]).map((x) => t(x[0])).sort((a, b) => a - b);
  const fallback = around.map(t).sort((a, b) => a - b);
  const pool = sure.length ? sure : fallback;
  const mid = pool.length ? pool[Math.floor(pool.length / 2)] : null;
  return raw.map((x) => {
    if (!x) return null;
    if (x[1] || mid == null) return x[0];
    const [y, m, d] = x[0].split('-').map(Number);
    const swapped = ymd(y, d, m);
    if (!swapped || swapped === x[0]) return x[0];
    return Math.abs(t(swapped) - mid) < Math.abs(t(x[0]) - mid) ? swapped : x[0];
  });
}

function readLedger(book: string, name: string, rows: Row[]): Ledger | null {
  const plate = plateOf(name);
  if (!plate) return null;
  const trips: LedgerTrip[] = [];
  type Raw = { trip: LedgerTrip; dates: ([string, boolean] | null)[]; rdates: ([string, boolean] | null)[]; fdates: ([string, boolean] | null)[] };
  const raws: Raw[] = [];
  let cur: Raw | null = null;
  // columns from where TRIP NO is written (B in most sheets, A where column A was deleted):
  // date, details, amount, then the cost group written beside the group's first line
  let o = 1, repCol = 6, fuelCol = -1, group: string | null = null;
  for (const r0 of rows) {
    const r = r0 || [];
    const tn = r.findIndex((v, i) => i < 4 && norm(v) === 'trip no');
    if (tn >= 0) {
      o = tn;
      const no = r.slice(tn + 1, tn + 4).map(num).find((x) => x != null);
      cur = { trip: { no: no ?? trips.length + 1, lines: [], repairs: [], fuel: [], total: null, repairsTotal: null, rate: null, from: null, to: null }, dates: [], rdates: [], fdates: [] };
      trips.push(cur.trip); raws.push(cur); group = null; fuelCol = -1; repCol = o + 5;
      continue;
    }
    if (!cur) continue;
    if (norm(r[o]) === 'date' && norm(r[o + 1]) === 'details') {
      const rc = r.findIndex((v, i) => i > o + 2 && /repairs/i.test(String(v ?? ''))); if (rc > 0) repCol = rc;
      fuelCol = r.findIndex((v) => norm(v) === 'litres');
      continue;
    }
    const text = str(r[o + 1]), amt = num(r[o + 2]);
    if (text && LABEL.test(text)) {
      if (/^total cost$/i.test(text) && cur.trip.total == null) cur.trip.total = amt;
      if (/^ex rate$/i.test(text) && cur.trip.rate == null) cur.trip.rate = amt;
    } else if (text || amt != null) {
      const g = str(r[o + 3]);
      if (g && !/^\d[\d,.]*$/.test(g)) group = g.replace(/\s*-\s*[\d,.]+\s*\/-\s*$/, '').replace(/\s*-\s*[\d,.]+\s*LTRS.*$/i, '').trim();
      cur.trip.lines.push([null, text || '', amt, group]); cur.dates.push(ledgerDate(r[o]));
    }
    // repairs / maintenance during the trip
    const rt = str(r[repCol]), ra = num(r[repCol + 1]);
    if (rt && LABEL.test(rt)) { if (/^total cost$/i.test(rt) && cur.trip.repairsTotal == null) cur.trip.repairsTotal = ra; }
    else if (rt && !/repairs \/ maintenance/i.test(rt) && (ra != null || rt)) { cur.trip.repairs.push([null, rt, ra, 'Repairs']); cur.rdates.push(ledgerDate(r[repCol - 1])); }
    // fuel table: date, litres, place, rate, amount
    if (fuelCol > 0) {
      const l = num(r[fuelCol]);
      if (l != null && l > 0) { cur.trip.fuel.push([null, l, str(r[fuelCol + 1]), num(r[fuelCol + 2]), num(r[fuelCol + 3])]); cur.fdates.push(ledgerDate(r[fuelCol - 1])); }
    }
  }
  if (!trips.length) return null;
  raws.forEach((x) => {
    const sure = [...x.dates, ...x.rdates, ...x.fdates].filter((d): d is [string, boolean] => !!d && d[1]).map((d) => d[0]);
    const fix = (ds: ([string, boolean] | null)[]) => settleDates(ds, sure);
    fix(x.dates).forEach((d, i) => { x.trip.lines[i][0] = d; });
    fix(x.rdates).forEach((d, i) => { x.trip.repairs[i][0] = d; });
    fix(x.fdates).forEach((d, i) => { x.trip.fuel[i][0] = d; });
    const all = [...x.trip.lines, ...x.trip.repairs].map((l) => l[0]).filter((d): d is string => !!d).sort();
    x.trip.from = all[0] || null; x.trip.to = all[all.length - 1] || null;
    if (x.trip.total == null) x.trip.total = x.trip.lines.reduce((a, l) => a + (l[2] || 0), 0) || null;
  });
  return { book, sheet: name.trim(), plate, trips: trips.filter((t) => t.lines.length || t.repairs.length) };
}

/**
 * A local-trips sheet (KHL "T 251 DNB_JULY 25 ONWARDS"): a trip list on the left (TRIP, TRUCK, TRAILER,
 * CLIENT, DESTINATION ... GP / GL, STATUS, PAYMENT), and to its right two columns of blocks headed TRIP NO:
 * the trip's costs, and beside it its repairs. A repair block starts on the same row as its trip's cost
 * block (its own number runs one ahead), so the two are paired by row.
 */
function readLocalLedger(book: string, name: string, rows: Row[]): Ledger | null {
  const plate = plateOf(name);
  const t = table(rows, ['trip', 'truck', 'client', 'destination', 'loading date']);
  if (!plate || !t) return null;
  const c = (r: Row, name: string) => { const i = t.col(name); return i < 0 ? undefined : r?.[i]; };
  // the list header repeats some names (SALE AMOUNT, TOTAL INC. VAT: outbound then inbound): take them by position
  const hdr = (rows[t.head] || []).map((v) => norm(v));
  const all = (n: string) => hdr.map((h, i) => (h === n ? i : -1)).filter((i) => i >= 0);
  const [so, si] = all('sale amount'), [to, ti] = all('total inc. vat');
  const vo = hdr.findIndex((h) => /^vat/.test(h)), vi = hdr.findIndex((h, i) => h === 'vat' && i > vo);
  const at = (r: Row, i: number | undefined) => (i == null || i < 0 ? null : num(r?.[i]));
  const list = new Map<number, LocalTrip>();
  for (const { r } of t.rows) {
    const no = num(c(r, 'trip')); const truck = plateOf(c(r, 'truck'));
    if (no == null || !truck) continue;
    list.set(no, {
      trailer: plateOf(c(r, 'trailer')) || str(c(r, 'trailer')), client: str(c(r, 'client')), dest: str(c(r, 'destination')), cargo: str(c(r, 'cargo')),
      loaded: day(c(r, 'loading date')), offloaded: day(c(r, 'offloading date')), days: (() => { const d = num(c(r, 'total trip days')); return d != null && d >= 0 ? d : null; })(),
      saleOut: at(r, so), vatOut: at(r, vo), totalOut: at(r, to), saleIn: at(r, si), vatIn: at(r, vi), totalIn: at(r, ti),
      cost: num(c(r, 'trip cost')), repairs: num(c(r, 'repairs / misc')), gp: num(c(r, 'gp / gl')), status: str(c(r, 'status')), payment: str(c(r, 'payment')),
    });
  }
  // the blocks: on each TRIP NO row, the first is the costs, the second the repairs of the same trip
  type Blk = { trip: LedgerTrip; dates: ([string, boolean] | null)[]; rdates: ([string, boolean] | null)[]; fdates: ([string, boolean] | null)[]; cc: number; rc: number; cDone: boolean; rDone: boolean; xg: string | null; extra: CostLine[]; xdates: ([string, boolean] | null)[] };
  const blocks: Blk[] = [];
  let cur: Blk | null = null;
  for (const r0 of rows) {
    const r = r0 || [];
    const tn = r.map((v, i) => (i > 10 && norm(v) === 'trip no' ? i : -1)).filter((i) => i >= 0);
    if (tn.length) {
      const no = r.slice(tn[0] + 1, tn[0] + 3).map(num).find((x) => x != null);
      cur = { trip: { no: no ?? blocks.length, lines: [], repairs: [], fuel: [], total: null, repairsTotal: null, rate: null, from: null, to: null }, dates: [], rdates: [], fdates: [], cc: tn[0], rc: tn[1] ?? -1, cDone: false, rDone: false, xg: null, extra: [], xdates: [] };
      blocks.push(cur);
      continue;
    }
    if (!cur || norm(r[cur.cc]) === 'date') continue;
    const b = cur;
    /** A line below a column's TOTAL COST: a heading (text, no amount, no date) names the lines under it. */
    const after = (d: Cell | undefined, t: string | null, a: number | null) => {
      if (t && a == null && !str(d)) { b.xg = t; return; }
      if (!t && !str(d)) return; // an amount alone: the section's own subtotal
      b.extra.push([null, t || '', a, b.xg]); b.xdates.push(ledgerDate(d));
    };
    const text = str(r[cur.cc + 1]), amt = num(r[cur.cc + 2]);
    if (text && LABEL.test(text)) { if (/^total cost$/i.test(text) && cur.trip.total == null) { cur.trip.total = amt; cur.cDone = true; } }
    else if ((text || amt != null) && cur.cDone) after(r[cur.cc], text, amt);
    else if (text || amt != null) {
      cur.trip.lines.push([null, text || '', amt, null]); cur.dates.push(ledgerDate(r[cur.cc]));
      // "fuel - 30 ltrs", "FUEL 350 LTRS": the litres bought (not "70 LTRS EACH", shared with another truck)
      const f = text?.match(/^fuel\b\D*?([\d,.]+)\s*ltrs?\b/i);
      if (f && !/\beach\b/i.test(text!)) { cur.trip.fuel.push([null, +f[1].replace(/,/g, ''), null, null, amt]); cur.fdates.push(ledgerDate(r[cur.cc])); }
    }
    if (cur.rc > 0) {
      const rt = str(r[cur.rc + 1]), ra = num(r[cur.rc + 2]);
      if (rt && LABEL.test(rt)) { if (/^total cost$/i.test(rt) && cur.trip.repairsTotal == null) { cur.trip.repairsTotal = ra; cur.rDone = true; } }
      else if ((rt || ra != null) && cur.rDone) after(r[cur.rc], rt, ra);
      else if (rt || ra != null) { cur.trip.repairs.push([null, rt || '', ra, 'Repairs']); cur.rdates.push(ledgerDate(r[cur.rc])); }
    }
  }
  const byNo = new Map(blocks.map((b) => [b.trip.no, b]));
  const nos = [...new Set([...list.keys(), ...byNo.keys()])].sort((a, b) => a - b);
  const trips = nos.map((no) => {
    const b = byNo.get(no); const L = list.get(no);
    const trip: LedgerTrip = b?.trip || { no, lines: [], repairs: [], fuel: [], total: null, repairsTotal: null, rate: null, from: null, to: null };
    if (b) {
      const around = [L?.loaded, L?.offloaded].filter((d): d is string => !!d);
      const sure = [...b.dates, ...b.rdates, ...b.fdates].filter((d): d is [string, boolean] => !!d && d[1]).map((d) => d[0]);
      const fix = (ds: ([string, boolean] | null)[]) => settleDates(ds, sure.length ? sure : around);
      fix(b.dates).forEach((d, i) => { trip.lines[i][0] = d; });
      fix(b.rdates).forEach((d, i) => { trip.repairs[i][0] = d; });
      fix(b.fdates).forEach((d, i) => { trip.fuel[i][0] = d; });
      if (b.extra.length) { fix(b.xdates).forEach((d, i) => { b.extra[i][0] = d; }); trip.extra = b.extra; }
    }
    if (L) { trip.local = L; if (trip.total == null) trip.total = L.cost; if (trip.repairsTotal == null) trip.repairsTotal = L.repairs; }
    if (trip.total == null && trip.lines.length) trip.total = trip.lines.reduce((a, l) => a + (l[2] || 0), 0) || null;
    const ds = [L?.loaded, L?.offloaded, ...trip.lines.map((l) => l[0]), ...trip.repairs.map((l) => l[0])].filter((d): d is string => !!d).sort();
    trip.from = L?.loaded || ds[0] || null; trip.to = L?.offloaded || ds[ds.length - 1] || null;
    return trip;
  }).filter((x) => x.local || x.lines.length || x.repairs.length);
  return trips.length ? { book, sheet: name.trim(), plate, trips, kind: 'local' } : null;
}

/** Ledger dates after the workbook was saved can't be spent yet (a mistyped year, 2027 for 2026): left undated. */
function dropFuture(l: Ledger, saved: string | null) {
  const lim = (saved || new Date().toISOString()).slice(0, 10);
  for (const t of l.trips) {
    for (const x of [...t.lines, ...t.repairs, ...(t.extra || [])]) if (x[0] && x[0] > lim) x[0] = null;
    for (const f of t.fuel) if (f[0] && f[0] > lim) f[0] = null;
    if (t.to && t.to > lim) { const ds = [...t.lines, ...t.repairs].map((x) => x[0]).filter((d): d is string => !!d).sort(); t.to = t.local?.offloaded || ds[ds.length - 1] || t.from; }
  }
}

function readCosts(b: XlsxBook, out: ParsedBook) {
  const book = /\bKHL\b/i.test(out.file) ? 'KHL' : /\bFCL\b/i.test(out.file) ? 'FCL' : out.file.replace(/\.xlsx$/i, '');
  const ledgers: Ledger[] = [];
  const registered: { plate: string; date: string }[] = [];
  for (const s of b.sheets) {
    if (!PLATE_SHEET.test(s.name)) {
      // the FCL book's Sheet1: a summary per truck whose only typed column is the registration date
      // (its other columns point at cells that were deleted: #REF!)
      const R = table(s.rows, ['TRUCK', 'DATE REGIST']);
      if (R) {
        for (const { r } of R.rows) { const g = getter(R, r); const plate = plateOf(g('TRUCK')), d = day(g('DATE REGIST')); if (plate && d) registered.push({ plate, date: d }); }
        out.skipped.push('Sheet "' + s.name.trim() + '": registration dates read (' + registered.length + ' trucks); its other columns are broken formulas (#REF!)');
      } else if (s.rows.some((r) => r?.some((v) => str(v)))) out.skipped.push('Sheet "' + s.name + '": not a truck ledger');
      continue;
    }
    const l = readLedger(book, s.name, s.rows) || readLocalLedger(book, s.name, s.rows);
    if (l && l.trips.length) { dropFuture(l, out.saved); ledgers.push(l); }
    else out.skipped.push('Sheet "' + s.name.trim() + '": no TRIP NO blocks (a different layout, left out)');
  }
  out.data = { book, ledgers, registered };
  out.counts = { trucks: new Set(ledgers.map((l) => l.plate)).size, trips: ledgers.reduce((a, l) => a + l.trips.length, 0), lines: ledgers.reduce((a, l) => a + l.trips.reduce((s, t) => s + t.lines.length + t.repairs.length, 0), 0) };
}
