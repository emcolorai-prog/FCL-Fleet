/* Puts FCL's Excel workbooks (read by lib/excel/fclExcel) into the workspace. Pure: the current FCL
   snapshot (F) and workspace (db) in, the new ones and a report of what changed out. Used by the sync
   endpoint (server/excel/sync.ts, api/excel-sync) and the command line (npm run sync:excel).

   1. The raw data are replaced in F, in the shapes of the fcl-ops export: each truck's tracker, the
      breakdown log, the fines, the Finance register; insurance claims and the trip cost ledgers are added.
   2. The workspace is worked out again from F (data/buildFcl) and merged into the tables:
      - a record keeps the id FCL gave it (Trip Ref, BD-0001, FN-0001, IC-0001, Finance Trip ID), so a
        sync again updates it in place; records made in the app or from WhatsApp are never touched;
      - fields the app or live GPS added to a record stay (comments, GPS stages…);
      - a sheet older than what live GPS has seen since never undoes it: a trip GPS ended stays ended,
        and a trip GPS opened after the sheet's date is not closed by it.
   Nothing is invented: what a sheet leaves empty stays empty. */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { buildFcl, sameTrip, tripStart } from '../../data/buildFcl';
import type { Db, FclRaw, Trip } from '../../data/types';
import { GPS_SOURCE } from '../gpsTrips';
import { BOOK_LABEL, type BookKind, type ParsedBook, compactPlate, title } from './fclExcel';

export interface Change { added: number; updated: number; removed: number }
export interface SyncReport {
  at: string; by: string;
  books: { file: string; kind: BookKind; label: string; asOf: string; savedBy: string | null; counts: Record<string, number>; skipped: string[] }[];
  /** Records added / updated / removed, per collection. */
  changes: Record<string, Change>;
  /** Things to know about this sync (an older sheet, trucks added…). */
  notes: string[];
  /** The FCL snapshot keys that changed (written to fcl_snapshot). */
  fKeys: string[];
}

const DAY = 864e5;
const OWNER: Record<string, string> = { KHL: 'Kwik Haulage Ltd', FCL: 'FCL Transport' };
const isRep = (t: Trip) => /^Tracking report/.test(String(t.source || ''));
const isFin = (t: Trip) => /^Finance/.test(String(t.source || ''));
const eatEvening = (d: string | null | undefined) => (d ? new Date(Date.parse(d.slice(0, 10) + 'T18:00:00+03:00')).toISOString() : null);
const fmt = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Dar_es_Salaam' });
const nameKey = (s: string | null | undefined) => String(s || '').toUpperCase().replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim();
/** The same value, keys in any order (the database's jsonb keeps its own key order). */
const canon = (v: unknown): unknown => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon((v as Record<string, unknown>)[k])])) : v);
const same = (a: unknown, b: unknown) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

/** Newest workbook of each kind (cost ledgers: of each file family, FCL / KHL). */
function newest(books: ParsedBook[]) {
  const by = new Map<string, ParsedBook>();
  for (const b of books) {
    const k = b.kind === 'costs' ? 'costs:' + b.data.book : b.kind;
    const o = by.get(k);
    if (!o || b.asOf > o.asOf) by.set(k, b);
  }
  return by;
}

/** A list of records kept in step with a fresh set: same id → merged, new → added, owned and gone → removed. */
function merge<T extends { id: string }>(cur: T[], fresh: T[], ch: Change, owned: (r: T) => boolean, mix: (e: T, f: T) => T = (e, f) => ({ ...e, ...f })): T[] {
  const ids = new Set(fresh.map((f) => f.id));
  const out = cur.filter((r) => { const gone = owned(r) && !ids.has(r.id); if (gone) ch.removed++; return !gone; });
  const pos = new Map(out.map((r, i) => [r.id, i]));
  for (const f of fresh) {
    const i = pos.get(f.id);
    if (i == null) { out.push(f); pos.set(f.id, out.length - 1); ch.added++; continue; }
    const m = mix(out[i], f);
    if (!same(m, out[i])) { out[i] = m; ch.updated++; }
  }
  return out;
}

export function applyBooks(F0: FclRaw, db0: Db, all: ParsedBook[], opts: { now?: number; by?: string } = {}): { F: FclRaw; db: Db; report: SyncReport } {
  const now = opts.now ?? Date.now();
  const nowIso = new Date(now).toISOString();
  const by = newest(all);
  const report: SyncReport = {
    at: nowIso, by: opts.by || 'Excel sync', changes: {}, notes: [], fKeys: [],
    books: [...by.values()].map((b) => ({ file: b.file, kind: b.kind, label: BOOK_LABEL[b.kind] + (b.kind === 'costs' ? ' (' + b.data.book + ')' : ''), asOf: b.asOf, savedBy: b.savedBy, counts: b.counts, skipped: b.skipped })),
  };
  const chg = (k: string) => (report.changes[k] ??= { added: 0, updated: 0, removed: 0 });
  const fKeys = new Set<string>(['meta']);
  const tripsBook = by.get('trips'), bdBook = by.get('breakdowns'), finesBook = by.get('fines'), claimsBook = by.get('claims'), finBook = by.get('finance');

  /* ---------- 1. the raw data (F) ---------- */
  const F: FclRaw = { ...F0, meta: { ...F0.meta }, assets: [...F0.assets] };
  const idx = new Map<string, number>();
  F.assets.forEach((a, i) => { if (a.type === 'truck') idx.set(compactPlate(String(a.reg)), i); });
  const added: string[] = [];
  /** The truck's asset, copied so it can be changed (made when `make` says so and it is new). */
  const edit = (plate: string, make?: { owner?: string | null }) => {
    const k = compactPlate(plate);
    let i = idx.get(k);
    if (i == null) {
      if (!make) return null;
      F.assets.push({ id: 'XL-' + k, reg: plate, type: 'truck', owner: (make.owner && OWNER[make.owner]) || make.owner || 'FCL Transport', status: 'active', oosReason: null, oosAt: null, gpsUnit: false, year: null, purchased: null, ins: null, fine: null, parking: null, note: null, source: 'Excel' });
      i = F.assets.length - 1; idx.set(k, i); added.push(plate);
    } else F.assets[i] = { ...F.assets[i] };
    fKeys.add('assets');
    return F.assets[i];
  };
  const idOf = (plate: string | null | undefined) => { const i = plate ? idx.get(compactPlate(plate)) : undefined; return i == null ? null : String(F.assets[i].id); };
  const excel: Record<string, any> = { ...(F.meta.excel || {}) };
  const stamp = (b: ParsedBook) => { excel[b.kind === 'costs' ? 'costs:' + b.data.book : b.kind] = { file: b.file, asOf: b.asOf, saved: b.saved, savedBy: b.savedBy, synced: nowIso, counts: b.counts, skipped: b.skipped.length }; };
  const older = (b: ParsedBook, prev: string | null | undefined) => {
    if (prev && Date.parse(b.asOf) < Date.parse(prev)) report.notes.push(b.file + ' is older (' + fmt(b.asOf) + ') than the copy already synced (' + fmt(prev) + '): synced anyway, as asked.');
  };

  if (finBook) {
    older(finBook, excel.finance?.asOf);
    for (const m of finBook.data.master as any[]) {
      const a = edit(m.plate, /active/i.test(m.fleetStatus || '') ? { owner: m.owner } : undefined);
      if (!a) continue;
      Object.assign(a, { ownerCode: m.owner, truckType: m.type, capacity: m.capacity, fleetStatus: m.fleetStatus, price: m.price, bought: m.bought, built: m.built,
        trailerOwner: m.trailerOwner, trailerPrice: m.trailerPrice, trailerBought: m.trailerBought, trailerBuilt: m.trailerBuilt,
        danglerOwner: m.danglerOwner, danglerPrice: m.danglerPrice, danglerBought: m.danglerBought, danglerBuilt: m.danglerBuilt });
      if (!a.model && m.model) a.model = m.model;
      if (!a.trailer && m.trailer) a.trailer = m.trailer;
      if (!a.dangler && m.dangler) a.dangler = m.dangler;
    }
    F.fin = (finBook.data.fin as any[]).map((f) => ({ ...f, truck: idOf(f.reg) }));
    // every Truck_Master row as Finance keeps it, disposed trucks included (those are not added to the fleet)
    (F as any).finMaster = finBook.data.master; fKeys.add('finMaster');
    F.meta.financeLastImport = finBook.asOf;
    fKeys.add('fin'); stamp(finBook);
  }

  if (tripsBook) {
    older(tripsBook, excel.trips?.asOf);
    const at = tripsBook.asOf;
    for (const t of tripsBook.data.trucks as any[]) {
      const a = edit(t.plate, {});
      if (!a) continue;
      Object.assign(a, { make: t.make || a.make || null, model: t.model || a.model || null, truckStatus: t.status, trailer: t.trailer || a.trailer || null, dangler: t.dangler || a.dangler || null, driverName: t.driver || a.driverName || null });
      if (/written off|sold/i.test(t.status || '')) { a.status = 'out_of_service'; a.oosReason = t.status + ' (trip tracker)'; }
      else if (/trip tracker/.test(a.oosReason || '')) { a.status = 'active'; a.oosReason = null; }
    }
    for (const r of tripsBook.data.rows as any[]) {
      const a = edit(r.plate, {})!;
      if (a.tracker && a.tracker.at > at) continue; // a newer tracker row is already there
      const { plate: _p, row: _r, trailer, dangler, driver, ...rest } = r;
      a.tracker = { ...rest, snap: 0, at, trailer, dangler, driver, source: 'excel' };
      if (trailer) a.trailer = trailer;
      if (dangler) a.dangler = dangler;
      if (driver) a.driverName = driver;
      if (r.phase === 'WRITTEN OFF') { a.status = 'out_of_service'; a.oosReason = 'Written off (trip tracker)'; }
    }
    F.meta.trackerLast = at;
    F.meta.quality = (F.meta.quality || []).filter((q: string) => !/Tracking report import stopped/.test(q));
    stamp(tripsBook);
  }

  if (bdBook) {
    older(bdBook, excel.breakdowns?.asOf);
    F.bdManual = (bdBook.data.rows as any[]).map((b) => ({ ...b, truck: idOf(b.reg) }));
    fKeys.add('bdManual'); stamp(bdBook);
  }
  if (finesBook) {
    older(finesBook, excel.fines?.asOf);
    F.fines = (finesBook.data.rows as any[]).map((f) => ({ ...f, truck: idOf(f.reg) }));
    F.meta.fxRates = finesBook.data.rates;
    fKeys.add('fines'); stamp(finesBook);
  }
  if (claimsBook) {
    older(claimsBook, excel.claims?.asOf);
    F.claims = (claimsBook.data.rows as any[]).map((c) => ({ ...c, truck: idOf(c.reg) }));
    fKeys.add('claims'); stamp(claimsBook);
  }
  for (const [k, b] of by) {
    if (!k.startsWith('costs:')) continue;
    older(b, excel[k]?.asOf);
    F.tripCosts = [...((F.tripCosts as any[]) || []).filter((l) => l.book !== b.data.book), ...b.data.ledgers];
    for (const r of (b.data.registered || []) as { plate: string; date: string }[]) { const a = edit(r.plate); if (a) a.registered = r.date; }
    fKeys.add('tripCosts'); stamp(b);
  }
  if (finBook || bdBook || finesBook) F.meta.quality = (F.meta.quality || []).filter((q: string) => !/Finance and manual tracker imports stopped/.test(q));
  F.meta.excel = excel;
  if (added.length) report.notes.push('Trucks added to the fleet from the Excel files: ' + added.join(', ') + '.');

  /* ---------- 2. the workspace, worked out again and merged ---------- */
  const D = buildFcl({ ...F, whatsapp: F.whatsapp || { recent: [], total: 0 } } as FclRaw);
  const db: Db = { ...db0 };

  // trucks: master data and the tracker's pairing; status only where the tracker says so
  /** Trucks live GPS has on a trip opened after the trip tracker's date: the sheet is older news for them. */
  const gpsLater = new Set(tripsBook ? db0.trips.filter((t) => t.source === GPS_SOURCE && Date.parse(String(t.created)) > Date.parse(tripsBook.asOf)).map((t) => t.plate) : []);
  if (gpsLater.size) report.notes.push('Live GPS has ' + [...gpsLater].join(', ') + ' on a trip that started after the trip tracker of ' + fmt(tripsBook!.asOf) + ': their status is left to GPS.');
  if (tripsBook || finBook) {
    const phase = new Map<string, any>();
    if (tripsBook) (tripsBook.data.rows as any[]).forEach((r) => { if (!gpsLater.has(r.plate)) phase.set(r.plate, r); });
    db.vehicles = merge(db0.vehicles, D.vehicles, chg('trucks'), () => false, (e, f) => {
      const v = { ...e, trailer: f.trailer ?? e.trailer, dangler: f.dangler ?? e.dangler ?? null, driverName: f.driverName ?? e.driverName ?? null, capacity: f.capacity ?? e.capacity ?? null, truckType: f.truckType ?? e.truckType ?? null, truckStatus: f.truckStatus ?? e.truckStatus ?? null,
        model: f.model !== 'Make / model not on file' ? f.model : e.model, make: f.make !== '—' ? f.make : e.make, year: e.year ?? f.year, oos: f.oos ?? null };
      const r = phase.get(e.plate);
      if (r) {
        if (r.phase === 'WORKSHOP' && e.status !== 'Breakdown') v.status = 'Workshop';
        else if (/^ACCIDENT/.test(r.phase)) v.status = 'Breakdown';
        else if (f.oos) v.status = 'Workshop';
        // left the workshop in the tracker: live GPS and the trip work out where it is now (lib/liveData)
        else if (e.status === 'Workshop' && /^(OUTBOUND|INBOUND|COMPLETED|HELD)/.test(r.phase) && r.dates?.wsOut) v.status = 'Idle';
      }
      return v;
    });
  }

  // drivers named on the trip tracker who are not on file yet (GPS only knows the ones Trakzee shows)
  if (tripsBook) {
    const ch = chg('drivers');
    const drivers = [...db0.drivers];
    const known = new Map(drivers.map((d, i) => [nameKey(d.name), i]));
    db.vehicles = db.vehicles.map((v) => {
      const n = nameKey(v.driverName);
      if (!n) return v;
      let i = known.get(n);
      if (i == null) {
        drivers.push({ id: 'DR-XL-' + n.replace(/ /g, '-'), name: title(n), status: 'On file (trip tracker)', plate: v.plate, phone: null, nat: '—', licClass: 'Licence not on file', licNo: null, licExpiry: null, medExpiry: null, score: null, ontime: null, kpl: null, harsh: null, trips30: null, joined: '', advance: 0, branch: 'Dar es Salaam (HQ)', lastSeen: undefined, lastTruck: v.plate, source: 'Trip tracker (Excel)' });
        i = drivers.length - 1; known.set(n, i); ch.added++;
      } else if (drivers[i].source === 'Trip tracker (Excel)' && drivers[i].plate !== v.plate) {
        drivers[i] = { ...drivers[i], plate: v.plate, lastTruck: v.plate }; ch.updated++;
      }
      return v.driverId ? v : { ...v, driverId: drivers[i].id };
    });
    db.drivers = drivers;
  }

  // trips
  if (finBook || tripsBook) {
    let trips = [...db0.trips];
    if (finBook) {
      // a Finance trip with the number of a tracker or GPS trip already on file: the same trip when it
      // started within 20 days (Finance's record then closes it), else another trip under a FIN- id
      const onFile = new Map(db0.trips.map((t) => [t.id, t]));
      const fin = D.trips.filter(isFin).map((t) => { const e = onFile.get(t.id); return e && !isFin(e) && !sameTrip(tripStart(e), t.fin?.start || tripStart(t)) ? { ...t, id: 'FIN-' + t.id } : t; });
      trips = merge(trips, fin, chg('trips (Finance register)'), isFin);
    }
    if (tripsBook) {
      const ch = chg('trips (trip tracker)');
      const atMs = Date.parse(tripsBook.asOf);
      const fresh = new Map(D.trips.filter((t) => isRep(t) && /\(Excel\)$/.test(String(t.source))).map((t) => [t.plate, t]));
      const pos = () => new Map(trips.map((t, i) => [t.id, i]));
      let at = pos();
      const put = (t: Trip) => { const i = at.get(t.id); if (i == null) { trips.push(t); at.set(t.id, trips.length - 1); ch.added++; } else if (!same(trips[i], t)) { trips[i] = t; ch.updated++; } };
      const close = (t: Trip, day: string | null | undefined, why: string): Trip => ({ ...t, status: 'Delivered', stage: 4, progress: 1, delivered: eatEvening(day) || t.delivered || null, why, health: null, late: 0, tstatus: null, statusAt: nowIso });
      const KEEP = ['status', 'stage', 'near', 'direction', 'delivered', 'statusAt', 'progress', 'x', 'y', 'day', 'health', 'late', 'tstatus', 'created', 'customer', 'cargo', 'weight', 'route'];
      for (const r of tripsBook.data.rows as any[]) {
        const mine = trips.filter((t) => t.plate === r.plate);
        const X = fresh.get(r.plate);
        const newerGps = mine.find((t) => t.source === GPS_SOURCE && Date.parse(String(t.created)) > atMs);
        const openRep = mine.filter((t) => isRep(t) && t.status !== 'Delivered' && (!X || t.id !== X.id) && (Date.parse(String(t.created || '')) || 0) <= atMs + DAY);
        if (X) {
          const i = at.get(X.id);
          if (i != null) {
            const E = trips[i];
            // the trip goes on: the sheet's dates, checkpoints and remarks; what live GPS saw since stays
            const gpsOwns = E.status === 'Delivered' || !!E.gpsLive;
            const keep = gpsOwns ? Object.fromEntries(KEEP.filter((k) => k in E).map((k) => [k, E[k]])) : { created: E.created ?? X.created };
            put({ ...E, ...X, ...keep, driverId: E.driverId || X.driverId, driver: E.driver || X.driver, revenue: X.revenue ?? E.revenue ?? null, profit: X.profit ?? E.profit ?? null });
          } else if (newerGps) {
            // live GPS already has the truck on a later trip: this one is kept as history, ended
            put(close(X, null, 'Trip tracker of ' + fmt(tripsBook.asOf) + ': ' + (X.why || 'on the road') + ' · live GPS opened a later trip (' + fmt(String(newerGps.created)) + ')'));
          } else {
            put(X);
            for (const o of openRep) put(close(o, X.dates?.wsIn || X.dates?.wsOut || null, 'Next trip (' + (X.tripRef || X.id) + ') started in the trip tracker'));
            // a trip GPS opened before the sheet's date is this same trip: the tracker's one stands
            for (const g of mine.filter((t) => t.source === GPS_SOURCE && t.status !== 'Delivered' && Date.parse(String(t.created)) <= atMs + DAY)) {
              trips = trips.filter((t) => t.id !== g.id); at = pos(); ch.removed++;
            }
          }
        } else if (/^(COMPLETED|WORKSHOP|WRITTEN OFF)/.test(r.phase || '')) {
          const why = r.phase === 'COMPLETED' ? 'Completed in the trip tracker' : r.phase === 'WORKSHOP' ? 'In the workshop for the next trip (trip tracker)' : 'Truck written off (trip tracker)';
          for (const o of openRep) put(close(o, r.dates?.offloadedRet || r.dates?.wsIn || tripsBook.asOf, why));
        }
      }
    }
    if (finBook) {
      // each tracker trip's revenue from the Finance row of the same trip (same truck, started within
      // 20 days), never from a row that only shares its number
      const ch = chg('trips (Finance register)');
      const byPlate = new Map<string, any[]>();
      (F.fin as any[]).forEach((f) => { if (f.reg) byPlate.set(f.reg, [...(byPlate.get(f.reg) || []), f]); });
      trips = trips.map((t) => {
        if (!isRep(t)) return t;
        const f = (byPlate.get(t.plate) || []).find((x) => sameTrip(tripStart(t), x.start || x.loadDate));
        const revenue = f ? f.rev ?? null : null, profit = f ? f.profit ?? null : null;
        if ((t.revenue ?? null) === revenue && (t.profit ?? null) === profit) return t;
        ch.updated++;
        return { ...t, revenue, profit, finId: f ? f.id : null };
      });
    }
    db.trips = trips;
    db.customers = merge(db0.customers, D.customers.map((c) => ({ ...c, id: db0.customers.find((x) => x.name === c.name)?.id || c.id })), chg('customers'), () => false,
      (e, f) => ({ ...e, trips: f.trips, revenue: f.revenue, rev26: f.rev26, last: f.last, legs: (f as Record<string, unknown>).legs }));
    // a new customer must not take the id of one already on file
    const used = new Set<string>(); let n = Math.max(100, ...db.customers.map((c) => +String(c.id).replace(/\D/g, '') || 0));
    db.customers = db.customers.map((c) => { if (!used.has(c.id)) { used.add(c.id); return c; } const id = 'C-' + ++n; used.add(id); return { ...c, id }; });
  }

  // job cards: the breakdown tracker's jobs, and the trucks the trip tracker has in the workshop
  if (bdBook || tripsBook) {
    let cards = db0.jobCards;
    const fromLog = (j: Db['jobCards'][number]) => /^Breakdown tracker/.test(String(j.source || ''));
    if (bdBook) cards = merge(cards, D.jobCards.filter(fromLog), chg('job cards (breakdown tracker)'), fromLog);
    if (tripsBook) {
      const ch = chg('job cards (in workshop)');
      const ws = D.jobCards.filter((j) => /^WS-/.test(j.id) && j.source === 'Tracking report' && !gpsLater.has(j.plate));
      const ids = new Set(ws.map((j) => j.id));
      cards = merge(cards, ws, ch, () => false, (e, f) => ({ ...e, ...f, opened: e.opened && f.opened && e.opened < f.opened ? e.opened : f.opened, stage: e.stage === 'Closed' ? f.stage : e.stage }))
        .map((j) => (/^WS-/.test(j.id) && j.source === 'Tracking report' && !ids.has(j.id) && !gpsLater.has(j.plate) && j.stage !== 'Closed' ? (ch.updated++, { ...j, stage: 'Closed', liveNote: 'Out of the workshop in the trip tracker of ' + fmt(tripsBook.asOf) }) : j));
    }
    db.jobCards = cards;
  }

  // incidents: fines (FN-) and insurance claims (IC-)
  if (finesBook) db.incidents = merge(db.incidents, D.incidents.filter((i) => /^FN-/.test(i.id)), chg('fines'), (i) => /^FN-/.test(i.id));
  if (claimsBook) db.incidents = merge(db.incidents, D.incidents.filter((i) => i.type === 'Insurance claim'), chg('insurance claims'), (i) => /^IC-/.test(i.id));

  // integrations page: the cards that describe the Excel files
  const XL_CARDS = new Set(['SharePoint tracking report', 'Finance trip register', 'Excel trackers (SharePoint)']);
  const cards = D.integrations.filter((i) => XL_CARDS.has(i.name)).map((i) => ({ ...i, id: db0.integrations.find((x) => x.name === i.name)?.id || 'I-XL' }));
  db.integrations = merge(db0.integrations, cards, chg('integrations'), () => false);

  // the "tracking report import stopped" notice is over; one notice says what this sync did
  const total = Object.values(report.changes).reduce((a, c) => a + c.added + c.updated + c.removed, 0);
  db.notifications = [
    { id: 'N-XL-' + now, mod: 'ai', title: 'Excel trackers synced', text: report.books.map((b) => b.label + ' (' + fmt(b.asOf) + ')').join(' · ') + ' — ' + total + ' records changed.', time: nowIso, read: false, route: 'integrations' },
    ...db0.notifications.map((x) => (tripsBook && x.title === 'Tracking report import stopped' && !x.resolved ? { ...x, resolved: true, read: true } : x)),
  ];
  db.audit = [{ id: 'A-XL-' + now, time: nowIso, user: report.by, action: 'Excel sync: ' + report.books.map((b) => b.file).join(', '), record: total + ' records', device: 'Excel sync' }, ...db0.audit];

  report.fKeys = [...fKeys];
  return { F, db, report };
}
