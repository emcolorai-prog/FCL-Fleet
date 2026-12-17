/* Builds the workspace from FCL's own data (the fcl-ops export). Port of the legacy fcl-live.js.
   Every record comes from the export; where FCL has no source (fuel, driver register, rates,
   trailer pairing) collections stay empty and the pages say so.
   Pure: runs in the browser (demo mode) and in Node (scripts/seed-supabase.ts). */
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Db, Driver, FclRaw, Integration, Notification, Trip, Vehicle } from './types';
import { APPROVALS, AUTOMATIONS } from './reference';

/* ---------- map: real projection of the Dar es Salaam – Kolwezi corridor ---------- */
const LNG0 = 24.6, LAT0 = -5.2, K = 64.1;
export const proj = (lat: number, lng: number): [number, number] => [(lng - LNG0) * K, (LAT0 - lat) * K];

const C: Record<string, [string, number, number]> = {
  dar: ['Dar es Salaam', -6.82, 39.27], mor: ['Morogoro', -6.82, 37.66], mik: ['Mikumi', -7.41, 36.97], iri: ['Iringa', -7.77, 35.69], mak: ['Makambako', -8.85, 34.83],
  mby: ['Mbeya', -8.91, 33.46], tun: ['Tunduma / Nakonde', -9.3, 32.77], chn: ['Chinsali', -10.55, 32.07], mpi: ['Mpika', -11.83, 31.45], ser: ['Serenje', -13.23, 30.23],
  mku: ['Mkushi', -13.62, 29.39], kap: ['Kapiri Mposhi', -13.97, 28.68], ndo: ['Ndola', -12.96, 28.64], kas: ['Kasumbalesa', -12.27, 27.8], lub: ['Lubumbashi', -11.66, 27.48],
  lik: ['Likasi', -10.98, 26.73], fun: ['Fungurume', -10.62, 26.32], kol: ['Kolwezi', -10.72, 25.47],
};
const CITIES: Record<string, [string, number, number]> = {};
Object.entries(C).forEach(([k, c]) => {
  const p = proj(c[1], c[2]);
  CITIES[k] = [c[0], +p[0].toFixed(1), +p[1].toFixed(1)];
});
const CORRIDOR = ['dar', 'mor', 'mik', 'iri', 'mak', 'mby', 'tun', 'chn', 'mpi', 'ser', 'mku', 'kap', 'ndo', 'kas', 'lub', 'lik', 'fun', 'kol'];

const SEG: number[] = [];
let TOT = 0;
for (let i = 0; i < CORRIDOR.length - 1; i++) {
  const a = CITIES[CORRIDOR[i]], b = CITIES[CORRIDOR[i + 1]];
  const l = Math.hypot(b[1] - a[1], b[2] - a[2]);
  SEG.push(l);
  TOT += l;
}
/** Position along the corridor, 0 (Dar) to 1 (Kolwezi), of a projected map point. */
const along = (x: number, y: number) => {
  let best = Infinity, pos = 0, acc = 0;
  for (let i = 0; i < SEG.length; i++) {
    const a = CITIES[CORRIDOR[i]], b = CITIES[CORRIDOR[i + 1]];
    const dx = b[1] - a[1], dy = b[2] - a[2];
    let t = ((x - a[1]) * dx + (y - a[2]) * dy) / (dx * dx + dy * dy);
    t = Math.max(0, Math.min(1, t));
    const d = Math.hypot(a[1] + t * dx - x, a[2] + t * dy - y);
    if (d < best) { best = d; pos = acc + t * SEG[i]; }
    acc += SEG[i];
  }
  return pos / TOT;
};
const nearest = (lat: number, lng: number) => {
  let best = '', bd = Infinity;
  Object.values(C).forEach((c) => {
    const d = Math.hypot(c[1] - lat, (c[2] - lng) * Math.cos((lat * Math.PI) / 180));
    if (d < bd) { bd = d; best = c[0]; }
  });
  return { name: best, km: Math.round(bd * 111) };
};

export const FCLMAP = {
  CITIES, LATLNG: C, PATHS: { corridor: CORRIDOR }, proj, along, nearest,
  big: ['dar', 'tun', 'kas', 'lub', 'kol', 'ndo'],
  borders: { tun: 'Tunduma', kas: 'Kasumbalesa/Sakania' } as Record<string, string>,
  labels: [['TANZANIA', 640, 70], ['ZAMBIA', 600, 530], ['DR CONGO', 40, 120], ['MALAWI', 560, 430]] as [string, number, number][],
  water: ['M 300 -10 Q 330 80 360 150 T 420 250', 'M 620 260 Q 640 330 650 420 T 680 560', 'M 270 230 Q 268 260 276 290'],
};

/* ---------- rules ---------- */
export const FCL_RULE = { target: 44, allowed: 60, overdue: 100, text: 'FCL tracking rule: on track up to day 44 of a round trip, watch to day 60, overdue to day 100, urgent beyond.' };
/** The day a trip started (YYYY-MM-DD): its tracker dates, else when it was opened. */
export const tripStart = (t: { dates?: any; created?: string | null }): string | null => {
  const d = t.dates || {};
  return d.loaded || d.start || d.exitPort || d.atLoading || d.wsOut || (t.created ? String(t.created).slice(0, 10) : null);
};
/** Two start days belong to the same round trip (within 20 days). */
export const sameTrip = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && Math.abs(Date.parse(a.slice(0, 10)) - Date.parse(b.slice(0, 10))) <= 20 * 864e5;
/** Tracker phases that are a trip on the road (HELD / ACCIDENT keep their trip open). */
const ACTIVE_PHASE = /^(OUTBOUND|INBOUND|HELD|ACCIDENT)/;
const health = (day: number | null): Trip['health'] => (day == null ? null : day <= 44 ? 'On track' : day <= 60 ? 'Watch' : day <= 100 ? 'Overdue' : 'Urgent');
const compact = (reg: string) => reg.replace(/\s+/g, '');
const titleCase = (s: string | null | undefined) => (s || '').toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase());

const FUEL_RULES = ['Consumption above route norm + 8%', 'Fill larger than tank capacity', 'Fill with no GPS stop at station', 'Odometer on LPO differs from GPS by > 2%', 'Fuel-level sensor drop while parked', 'Two fills within 150 km'];

/** Empty workspace (no data loaded). */
export function buildEmpty(): Db {
  const nowIso = new Date().toISOString();
  return {
    mode: 'live', source: 'empty', vehicles: [], drivers: [], trips: [], customers: [], orders: [], invoices: [], payables: [], settlements: [], lpos: [], fuelChecks: [], stations: [],
    fuelRules: FUEL_RULES.map((name) => ({ name, hits: 0, on: true })),
    jobCards: [], parts: [], tyres: [], services: [], purchaseOrders: [], documents: [], borders: [], incidents: [],
    users: [{ id: 'U-1', name: 'Workspace Admin', email: 'admin@yourcompany.com', role: 'Administrator', branch: 'Dar es Salaam (HQ)', status: 'Active', last: nowIso, twofa: true }],
    audit: [{ id: 'A0', time: nowIso, user: 'System', action: 'Workspace created', record: '—', device: 'Automatic' }],
    inbox: [], notifications: [{ id: 'N0', mod: 'ai', title: 'Welcome to FCL Fleet', text: 'Your live workspace is ready. Start by adding vehicles and drivers, or import them from Excel.', time: nowIso, read: false, route: 'dashboard' }],
    metrics: null, supervisors: [], breakdowns: [], vouchers: [], chatUsers: [], gateLog: [], dailyAlerts: null,
    automations: AUTOMATIONS.map((a, i) => ({ id: 'AU' + i, name: a[0], desc: a[1], channel: a[2], on: false, sent: 0 })),
    integrations: [],
    approvals: APPROVALS.map((a) => ({ ...a })),
    company: { name: 'Your Company Ltd', fy: 'Jan – Dec', tally: 'Not linked', currency: 'USD', tz: 'Africa/Dar_es_Salaam', twofa: true, backups: 'Every 6 h · kept 90 days', retention: '7 years (tax)' },
    me: { name: 'Workspace Admin', role: 'Administrator', email: 'admin@yourcompany.com' },
  };
}

export function buildFcl(F: FclRaw): Db {
  const SNAP = Date.parse(F.meta.snapshot);
  const dayOf = (dateStr: string | null) => (dateStr ? Math.max(0, Math.floor((SNAP - Date.parse(dateStr + 'T00:00:00+03:00')) / 864e5)) : null);

  const assetById: Record<string, any> = {};
  F.assets.forEach((a) => (assetById[a.id] = a));
  const regById = (id: string) => (assetById[id] ? assetById[id].reg : null);
  const recentOpenBd: Record<string, any> = {};
  F.breakdowns.forEach((b) => { if (b.status === 'open' && SNAP - Date.parse(b.reported) < 14 * 864e5) recentOpenBd[b.truck] = b; });

  /* drivers (names from Trakzee GPS driver field only) */
  const drivers: Driver[] = F.drivers.map((d, i) => ({
    id: 'DR-' + String(i + 1).padStart(3, '0'), name: d.name, nat: '—', phone: null, licClass: 'Licence not on file', licNo: null, licExpiry: null, medExpiry: null, score: null, ontime: null, kpl: null, harsh: null,
    plate: null, status: SNAP - Date.parse(d.last) < 2 * 864e5 ? 'Active (GPS)' : 'Not seen 48 h', trips30: null, rest: null, joined: d.first, advance: 0, branch: 'Dar es Salaam (HQ)',
    lastSeen: d.last, lastTruck: regById(d.truck), trucksDriven: d.trucks, daysDriven: d.days, source: 'Trakzee GPS driver field',
  }));
  const drvByName: Record<string, Driver> = {};
  drivers.forEach((d) => (drvByName[d.name.toUpperCase()] = d));

  /* vehicles: the trucks (trailers, danglers and company vehicles kept as assets) */
  const vehicles: Vehicle[] = [];
  const trips: Trip[] = [];
  F.assets.forEach((a) => {
    if (a.type !== 'truck') return;
    const g = a.gps; const tr = a.tracker; const moving = g && g.speed > 5; const fresh = g && SNAP - Date.parse(g.t) < 6 * 36e5;
    const remark: string = (tr && tr.remarks) || '';
    let status = 'Idle';
    if (a.status === 'out_of_service') status = 'Workshop';
    else if (tr && tr.phase === 'WORKSHOP') status = 'Workshop';
    else if (recentOpenBd[a.id] && !moving) status = 'Breakdown';
    else if (g && g.border) status = 'At border';
    else if (tr && /^ACCIDENT/.test(tr.phase || '')) status = 'Breakdown';
    else if (tr && /waiting e ?seal|loading/i.test(remark) && !moving) status = 'Loading';
    else if (tr && ACTIVE_PHASE.test(tr.phase || '')) status = 'On trip';
    // the driver Trakzee shows, else the one on FCL's trip tracker
    const drv = g && g.driver ? drvByName[g.driver.toUpperCase()] : a.driverName ? drvByName[String(a.driverName).toUpperCase()] || null : null;
    const ins = a.ins; const insDays = ins && ins.end ? Math.floor((Date.parse(ins.end) - SNAP) / 864e5) : null;
    const xy = g ? proj(g.lat, g.lng) : null;
    const v: Vehicle = {
      id: 'V-' + a.id, aid: a.id, plate: a.reg, model: a.model ? [a.make, a.model].filter(Boolean).join(' ') : 'Make / model not on file', make: a.make || '—', year: a.year || a.built || null, trailer: a.trailer || null, status, branch: 'Dar es Salaam (HQ)', owner: a.owner, odometer: null, nextService: null,
      gps: g ? (fresh ? 'Online' : 'Offline') : 'No unit', kpl: null, tank: null, revenueMtd: 0, costMtd: 0, profitMtd: 0, trips30: null,
      docs: !ins ? 'Unknown' : ins.status === 'expired' || (insDays != null && insDays < 0) ? 'Expired' : insDays != null && insDays <= 30 ? 'Expiring' : 'Valid',
      driverId: drv ? drv.id : null, chassis: null, insuranceExp: ins ? ins.end : null, lastPing: g ? g.t : null, supervisor: '',
      lat: g ? g.lat : null, lng: g ? g.lng : null, x: xy ? xy[0] : null, y: xy ? xy[1] : null, speed: g ? g.speed : null, km24: g ? g.km24 : null, km7: g ? g.km7 : null, km30: g ? g.km30 : null,
      inYard: g ? !!g.inYard : false, border: g ? g.border : null, borderSince: g ? g.borderSince : null, lastMove: g ? g.lastMove : null, near: g ? nearest(g.lat, g.lng) : null,
      oos: a.oosReason, fine: a.fine, ins, insDays,
      dangler: a.dangler || null, driverName: a.driverName || null, capacity: a.capacity ?? null, truckType: a.truckType || null, truckStatus: a.truckStatus || a.fleetStatus || null,
    };
    if (drv) drv.plate = a.reg;
    vehicles.push(v);

    /* active trip from the tracking report */
    if (tr && ACTIVE_PHASE.test(tr.phase || '')) {
      const dt = tr.dates;
      // held or in an accident on the road: on the way back once it has reached the mine
      const going = tr.phase === 'OUTBOUND' || (tr.phase !== 'INBOUND' && !dt.atMine && !dt.loadedMine && !dt.offloaded);
      const start = dt.start || dt.exitPort || dt.loaded || dt.atLoading || null;
      const day = start ? dayOf(start) : tr.tripDays != null ? tr.tripDays + Math.floor((SNAP - Date.parse(tr.at)) / 864e5) : null;
      const h = health(day);
      let prog = xy ? along(xy[0], xy[1]) : 0;
      if (!going) prog = 1 - prog;
      prog = Math.max(0.01, Math.min(0.99, prog));
      let ts = 'Moving loaded';
      if (/^HELD - NO DRIVER/.test(tr.phase)) ts = 'Stopped – driver issue';
      else if (/^HELD/.test(tr.phase)) ts = 'Held – incident';
      else if (/^ACCIDENT/.test(tr.phase)) ts = 'Stopped – accident';
      else if (/queue/i.test(remark)) ts = 'In queue at border';
      else if (/licen|new driver|driver/i.test(remark)) ts = 'Stopped – driver issue';
      else if (/e ?seal|gate ?pass|docs|clearance/i.test(remark)) ts = /loaded/i.test(remark) ? 'Loaded – waiting for documents' : 'Waiting for clearance';
      else if (/offloading point/i.test(remark) && !/en route/i.test(remark)) ts = 'Waiting to offload';
      else if (/loading/i.test(remark) && !moving) ts = 'Loading';
      else if (g && g.border) ts = 'Waiting for clearance';
      else if (!moving && g && SNAP - Date.parse(g.lastMove || g.t) > 12 * 36e5) ts = 'Stopped – parked';
      const id = compact(a.reg) + '-' + String(tr.tripNo || 0).padStart(3, '0');
      trips.push({
        id, plate: a.reg, trailer: a.trailer || tr.trailer || null, driverId: drv ? drv.id : '', driver: drv ? drv.name : (g && g.driver) || (tr.driver ? titleCase(tr.driver) : ''), customer: going ? tr.client : tr.retClient || tr.client, routeId: null, direction: going ? 'Going' : 'Return',
        route: going ? (tr.from || 'Dar es Salaam') + ' → ' + (tr.to || 'Kolwezi') : (tr.alloc || tr.to || 'Kolwezi') + ' → Dar es Salaam', path: 'corridor', cargo: going ? tr.cargo || '—' : tr.retCargo || 'Copper', weight: going ? tr.tonsOut : tr.tonsIn,
        created: start ? new Date(start + 'T06:00:00+03:00').toISOString() : tr.at, deadline: start ? new Date(Date.parse(start + 'T18:00:00+03:00') + 60 * 864e5).toISOString() : null,
        day, health: h, late: day != null && day > 44 ? (day - 44) * 24 : 0, progress: +prog.toFixed(2),
        stage: status === 'Loading' ? 1 : status === 'At border' ? 3 : 2, status: status === 'At border' ? 'At border' : status === 'Loading' ? 'Loading' : 'In transit', tstatus: ts, why: remark || 'On plan', statusAt: g ? g.t : tr.at,
        revenue: null, km: null, advance: 0, lpoCount: 0, lpoLitres: 0, x: xy ? xy[0] : 500, y: xy ? xy[1] : 300, near: v.near ? v.near.name : tr.loc, trackerLoc: tr.loc, seal: '—', pod: !!dt.pod, tripNo: tr.tripNo, dates: dt,
        cps: (tr.cps || []).filter((c: any) => c.leg === (going ? 'Going' : 'Return')), allCps: tr.cps || [], trackerAt: tr.at, trackerHealth: tr.health, daysAtLoc: tr.daysAtLoc, alloc: tr.alloc,
        tripRef: tr.ref || null, delay: tr.delay || null, phase: tr.phase,
        // every tracker trip's source starts "Tracking report": live GPS (server/trakzee/poll) carries those on
        source: 'Tracking report ' + new Date(tr.at).toISOString().slice(0, 10) + (tr.source === 'excel' ? ' (Excel)' : ''),
      });
    }
  });

  /* completed trips: Finance trip register (has client, revenue and profit) */
  // Finance and the trip tracker number trips differently (Finance's T702EPB-005 ran Sep–Nov, the
  // tracker's T702EPB-05 started in December), so a Finance row is the trip on the road only when it is
  // the same truck and started within 20 days of it; the same number on another trip gets a FIN- id.
  const activeIds = new Set(trips.map((t) => t.id));
  F.fin.forEach((f, i) => {
    const reg = f.truck ? regById(f.truck) : f.reg;
    if (!reg) return;
    const id0 = f.id && /^T\d{3}[A-Z]{3}-\d+/.test(f.id) ? f.id : 'FIN-' + f.row;
    const onRoad = trips.find((x) => x.plate === reg && x.status !== 'Delivered' && sameTrip(tripStart(x), f.start || f.loadDate));
    if (onRoad) { onRoad.revenue = f.rev; onRoad.profit = f.profit; onRoad.finId = id0; return; }
    // no dates: an empty row Finance keeps ready for a coming trip, unless it earned money or is marked done
    const undated = !f.start && !f.end;
    if (undated && !(f.rev > 0) && !/complet/i.test(f.status || '')) return;
    const id = activeIds.has(id0) ? 'FIN-' + id0 : id0;
    const client = f.outClient || f.retClient || '—';
    trips.push({
      id: trips.some((x) => x.id === id) ? id + '/' + i : id, plate: reg, trailer: null, driverId: '', driver: '', customer: client, routeId: null, direction: 'Round trip', route: 'Dar es Salaam → ' + (f.outDest || 'DRC / Zambia') + ' → Dar es Salaam', path: 'corridor',
      cargo: [f.outCargo, f.retCargo].filter(Boolean).join(' / ') || '—', weight: f.outTons || f.retTons || null, created: f.start ? new Date(f.start + 'T06:00:00+03:00').toISOString() : null, deadline: f.end ? new Date(f.end + 'T18:00:00+03:00').toISOString() : null,
      delivered: f.end ? new Date(f.end + 'T18:00:00+03:00').toISOString() : null, day: f.days, health: null, late: 0, progress: 1, stage: 5, status: 'Delivered', tstatus: null, why: undated ? "Closed in Finance register · dates missing in Finance's register" : 'Closed in Finance register', revenue: f.rev, profit: f.profit, ppd: f.ppd, fin: f,
      km: null, advance: 0, lpoCount: 0, lpoLitres: 0, x: 0, y: 0, near: '—', seal: '—', pod: true, source: 'Finance Fleet_Operations row ' + f.row,
    });
  });

  /* customers (names merged from Finance and the tracking report) */
  type Acc = { name: string; trips: number; revenue: number; rev26: number; last: string | null; legs: Record<string, number> };
  const cust: Record<string, Acc> = {};
  const addC = (name: string, rev: number | null, d: string | null, leg: string) => {
    if (!name || name === '—') return;
    const c = (cust[name] = cust[name] || { name, trips: 0, revenue: 0, rev26: 0, last: null, legs: {} });
    c.trips++; c.revenue += rev || 0;
    if (d && d >= '2026-01-01') c.rev26 += rev || 0;
    if (d && (!c.last || d > c.last)) c.last = d;
    c.legs[leg] = (c.legs[leg] || 0) + 1;
  };
  F.fin.forEach((f) => { addC(f.outClient, f.outRev, f.end || f.start, 'Outbound'); addC(f.retClient, f.retRev, f.end || f.start, 'Return'); });
  trips.filter((t) => t.status !== 'Delivered').forEach((t) => addC(t.customer, 0, null, 'Active'));
  const customers = Object.values(cust).sort((a, b) => b.revenue - a.revenue).map((c, i) => ({
    id: 'C-' + (101 + i), name: c.name, industry: '—', trips: c.trips, revenue: Math.round(c.revenue), rev26: Math.round(c.rev26), ontime: null, outstanding: null, limit: null, dso: null,
    contact: null, email: null, phone: null, city: '—', since: null, last: c.last, legs: c.legs, status: 'Active', portal: false,
  }));

  /* breakdowns: WhatsApp/GPS-derived episodes (last 90 days + all open) */
  const since90 = SNAP - 90 * 864e5;
  const VIA: Record<string, string> = { gps: 'GPS showed the truck moving again', report: 'Tracking report', consolidated: 'Merged with another episode', reclassified: 'Reclassified (not a breakdown)', whatsapp: 'WhatsApp message' };
  const breakdowns = F.breakdowns
    .filter((b) => b.status === 'open' || Date.parse(b.reported) >= since90)
    .map((b) => {
      const open = b.status === 'open'; const end = open ? SNAP : Date.parse(b.resolved);
      return {
        id: 'BD-' + b.id, plate: regById(b.truck) || '—', trip: '', reason: b.issue, location: b.loc || '—', reported: b.reported, etd: b.promised ? new Date(Date.parse(b.reported) + b.promised * 36e5).toISOString() : null,
        mechanic: b.owner || '—', load: '—', status: open ? 'Reported' : 'Back on road', resolved: b.resolved, downH: Math.max(0, Math.round((end - Date.parse(b.reported)) / 36e5)), supervisor: '', jobCard: '',
        updates: b.updates, via: VIA[b.via] || '', source: 'WhatsApp + GPS (machine-extracted lead)',
      };
    })
    .sort((a, b) => (a.reported < b.reported ? 1 : -1));

  /* job cards: manual breakdown tracker + trucks the tracking report shows in workshop */
  const jobCards: Db['jobCards'] = [];
  F.bdManual.forEach((b, i) => {
    const st = /resolved|fixed|written off|closed/i.test(b.status || '') ? 'Closed' : /parts/i.test(b.status || '') ? 'Waiting parts' : /^reported$/i.test(b.status || '') ? 'Reported' : 'In repair';
    const opened = b.date ? new Date(b.date + 'T08:00:00+03:00').toISOString() : null;
    // FCL's own Breakdown Ref (BD-0001…) when the Excel tracker gives it, as the team knows the job by it
    jobCards.push({ id: b.ref || 'BT-' + String(i + 1).padStart(3, '0'), plate: regById(b.truck) || b.reg, issue: titleCase(b.desc || b.cat || '').replace(/\s+/g, ' ').trim(), who: '—', cost: null, ageH: opened ? Math.round((SNAP - Date.parse(opened)) / 36e5) : 0, stage: st, prio: /accident/i.test(b.cat || '') || /too long/i.test(b.flag || '') ? 'High' : 'Medium', type: b.cat || '—', opened, loc: b.loc, cause: b.cause, action: b.action, upd: b.upd, fixed: b.fixed, daysDown: b.daysDown,
      ...(b.ref ? { ref: b.ref, where: b.where, paidBy: b.paidBy, expected: b.expected, flag: b.flag, status: b.status, tripRef: b.tripRef, check: b.check, checkNote: b.checkNote } : {}),
      source: b.ref ? 'Breakdown tracker (Excel)' : 'Breakdown tracker (manual)' });
  });
  vehicles.filter((v) => v.status === 'Workshop').forEach((v) => {
    const a = assetById[v.aid!]; const tr = a.tracker; const since = tr && tr.dates.wsIn ? tr.dates.wsIn : null;
    const opened = since ? new Date(since + 'T08:00:00+03:00').toISOString() : tr ? tr.at : F.meta.snapshot;
    jobCards.unshift({ id: 'WS-' + compact(v.plate), plate: v.plate, issue: a.oosReason || (tr && tr.remarks) || 'In workshop', who: '—', cost: null, ageH: Math.round((SNAP - Date.parse(opened)) / 36e5), stage: 'In repair', prio: (tr && tr.daysAtLoc > 30) || a.oosReason ? 'High' : 'Medium', type: a.oosReason ? 'Out of service' : 'Workshop', opened, loc: (tr && tr.loc) || 'FIDCO yard', source: a.oosReason ? 'Fleet register (out of service)' : 'Tracking report' });
  });

  /* documents: TIRA insurance cover for every asset */
  const documents = F.assets.filter((a) => a.ins && a.ins.end).map((a) => ({
    id: 'INS-' + a.id, kind: a.type === 'truck' ? 'truck' : a.type, name: 'Motor insurance · ' + a.ins.insurer, owner: a.reg, expiry: new Date(a.ins.end + 'T23:59:00+03:00').toISOString(), resp: 'Fleet admin',
    renewal: a.ins.status === 'expired' ? 'Lapsed' : 'Not due', note: a.ins.note, premium: a.ins.premium, cur: a.ins.cur, checked: a.ins.checked, assetType: a.type, oos: a.status === 'out_of_service',
  }));

  /* fines (manual tracker) as incidents */
  const incidents: Db['incidents'] = F.fines.filter((f) => f.date).sort((a, b) => (a.date < b.date ? 1 : -1)).map((f, i) => ({
    id: f.ref || 'FN-' + String(F.fines.length - i).padStart(3, '0'), title: f.type + (f.loc ? ' · ' + f.loc : ''), detail: (regById(f.truck) || f.reg || '—') + (f.dir ? ' · ' + f.dir : '') + (f.notes ? ' · ' + f.notes : ''),
    amount: f.usd, native: f.native, cur: f.cur, tzs: f.tzs, status: f.resolved ? 'Settled' : 'Open', type: f.type, date: new Date(f.date + 'T08:00:00+03:00').toISOString(), plate: regById(f.truck) || f.reg, downDays: f.downDays,
    ...(f.ref ? { tripRef: f.tripNo || null, country: f.country || null, rearr: f.rearr, fine: f.amount, check: f.check || null, checkNote: f.checkNote || null, source: 'Fines tracker (Excel)' } : {}),
  }));
  /* insurance claims (Excel claims tracker): kept with the incidents, type 'Insurance claim' */
  (F.claims || []).forEach((c: any) => {
    incidents.push({
      id: c.ref, title: 'Insurance claim · ' + (c.type || 'type not set') + (c.loc ? ' · ' + c.loc : ''), detail: (regById(c.truck) || c.reg || '—') + (c.desc ? ' · ' + c.desc : ''),
      amount: null, status: c.status || 'Not set', type: 'Insurance claim', date: c.date ? new Date(c.date + 'T08:00:00+03:00').toISOString() : '', plate: regById(c.truck) || c.reg || '', claim: c, source: 'Insurance claims tracker (Excel)',
    });
  });

  /* notifications from fcl-ops alerts + computed exceptions */
  const notifications: { mod: string; title: string; text: string; time: string; route: string; resolved?: boolean }[] = [];
  const overdue = trips.filter((t) => t.health === 'Overdue' || t.health === 'Urgent');
  if (overdue.length) notifications.push({ mod: 'trips', title: overdue.length + ' trips past day 60', text: overdue.slice(0, 4).map((t) => t.plate + ' day ' + t.day).join(' · ') + (overdue.length > 4 ? ' …' : ''), time: F.meta.snapshot, route: 'trips' });
  const lapsed = documents.filter((d) => Date.parse(d.expiry) < SNAP && !d.oos);
  if (lapsed.length) notifications.push({ mod: 'compliance', title: 'Insurance lapsed', text: lapsed.map((d) => d.owner).join(', ') + ' — TIRA shows no current cover.', time: F.meta.snapshot, route: 'compliance' });
  const fined = F.assets.filter((a) => a.fine && a.fine.has);
  if (fined.length) notifications.push({ mod: 'compliance', title: 'Unpaid police fines', text: fined.map((a) => a.reg + ' TZS ' + (a.fine.amount || 0).toLocaleString()).join(' · '), time: fined[0].fine.checked, route: 'compliance' });
  if (!F.meta.excel?.trips) notifications.push({ mod: 'ai', title: 'Tracking report import stopped', text: 'No new tracking report since 24 Nov 2026 — the SharePoint folder was reorganised. GPS is live to 3 Dec.', time: F.meta.trackerLast, route: 'integrations' });
  const AT: Record<string, [string, string, string]> = { gps_silence: ['gps', 'GPS silent', 'tracking'], loaded_no_active_trip: ['trips', 'Loaded, no active trip', 'trips'], border_crossing_conflict: ['trips', 'Border crossing conflict', 'trips'], location_conflict: ['gps', 'Location conflict', 'tracking'] };
  F.alerts.slice().sort((a, b) => (a.created < b.created ? 1 : -1)).forEach((a) => {
    const m = AT[a.type] || ['ai', a.type, 'dashboard'];
    notifications.push({ mod: m[0], title: m[1] + (a.resolved ? ' · resolved' : ''), text: String(a.msg || '').replace(/\bT(\d{3})([A-Z]{3})\b/g, 'T $1 $2'), time: a.created, route: m[2], resolved: !!a.resolved });
  });
  const notifs: Notification[] = notifications.map((n, i) => ({ ...n, id: 'N' + i, read: !!n.resolved || i > 12 }));

  /* inbox: WhatsApp ops groups (most recent 400) */
  const PL = /\bT\s?(\d{3})\s?([A-Z]{3})\b/i;
  const inbox = F.whatsapp.recent.filter((m) => m.x && m.x.trim()).map((m, i) => {
    const pm = m.x.match(PL);
    return { id: 'M' + i, ch: 'WhatsApp', from: m.g + (m.s ? ' · ' + m.s : ''), text: m.x, link: pm ? 'T ' + pm[1] + ' ' + pm[2].toUpperCase() : '', time: m.t, read: i > 5 };
  });

  const gateLog = F.gateLog.map((g, i) => {
    const reg = regById(g.truck); const v = vehicles.find((x) => x.plate === reg);
    return { id: 'G' + i, plate: reg, trailer: '', driver: v && v.driverId ? (drivers.find((d) => d.id === v.driverId) || { name: '—' }).name : '—', type: g.type, yard: 'HQ yard', time: g.t, reason: g.type === 'Entry' ? 'GPS: entered HQ geofence' : 'GPS: left HQ geofence', guard: 'GPS geofence', mins: g.mins };
  });

  const lastOf = (xs: (string | null | undefined)[]) => xs.filter(Boolean).sort().pop() || null;
  const INT: [string, string, string, string, string, string, string, string | null, string][] = [
    ['Trakzee GPS', 'Telematics', 'Live positions, speed, ignition and driver name for every tracked truck, polled every 2 minutes by fcl-ops. This app holds the copy from the 3 Dec export; a live link is set up at go-live.', 'Copy from 3 Dec export', '#067647', 'GPS', 'Snapshot', F.meta.gpsTo, vehicles.filter((v) => v.gps === 'Online').length + ' of ' + vehicles.length + ' trucks reporting'],
    ['SharePoint tracking report', 'Operations', "Ops team's daily Excel tracker: trip stages, checkpoints, remarks. fcl-ops stopped importing it on 24 Nov (folder reorganised).", 'Copy from 3 Dec export', '#0F6CBD', 'SP', 'Snapshot', F.meta.trackerLast, 'Last import 24 Nov · folder reorganised'],
    ['Finance trip register', 'Finance', "Finance's Fleet_Operations workbook (Trip_Entry): revenue, costs and profit per trip. Last imported by fcl-ops on 22 Nov.", 'Copy from 3 Dec export', '#1D4ED8', 'FIN', 'Snapshot', F.meta.financeLastImport, F.fin.length + ' trips · currency to confirm'],
    ['WhatsApp ops groups', 'Messaging', '4 operations groups captured; events extracted automatically (breakdowns, loading, border, delivery). Read-only copy: this app cannot send WhatsApp messages until a WhatsApp Business API number is connected.', 'Copy from 3 Dec export', '#16A34A', 'WA', 'Snapshot', F.whatsapp.recent[0] ? F.whatsapp.recent[0].t : null, F.whatsapp.total.toLocaleString() + ' messages · gap 16 Nov – 1 Dec'],
    ['TIRA insurance register', 'Compliance', 'Insurance cover, insurer and expiry for every asset.', 'Copy from 3 Dec export', '#B42318', 'TIRA', 'Snapshot', lastOf(documents.map((d) => d.checked)), documents.length + ' assets checked'],
    ['Tanzania Police fines', 'Compliance', 'Traffic-fine portal lookup per truck.', 'Copy from 3 Dec export', '#344054', 'TPF', 'Snapshot', lastOf(F.assets.map((a) => a.fine && a.fine.checked)), fined.length + ' trucks with unpaid fines'],
    ['TERMIS parking', 'Compliance', 'Parking debt check per asset.', 'Copy from 3 Dec export', '#475467', 'PK', 'Snapshot', lastOf(F.assets.map((a) => a.parking && a.parking.checked)), 'No bills found'],
    ['Microsoft Entra ID', 'Security', 'Single sign-on for FCL staff.', '—', '#2563EB', 'ID', 'Not connected', null, 'Not set up'],
    ['Fuel & LPO', 'Fuel', 'Fuel issues, LPOs and station receipts — no source exists yet.', '—', '#C2410C', 'FS', 'Not connected', null, 'Awaiting master data'],
    ['Accounting (Tally / other)', 'Accounting', 'Invoices, payments and costs per truck.', '—', '#1D4ED8', 'ACC', 'Not connected', null, '—'],
  ];
  /* FCL's Excel workbooks, once synced (lib/excel): the tracker and Finance rows say so, and one card lists them all */
  const XL = F.meta.excel as Record<string, { file: string; asOf: string; synced: string; counts: Record<string, number> }> | undefined;
  if (XL) {
    const d10 = (s: string) => new Date(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Dar_es_Salaam' });
    const tr = XL.trips, fi = XL.finance;
    if (tr) INT[1] = ['SharePoint tracking report', 'Operations', "Ops team's FCL Trip Tracker (Excel): one row per truck with its trip, stage dates, checkpoints, remarks and delay reason. Read from the Excel file at each sync.", 'Excel sync', '#0F6CBD', 'SP', 'Connected', tr.asOf, 'Trip tracker of ' + d10(tr.asOf) + ' · ' + (tr.counts.trucks || 0) + ' trucks'];
    if (fi) INT[2] = ['Finance trip register', 'Finance', "Finance's Fleet_Operations workbook (Trip_Entry): revenue, costs and profit per round trip, and the truck master. Read from the Excel file at each sync.", 'Excel sync', '#1D4ED8', 'FIN', 'Connected', fi.asOf, F.fin.length + ' trips · to ' + d10(fi.asOf) + ' · currency to confirm'];
    const kinds = Object.entries(XL).sort((a, b) => (a[1].synced < b[1].synced ? 1 : a[1].synced > b[1].synced ? -1 : a[0].localeCompare(b[0])));
    INT.push(['Excel trackers (SharePoint)', 'Operations', 'FCL\'s own Excel files read into the app: ' + kinds.map(([, v]) => v.file).sort().join(', ') + '. Upload the latest copies on this page to sync them again.', 'Excel sync', '#107C41', 'XL', 'Connected', kinds[0][1].synced, kinds.length + ' workbooks · last sync ' + d10(kinds[0][1].synced)]);
  }
  const integrations: Integration[] = INT.map((x, i) => ({ id: 'I' + i, name: x[0], cat: x[1], desc: x[2], freq: x[3], color: x[4], logo: x[5], status: x[6], last: x[7], stat: x[8] }));

  const nowIso = new Date().toISOString();
  return {
    mode: 'live', source: 'fcl', snap: F.meta.snapshot, build: F.meta.built || '', vehicles, drivers, trips, customers, orders: [], invoices: [], payables: [], settlements: [], lpos: [], fuelChecks: [], stations: [],
    fuelRules: FUEL_RULES.map((name) => ({ name, hits: 0, on: false })),
    jobCards, parts: [], tyres: [], services: [], purchaseOrders: [], documents, borders: [], incidents,
    users: [{ id: 'U-1', name: 'FCL Administrator', email: 'admin@fcl-fleet.local', role: 'Administrator', branch: 'Dar es Salaam (HQ)', status: 'Active', last: nowIso, twofa: false, online: true, todayMins: 0, logins: 1, weekH: 0 }],
    audit: [
      { id: 'A0', time: nowIso, user: 'System', action: 'Workspace loaded from fcl-ops export', record: 'Snapshot ' + F.meta.snapshot.slice(0, 10), device: 'Automatic' },
      { id: 'A1', time: F.meta.snapshot, user: 'System', action: 'Imported ' + F.assets.length + ' assets, ' + trips.length + ' trips, ' + F.breakdowns.length + ' breakdowns, ' + F.meta.gpsRows.toLocaleString() + ' GPS positions', record: 'fcl-ops', device: 'Importer' },
    ],
    inbox, notifications: notifs, metrics: null, supervisors: [], breakdowns, vouchers: [], chatUsers: [], gateLog, dailyAlerts: null,
    automations: AUTOMATIONS.map((a, i) => ({ id: 'AU' + i, name: a[0], desc: a[1], channel: a[2], on: false, sent: 0 })),
    integrations, approvals: APPROVALS.map((a) => ({ ...a })),
    company: { name: 'Fidahussein & Company Ltd', fy: 'Jan – Dec', tally: 'Not linked', currency: 'USD (unconfirmed)', tz: 'Africa/Dar_es_Salaam', twofa: true, backups: 'Every 6 h · kept 90 days', retention: '7 years (tax)' },
    me: { name: 'FCL Administrator', role: 'Administrator', email: 'admin@fcl-fleet.local' },
  };
}
