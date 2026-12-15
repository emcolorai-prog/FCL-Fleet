/* What the WhatsApp assistant can answer, from the same workspace the app shows.
   Each handler gets the parsed params from n8n and returns the reply n8n sends back on WhatsApp.
   Replies use WhatsApp formatting (*bold*, • bullets) and never invent figures: when the data does
   not hold something, the reply says so. */
import { FCL_RULE } from '../../src/data/buildFcl';
import { TABLES, toRow } from '../../src/data/schema';
import type { CollectionKey, Db, Trip, Vehicle } from '../../src/data/types';
import { ago, date, money, num, pct, setRefTime, sum, uid } from '../../src/lib/format';
import type { Role } from './auth';
import { asOf, invalidate, type Workspace } from './data';
import { WANTS_MAP, aiConfigured, askError, askFleet, questionOf, truckMap, type AskExtra } from './ask';
import type { TruckMap } from './mapImage';
import { REPORT_INTENTS } from './reports';

export interface Params {
  vehicle_plate?: string; driver_name?: string; trip_id?: string; direction?: string; litres?: number; station?: string; load?: string;
  place_of_visit?: string; location?: string; kilometres?: number; work_requested?: string[] | string; notes?: string;
  date?: string; date_from?: string; date_to?: string; incoming_message?: string; [k: string]: unknown;
}
export interface Reply {
  status: 'ok' | 'not_found' | 'unauthorized' | 'error'; type: 'text' | 'file'; message: string;
  file?: { url: string; filename: string; /** what the file is built from (the WhatsApp group agent sends it itself) */ req?: object };
  /** The answer is about one truck: its map snapshot goes with it (fleet-chat/mapImage). */
  map?: TruckMap;
}
export interface Ctx { w: Workspace; role: Role; phone: string; origin: string }

const ACTIVE = ['Loading', 'In transit', 'At border'];
const MAX = 20;
const text = (message: string): Reply => ({ status: 'ok', type: 'text', message });
const notFound = (message: string): Reply => ({ status: 'not_found', type: 'text', message });
const compact = (s: string) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const more = (n: number) => (n > MAX ? `\n…and ${n - MAX} more (see the FCL Fleet app)` : '');
const maskPhone = (p: string) => { const d = p.replace(/\D/g, ''); return d.length > 6 ? d.slice(0, 3) + '…' + d.slice(-3) : d; };

/** The time the answers count from: now with live GPS, else when the FCL export was taken. */
const refTime = (w: Workspace) => (!w.live && w.F ? Date.parse(w.F.meta.snapshot) : Date.now());

/* ---------------- lookups ---------------- */

function findVehicle(db: Db, q: string | undefined): { v?: Vehicle; msg?: string } {
  const c = compact(q || '');
  if (!c || c === 'ALL') return { msg: 'Which truck? Send the plate, e.g. "T 100 KLM".' };
  const exact = db.vehicles.find((v) => compact(v.plate) === c);
  if (exact) return { v: exact };
  const hits = db.vehicles.filter((v) => compact(v.plate).includes(c) || c.includes(compact(v.plate)));
  if (hits.length === 1) return { v: hits[0] };
  if (hits.length > 1) return { msg: `"${q}" matches ${hits.length} trucks: ${hits.slice(0, 8).map((v) => v.plate).join(', ')}. Which one?` };
  return { msg: `I could not find a truck with plate "${q}" in the FCL fleet.` };
}

const driverName = (db: Db, v: Vehicle) => db.drivers.find((d) => d.id === v.driverId)?.name || null;
const activeTrip = (db: Db, plate: string) => db.trips.find((t) => t.plate === plate && ACTIVE.includes(t.status));
const tripLine = (t: Trip) =>
  `• *${t.plate}* · ${t.direction} · ${t.tstatus || t.status}${t.near ? ' · ' + t.near : ''}${t.day != null ? ` · day ${t.day}${t.health ? ' (' + t.health + ')' : ''}` : ''}`;
const where = (v: Vehicle) =>
  v.border ? `at ${v.border.replace(/_/g, ' ')} border` : v.inYard ? 'in the HQ yard' : v.near ? `near ${v.near.name}${v.near.km ? ` (${num(v.near.km)} km)` : ''}` : 'position unknown';
const mapLink = (v: Vehicle) => (v.lat != null && v.lng != null ? `\nMap: https://maps.google.com/?q=${v.lat},${v.lng}` : '');

/* ---------------- read intents ---------------- */

function fleetStatus({ w }: Ctx): Reply {
  const { db } = w;
  const by: Record<string, number> = {};
  db.vehicles.forEach((v) => (by[v.status] = (by[v.status] || 0) + 1));
  const act = db.trips.filter((t) => ACTIVE.includes(t.status));
  const openBd = (db.breakdowns || []).filter((b) => b.status !== 'Back on road').length;
  return text(
    `*FCL fleet status* · ${db.vehicles.length} trucks\n` +
      Object.entries(by).sort((a, b) => b[1] - a[1]).map(([s, n]) => `• ${s}: ${n}`).join('\n') +
      `\n\nMoving now (over 5 km/h): ${db.vehicles.filter((v) => (v.speed || 0) > 5).length}` +
      `\nGPS online: ${db.vehicles.filter((v) => v.gps === 'Online').length} / ${db.vehicles.length}` +
      `\nAt a border: ${db.vehicles.filter((v) => v.border).length} · In HQ yard: ${db.vehicles.filter((v) => v.inYard).length}` +
      `\nActive trips: ${act.length} · past day ${FCL_RULE.allowed}: ${act.filter((t) => (t.day || 0) > FCL_RULE.allowed).length}` +
      `\nOpen breakdowns: ${openBd}` + asOf(w),
  );
}

function vehicleLocation({ w }: Ctx, p: Params): Reply {
  const { v, msg } = findVehicle(w.db, p.vehicle_plate);
  if (!v) return notFound(msg!);
  const t = activeTrip(w.db, v.plate);
  return { ...text(
    `*${v.plate}* is ${where(v)}.\n` +
      `Status: ${v.status} · speed ${v.speed != null ? num(v.speed) + ' km/h' : '—'}\n` +
      `Last GPS fix: ${v.lastPing ? ago(v.lastPing) + ' (' + date(v.lastPing, true) + ')' : 'none'} · GPS ${v.gps}` +
      (t ? `\nTrip: ${t.direction} · ${t.route || ''} · ${t.tstatus || t.status}${t.day != null ? ' · day ' + t.day : ''}` : '') +
      mapLink(v) + asOf(w),
  ), map: truckMap(w, v) };
}

function vehicleInfo({ w }: Ctx, p: Params): Reply {
  const { v, msg } = findVehicle(w.db, p.vehicle_plate);
  if (!v) return notFound(msg!);
  const t = activeTrip(w.db, v.plate);
  const bd = (w.db.breakdowns || []).filter((b) => b.plate === v.plate && b.status !== 'Back on road');
  const jobs = w.db.jobCards.filter((j) => j.plate === v.plate && j.stage !== 'Closed');
  return { ...text(
    `*${v.plate}*${v.owner ? ' · ' + v.owner : ''}${v.model && v.model !== '—' ? ' · ' + v.model : ''}\n` +
      `Status: ${v.status} · ${where(v)}\n` +
      `Driver (GPS): ${driverName(w.db, v) || 'not known'} · Supervisor: ${v.supervisor || 'not assigned'}\n` +
      `Insurance: ${v.docs}${v.insuranceExp ? ' · to ' + date(v.insuranceExp) : ''}\n` +
      `Distance: ${num(v.km24)} km (24 h) · ${num(v.km7)} km (7 d) · ${num(v.km30)} km (30 d)\n` +
      (t ? `Current trip: ${t.id} · ${t.direction} · ${t.customer || 'customer not stated'} · day ${t.day ?? '—'}\n` : 'No active trip\n') +
      (bd.length ? `Open breakdowns: ${bd.map((b) => b.id + ' ' + b.reason).join('; ')}\n` : '') +
      (jobs.length ? `Open job cards: ${jobs.map((j) => j.id + ' ' + j.issue).join('; ')}` : '') + asOf(w),
  ), ...(WANTS_MAP.test(p.incoming_message || '') ? { map: truckMap(w, v) } : {}) };
}

function driverInfo({ w }: Ctx, p: Params): Reply {
  const { db } = w;
  if (p.vehicle_plate && compact(p.vehicle_plate) !== 'ALL') {
    const { v, msg } = findVehicle(db, p.vehicle_plate);
    if (!v) return notFound(msg!);
    const name = driverName(db, v);
    return text(name ? `*${v.plate}* is driven by *${name}* (driver name from Trakzee GPS).` + asOf(w) : `Trakzee GPS has no driver name for ${v.plate}.` + asOf(w));
  }
  const q = String(p.driver_name || '').toLowerCase().trim();
  if (!q) return notFound('Which driver or truck? e.g. "Who is driving T 100 KLM?"');
  const hits = db.drivers.filter((d) => d.name.toLowerCase().includes(q));
  if (!hits.length) return notFound(`No driver named "${p.driver_name}" in the GPS driver list.`);
  return text(
    hits.slice(0, MAX).map((d) => `• *${d.name}* · ${d.plate ? 'on ' + d.plate : 'no truck now'}${d.lastSeen ? ' · last seen driving ' + ago(d.lastSeen) : ''}`).join('\n') +
      more(hits.length) + asOf(w),
  );
}

function transitReport({ w }: Ctx, p: Params): Reply {
  const dir = /return/i.test(String(p.direction || '')) ? 'Return' : /go|out/i.test(String(p.direction || '')) ? 'Going' : '';
  const rows = w.db.trips.filter((t) => ACTIVE.includes(t.status) && (!dir || t.direction === dir)).sort((a, b) => (b.day || 0) - (a.day || 0));
  if (!rows.length) return notFound('No active trips' + (dir ? ' on the ' + dir.toLowerCase() + ' leg' : '') + '.');
  return text(`*Transit report*${dir ? ' · ' + dir : ''} · ${rows.length} active trips\n` + rows.slice(0, MAX).map(tripLine).join('\n') + more(rows.length) + asOf(w));
}

function overdueTrips({ w }: Ctx): Reply {
  const rows = w.db.trips.filter((t) => ACTIVE.includes(t.status) && (t.day || 0) > FCL_RULE.allowed).sort((a, b) => (b.day || 0) - (a.day || 0));
  if (!rows.length) return text(`No active trip is past day ${FCL_RULE.allowed}.` + asOf(w));
  return text(`*${rows.length} trips past day ${FCL_RULE.allowed}* (FCL allows ${FCL_RULE.allowed} days for a round trip)\n` + rows.slice(0, MAX).map(tripLine).join('\n') + more(rows.length) + asOf(w));
}

function tripInfo({ w }: Ctx, p: Params): Reply {
  let t = p.trip_id ? w.db.trips.find((x) => compact(x.id) === compact(p.trip_id!)) : undefined;
  if (!t && p.vehicle_plate) {
    const { v, msg } = findVehicle(w.db, p.vehicle_plate);
    if (!v) return notFound(msg!);
    t = activeTrip(w.db, v.plate) || w.db.trips.filter((x) => x.plate === v.plate).sort((a, b) => ((a.created || '') < (b.created || '') ? 1 : -1))[0];
  }
  if (!t) return notFound('Which trip? Send the trip number or the truck plate.');
  const cps = (t.cps || []).filter((c) => c.in);
  return text(
    `*Trip ${t.id}* · ${t.plate}\n${t.direction} · ${t.route || '—'} · ${t.customer || 'customer not stated'}\n` +
      `Cargo: ${t.cargo || '—'} · Status: ${t.tstatus || t.status}${t.near ? ' · ' + t.near : ''}\n` +
      `Started: ${t.created ? date(t.created) : '—'} · day ${t.day ?? '—'}${t.health ? ' (' + t.health + ')' : ''}` +
      (t.why ? `\nRemarks: ${t.why}` : '') +
      (t.eta ? `\nETA${t.etaTo ? ' ' + t.etaTo : ''}: ${date(t.eta)} (said by ${t.etaBy || 'the group'} in ${t.etaGroup || 'WhatsApp'})` : '') +
      (cps.length ? `\nLast checkpoint: ${cps[cps.length - 1].name} on ${date(cps[cps.length - 1].in, true)}` : '') + asOf(w),
  );
}

function borderReport({ w }: Ctx): Reply {
  const at = w.db.vehicles.filter((v) => v.border);
  const stats = Object.entries(w.F?.borderStats || {}).map(([b, s]) => `• ${b}: average ${s.avg != null ? num(s.avg, 1) + ' h' : '—'} over ${s.n ?? 0} crossings (longest ${s.max != null ? num(s.max) + ' h' : '—'})`);
  return text(
    `*Trucks at a border now: ${at.length}*\n` +
      (at.length ? at.map((v) => `• *${v.plate}* · ${v.border!.replace(/_/g, ' ')}${v.borderSince ? ' · since ' + ago(v.borderSince) : ''}`).join('\n') : 'None') +
      (stats.length ? '\n\n*Border time (GPS geofences)*\n' + stats.join('\n') : '') + asOf(w),
  );
}

function yardReport({ w }: Ctx): Reply {
  const inYard = w.db.vehicles.filter((v) => v.inYard);
  const gate = (w.db.gateLog || []).slice().sort((a, b) => (a.time < b.time ? 1 : -1)).slice(0, 8);
  return text(
    `*Trucks in the HQ yard: ${inYard.length}*\n` + (inYard.length ? inYard.map((v) => `• ${v.plate} · ${v.status}`).join('\n') : 'None') +
      (gate.length ? '\n\n*Latest gate movements*\n' + gate.map((g) => `• ${date(g.time, true)} · ${g.plate || '—'} · ${g.type}`).join('\n') : '') + asOf(w),
  );
}

function breakdownReport({ w }: Ctx): Reply {
  const open = (w.db.breakdowns || []).filter((b) => b.status !== 'Back on road').sort((a, b) => (a.reported < b.reported ? 1 : -1));
  const ws = w.db.vehicles.filter((v) => v.status === 'Workshop');
  return text(
    `*Open breakdowns: ${open.length}*\n` +
      (open.length ? open.slice(0, MAX).map((b) => `• *${b.plate}* · ${b.reason}${b.location && b.location !== '—' ? ' · ' + b.location : ''} · reported ${ago(b.reported)} · ${b.status}`).join('\n') + more(open.length) : 'None') +
      `\n\n*In the workshop: ${ws.length}*` + (ws.length ? '\n' + ws.map((v) => '• ' + v.plate).join('\n') : '') + asOf(w),
  );
}

function complianceReport({ w }: Ctx): Reply {
  const from = refTime(w);
  const days = (x: string) => Math.floor((Date.parse(x) - from) / 864e5);
  const docs = w.db.documents.filter((x) => x.expiry);
  const lapsed = docs.filter((x) => days(x.expiry) < 0);
  const soon = docs.filter((x) => days(x.expiry) >= 0 && days(x.expiry) <= 30).sort((a, b) => (a.expiry < b.expiry ? -1 : 1));
  const fined = (w.F?.assets || []).filter((a) => a.fine && a.fine.has);
  return text(
    `*Compliance*\nInsurance lapsed: ${lapsed.length}` + (lapsed.length ? '\n' + lapsed.slice(0, MAX).map((x) => `• ${x.owner} · ended ${date(x.expiry)}`).join('\n') : '') +
      `\nInsurance ending within 30 days: ${soon.length}` + (soon.length ? '\n' + soon.slice(0, MAX).map((x) => `• ${x.owner} · ${date(x.expiry)} (${days(x.expiry)} d)`).join('\n') : '') +
      `\nUnpaid Tanzania Police fines: ${fined.length}` + (fined.length ? '\n' + fined.slice(0, MAX).map((a) => `• ${a.reg} · TZS ${num(a.fine.amount)}`).join('\n') : '') +
      '\n\nOnly insurance expiry is held; road licence and permit dates are not in the data yet.' + asOf(w),
  );
}

function alerts({ w }: Ctx): Reply {
  const list = w.db.notifications.filter((n) => !n.resolved).sort((a, b) => (a.time < b.time ? 1 : -1));
  if (!list.length) return text('No open alerts.' + asOf(w));
  return text(`*Open alerts: ${list.length}*\n` + list.slice(0, 12).map((n) => `• ${n.title} · ${n.text} (${ago(n.time)})`).join('\n') + (list.length > 12 ? `\n…and ${list.length - 12} more` : '') + asOf(w));
}

function financeSummary({ w, role }: Ctx): Reply {
  if (role !== 'manager') return { status: 'unauthorized', type: 'text', message: 'Finance figures are only shared with managers.' };
  const key = (t: Trip) => (t.delivered || t.created || '').slice(0, 7);
  const y = w.db.trips.filter((t) => t.fin && key(t) >= '2026-01');
  const r = sum(y, (t) => t.revenue), p = sum(y, (t) => t.profit);
  return text(
    `*Trip P&L 2026* (Finance register, ${y.length} trips)\nRevenue: ${money(r)}\nCore profit: ${money(p)} (${r ? pct(p / r) : '—'} margin)\n` +
      `Average round trip: ${y.filter((t) => t.day).length ? Math.round(sum(y, (t) => t.day) / y.filter((t) => t.day).length) + ' days' : '—'}\n\n` +
      `Currency not confirmed by FCL Finance (magnitudes indicate USD).` + (w.F?.meta.financeLastImport ? ` Last Finance import: ${date(w.F.meta.financeLastImport)}.` : '') + asOf(w),
  );
}

/* ---------------- write intents (Supabase only) ---------------- */

function canWrite(c: Ctx): Reply | null {
  if (c.role === 'viewer') return { status: 'unauthorized', type: 'text', message: 'Your number can read reports but not create records.' };
  if (c.w.mode !== 'supabase' || !c.w.sb)
    return text('Nothing was saved: FCL Fleet is running on the demo snapshot, which has no database yet. Creating records from WhatsApp starts working once the Supabase database is connected.');
  return null;
}

async function insert(c: Ctx, key: CollectionKey, rec: Record<string, unknown>) {
  const { error } = await c.w.sb!.from(TABLES[key].table).insert(toRow(key, rec));
  if (error) throw new Error(TABLES[key].table + ': ' + error.message);
}

async function trail(c: Ctx, action: string, record: string, notif?: { mod: string; title: string; text: string; route: string }) {
  const time = new Date().toISOString();
  await insert(c, 'audit', { id: uid('A'), time, user: 'WhatsApp · ' + c.role + ' · ' + maskPhone(c.phone), action, record, device: 'WhatsApp' });
  if (notif) await insert(c, 'notifications', { id: uid('N'), ...notif, time, read: false });
}

const nextId = (ids: string[], prefix: string, floor: number) => prefix + (Math.max(floor, ...ids.map((i) => +String(i).slice(prefix.length) || 0)) + 1);
const workList = (p: Params) => (Array.isArray(p.work_requested) ? p.work_requested : String(p.work_requested || '').split(/[;\n]/)).map((s) => s.trim()).filter(Boolean);

async function createJobCard(c: Ctx, p: Params): Promise<Reply> {
  const { v, msg } = findVehicle(c.w.db, p.vehicle_plate);
  if (!v) return notFound(msg!);
  const work = workList(p);
  if (!work.length) return notFound(`What work is needed on ${v.plate}? e.g. "Job card for ${v.plate} — work: check turbo; check diff"`);
  const blocked = canWrite(c);
  if (blocked) return blocked;
  const id = nextId(c.w.db.jobCards.map((j) => j.id), 'JC-', 2301);
  await insert(c, 'jobCards', { id, plate: v.plate, issue: work.join('; '), who: 'Unassigned', cost: null, ageH: 0, stage: 'Reported', prio: 'Normal', type: 'Repair', opened: new Date().toISOString(), source: 'WhatsApp' });
  await trail(c, 'Opened job card from WhatsApp', id, { mod: 'workshop', title: 'Job card opened', text: id + ' · ' + v.plate + ' · ' + work.join('; '), route: 'workshop' });
  invalidate();
  return text(`Job card *${id}* opened for *${v.plate}*:\n${work.map((x) => '• ' + x).join('\n')}\nIt is in Workshop in the FCL Fleet app.`);
}

async function reportBreakdown(c: Ctx, p: Params): Promise<Reply> {
  const { v, msg } = findVehicle(c.w.db, p.vehicle_plate);
  if (!v) return notFound(msg!);
  const blocked = canWrite(c);
  if (blocked) return blocked;
  const reason = String(p.notes || '').trim() || 'Reported on WhatsApp';
  const location = String(p.location || p.place_of_visit || '').trim() || (v.near ? 'near ' + v.near.name : '—');
  const t = activeTrip(c.w.db, v.plate);
  const now = new Date().toISOString();
  const jid = nextId(c.w.db.jobCards.map((j) => j.id), 'JC-', 2301);
  const bid = nextId((c.w.db.breakdowns || []).map((b) => b.id), 'BD-', 640);
  await insert(c, 'jobCards', { id: jid, plate: v.plate, issue: reason + ' · ' + location, who: 'Unassigned', cost: null, ageH: 0, stage: 'Reported', prio: 'High', type: 'Breakdown', opened: now, source: 'WhatsApp' });
  await insert(c, 'breakdowns', { id: bid, plate: v.plate, trip: t?.id || null, reason, location, reported: now, etd: null, mechanic: 'Unassigned', load: t ? (t.direction === 'Return' ? 'Empty' : 'Loaded') : '—', status: 'Reported', resolved: null, downH: 0, supervisor: v.supervisor || '', jobCard: jid, source: 'WhatsApp' });
  const { error } = await c.w.sb!.from(TABLES.vehicles.table).update({ status: 'Breakdown' }).eq('id', v.id);
  if (error) throw new Error('vehicles: ' + error.message);
  await trail(c, 'Breakdown reported from WhatsApp', bid, { mod: 'workshop', title: 'Breakdown reported', text: bid + ' · ' + v.plate + ' at ' + location + ' · ' + reason, route: 'workshop' });
  invalidate();
  return text(`Breakdown *${bid}* recorded for *${v.plate}* at ${location}: ${reason}.\nJob card ${jid} opened and the truck is marked Breakdown in FCL Fleet. No one has been dispatched automatically: call the recovery team.`);
}

/** Same record and rules as the app's Issue LPO form (src/actions/ops.tsx): rate per km by load,
    above 400 L waits for fleet manager approval. */
async function issueFuelLpo(c: Ctx, p: Params): Promise<Reply> {
  const { v, msg } = findVehicle(c.w.db, p.vehicle_plate);
  if (!v) return notFound(msg!);
  const load = /horse/i.test(String(p.load || '')) ? 'Horse only' : /empty/i.test(String(p.load || '')) ? 'Empty' : 'Loaded';
  const rate = load === 'Horse only' ? 0.2 : load === 'Empty' ? 0.3 : 0.5;
  const km = Number(p.kilometres) || 0;
  const litres = Math.round(Number(p.litres) || km * rate);
  if (!litres) return notFound(`How many litres for ${v.plate}? Or give the distance, e.g. "LPO for ${v.plate}, 800 km, loaded".`);
  const blocked = canWrite(c);
  if (blocked) return blocked;
  const stations = (c.w.db.stations || []) as unknown as { name: string; price: number }[];
  const want = String(p.station || '').toLowerCase();
  const st = (want && stations.find((s) => s.name.toLowerCase().includes(want))) || stations[0] || { name: 'Puma Energy, Ubungo', price: 1.36 };
  const t = activeTrip(c.w.db, v.plate);
  const id = nextId(c.w.db.lpos.map((l) => l.id), '#', 2236);
  const status = litres > 400 ? 'Pending approval' : 'Sent';
  const valid = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10);
  await insert(c, 'lpos', { id, plate: v.plate, trip: t?.id || '—', station: st.name, approved: litres, pumped: null, price: st.price, load, km: km || null, odo: null, valid, status, issued: new Date().toISOString(), by: 'WhatsApp · ' + maskPhone(c.phone), driver: t ? t.driver : '' });
  await trail(c, 'Issued LPO ' + id + ' · ' + litres + ' L from WhatsApp', v.plate, status === 'Pending approval' ? { mod: 'fuel', title: 'LPO awaiting approval', text: id + ' · ' + v.plate + ' · ' + litres + ' L', route: 'fuel' } : undefined);
  invalidate();
  return text(
    `LPO *${id}* recorded for *${v.plate}*: ${litres} L at ${st.name}${km ? ` (${num(km)} km × ${rate} L/km, ${load.toLowerCase()})` : ''}, valid to ${date(valid)}.\n` +
      (status === 'Pending approval' ? 'Above 400 L, so it waits for fleet manager approval in FCL Fleet.' : 'Status: Sent in FCL Fleet.') +
      '\nFCL Fleet does not send the LPO to the station by itself yet: share it with the station and the driver as usual.',
  );
}

/* ---------------- any other question ---------------- */

const HELP = `You can ask me anything about the fleet, e.g. "Which trucks are at Tunduma?", "Where is T 100 KLM and who is driving?", "Which trips are past day ${FCL_RULE.allowed}?", "Overspeed report yesterday".`;

/** Any question, answered by Gemini from all the live data (fleet-chat/ask). Without the AI, or when
    it fails, the fleet status is sent instead, so every message still gets the latest figures. */
async function askAnything(c: Ctx, p: Params): Promise<Reply> {
  const q = questionOf(p);
  let why = '';
  if (q) {
    try {
      const group = p.group_context as AskExtra['group'];
      const r = await askFleet(c, q, { previous: previousOf(p), group });
      if (r) return r;
    } catch (e) {
      console.error('fleet-chat ask', e);
      why = askError(e);
    }
  }
  const s = fleetStatus(c);
  return text((why ? `I could not work out a full answer just now (${why}). ` : '') + 'Here is the fleet now:\n\n' + s.message.replace(/\n\n_[^\n]*_$/, '') + '\n\n' + HELP + asOf(c.w));
}

/* ---------------- dispatch ---------------- */

type Handler = (c: Ctx, p: Params) => Reply | Promise<Reply>;
export const INTENTS: Record<string, Handler> = {
  fleet_status: fleetStatus,
  current_vehicle_location: vehicleLocation,
  vehicle_information: vehicleInfo,
  driver_information: driverInfo,
  transit_report: transitReport,
  overdue_trips: overdueTrips,
  trip_information: tripInfo,
  border_report: borderReport,
  yard_report: yardReport,
  breakdown_report: breakdownReport,
  compliance_report: complianceReport,
  alerts,
  finance_summary: financeSummary,
  create_job_card: createJobCard,
  report_breakdown: reportBreakdown,
  issue_fuel_lpo: issueFuelLpo,
  ask_fleet: askAnything,
  ...REPORT_INTENTS,
};

/* The AI in n8n sometimes invents an intent name ("get_fleet_summary", "vehicle_location"…).
   Such a name is matched to a real one by keywords in the name (and in the message itself when
   GEMINI_API_KEY is not set; with it, what matches nothing goes to ask_fleet).
   Only questions are guessed this way: creating a job card, LPO or breakdown needs the exact name. */
const GUESS: [RegExp, string][] = [
  [/overspeed|speeding|over speed/, 'overspeed_report'],
  [/night/, 'night_driving_report'],
  [/geo ?fence/, 'geofence_report'],
  [/driver (performance|score|ranking|rating)/, 'driver_performance_report'],
  [/transit position/, 'transit_position_report'],
  [/movement|mileage|km driven|distance/, 'daily_movement_report'],
  [/overdue|delayed|late trip/, 'overdue_trips'],
  [/border/, 'border_report'],
  [/yard|parked|depot/, 'yard_report'],
  [/break ?down|broken/, 'breakdown_report'],
  [/compliance|insurance|fines?\b|expir|licen[cs]e/, 'compliance_report'],
  [/alert|warning/, 'alerts'],
  [/finance|revenue|profit|income/, 'finance_summary'],
  [/transit|on the road/, 'transit_report'],
  [/where|location|locate|position/, 'current_vehicle_location'],
  [/who is driving|driver/, 'driver_information'],
  [/trip/, 'trip_information'],
  [/vehicle|truck (info|detail)|details/, 'vehicle_information'],
  [/fleet|summary|status|overview|how many|moving|trucks/, 'fleet_status'],
];

export function resolveIntent(intent: string, message = ''): string | null {
  const name = String(intent || '').trim().toLowerCase();
  if (INTENTS[name]) return name;
  if (/job.?card|lpo|fuel order|create|issue|report_breakdown/.test(name)) return null;
  const words = name.replace(/[_-]+/g, ' ');
  // with the AI on, a question that fits no intent ("unknown") is answered from all the data
  // (ask_fleet) instead of being guessed into a fixed report from the words in the message
  for (const text of aiConfigured() ? [words] : [words, String(message).toLowerCase()]) {
    for (const [re, to] of GUESS) if (re.test(text)) return to;
  }
  return null;
}

export async function answer(c: Ctx, intent: string, p: Params): Promise<Reply> {
  const name = resolveIntent(intent, p?.incoming_message);
  const h = name ? INTENTS[name] : undefined;
  if (name && name !== intent) console.log('fleet-chat: intent', JSON.stringify(intent), '->', name);
  setRefTime(c.w.live || !c.w.F ? null : Date.parse(c.w.F.meta.snapshot));
  // an intent the AI made up, "unknown" or a greeting: answered from all the data all the same
  if (!h) return askAnything(c, p || {});
  // with Gemini on, a question (where is…, driver of…, fleet status, alerts…) is answered from all
  // the data like in the WhatsApp groups; the fixed template is only the fallback. Excel reports
  // and the forms that create records (job card, LPO, breakdown) keep their own handlers.
  if (name && LOOKUPS.has(name) && aiConfigured() && questionOf(p || {})) {
    try {
      const r = await askFleet(c, questionOf(p), { previous: previousOf(p) });
      if (r) return r;
    } catch (e) {
      console.error('fleet-chat ask (' + name + ')', e);
    }
  }
  return h(c, p || {});
}

const LOOKUPS = new Set([
  'fleet_status', 'current_vehicle_location', 'vehicle_information', 'driver_information',
  'transit_report', 'overdue_trips', 'trip_information', 'border_report', 'yard_report',
  'breakdown_report', 'compliance_report', 'alerts', 'finance_summary',
]);

const previousOf = (p: Params) =>
  p.previous_message && p.previous_reply ? { question: String(p.previous_message), answer: String(p.previous_reply) } : undefined;
