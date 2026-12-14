/* The WhatsApp group agent's decisions, shared by the server (Supabase mode, server/whatsapp/agent.ts)
   and the browser (demo mode, src/lib/groupsDemo.ts). For each message from a marked group:
     breakdown    → a breakdown + a job card, and the truck is marked Breakdown
     back on road → the truck's open breakdown is closed (downtime from the message times)
     repair work  → a job card
     accident     → an incident (Collision)
     fuel, money, fines, documents, border → kept with what was read (litres, amounts), no record
   A record is only made when the message names exactly one fleet truck. Several trucks, an unknown
   truck or none, or a question, gives "review" for a person to record or dismiss. A repeat about a
   truck is added to its open record. Every record keeps the group, sender and message it came from.

   decide() / apply() change the workspace `db` they are given (in the browser, an immer draft) and
   list the writes in `ops`, which the server then makes in Supabase. */
import type { CollectionKey, Db, Vehicle } from '../data/types';
import { uid } from './format';
import { blankFuel, fuelRecs, lineAmount, nextFuelId, parseFuelMessage, type Currency } from './fuel';
import { RECORDING, classify, type Kind, type RecRef, type Status } from './groupAgentRules';
import { fmtVal, normPlate, readValues } from './waAgents';
import { KIND_META, buildNotes } from './truckNotes';

/** What a message says about trucks with no record to make ("T218ERQ is about to enter Sakania
    parking", "T209ERQ driver is taking it"): the trucks and one line per truck. These notes go on the
    truck's file and its trip (src/lib/truckNotes.ts); here they say what the message was read as. */
export function truckUpdate(text: string, fleetPlates: string[]): { plates: string[]; note: string } | null {
  // a question ("939 na 379 vipi ?") asks for news, it gives none
  const n = [...buildNotes([{ id: 'm', g: '', t: 0, who: '', text }], fleetPlates)].map(([p, ns]) => [p, ns.filter((x) => !/\?\s*$/.test(x.text) && x.text.replace(/[^\p{L}]/gu, '').length > 3)] as const).filter(([, ns]) => ns.length);
  if (!n.length) return null;
  return { plates: n.map(([p]) => p), note: n.map(([p, ns]) => p + ' · ' + KIND_META[ns[0].kind].label + ': ' + ns[0].text).join('; ') };
}

/** A group message, whatever brought it in. t: milliseconds. */
export interface GroupMsg {
  id: string; jid: string; group: string; sender: string; senderName: string; text: string; t: number;
  /** Sent from the bot's own WhatsApp number (server only): never answered, so the bot cannot answer itself. */
  fromMe?: boolean;
  /** A PDF posted with the message (server only): read by server/whatsapp/pdf.ts. */
  doc?: { id: string; link: string; name: string; size: number; caption: string };
}
export interface Outcome {
  kind: Kind; status: Exclude<Status, 'pending'>; plates: string[]; records: RecRef[]; note: string;
  /** Why a message went to review: several trucks, a truck not in the fleet, no truck, a question. */
  why?: 'multi' | 'unknown' | 'none' | 'question';
}
export type Op =
  | { op: 'insert' | 'upsert'; key: CollectionKey; rec: Record<string, unknown> }
  | { op: 'vehicle'; id: string; status: string };

const PLATE = /\bT\s?(\d{3})\s?([A-Z]{3})\b/g;
const PLATE_ANY_CASE = /\b[Tt]\s?(\d{3})\s?([A-Za-z]{3})\b/g;
/* "T939", "t 939", "truck 413", "gari 939": the number alone names a fleet truck when only one truck has it */
const SHORT = /\b(?:[Tt]\s?|truck\s+|gari\s+|lori\s+)(\d{3})\b(?![,.]\d)(?!\s{0,2}[A-Za-z]{3}\b)/gi;
/* "705 / 209 / 219" or "939 na 379": two or more bare numbers in a row. They name trucks only when every
   one of them is a fleet truck's number (and no unit or currency follows), else they are left alone. */
const BARE = /(?<![\d,.])\d{3}(?!\d)(?:\s*(?:\/|,|&|\bna\b|\band\b)\s*\d{3}(?![\d]|[,.]\d))+/gi;
const UNIT_AFTER = /^\s*(?:l\b|lit|ltr|lts|km|kg|tsh|tzs|usd|\/=|\/-|%|k\b)/i;
export const compact = (s: string) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const iso = (t: number) => new Date(t).toISOString();
const ACTIVE = ['Loading', 'In transit', 'At border'];
type Rec = Record<string, unknown>;

export const findTruck = (db: Db, plate: string) => db.vehicles.find((v) => compact(v.plate) === compact(plate));

/** Plates written in the text (normalised) and the fleet trucks among them. */
function trucksIn(db: Db, text: string): { named: string[]; fleet: Vehicle[] } {
  const named = [...new Set([...text.matchAll(PLATE)].map((x) => normPlate('T' + x[1] + x[2])))];
  // Plates typed in small letters ("T273ecq") count too, but only when they are fleet trucks,
  // so ordinary words such as "t 500 kgs" are not taken for plates.
  for (const x of text.matchAll(PLATE_ANY_CASE)) {
    const p = normPlate('T' + x[1] + x[2].toUpperCase());
    if (!named.includes(p) && findTruck(db, p)) named.push(p);
  }
  const fleet = named.map((p) => findTruck(db, p)).filter((v): v is Vehicle => !!v);
  for (const v of shortTrucks(db, text)) if (!fleet.includes(v)) { fleet.push(v); named.push(v.plate); }
  return { named, fleet };
}

/** Trucks written by their number only ("T939", "939 na 379"), when the number is one fleet truck's. */
function shortTrucks(db: Db, text: string): Vehicle[] {
  const byNum = new Map<string, Vehicle | null>();
  db.vehicles.forEach((v) => { const d = compact(v.plate).slice(1, 4); if (/^\d{3}$/.test(d)) byNum.set(d, byNum.has(d) ? null : v); });
  const plain = text.replace(PLATE_ANY_CASE, (s) => ' '.repeat(s.length));
  const out: Vehicle[] = [];
  for (const x of plain.matchAll(SHORT)) { const v = byNum.get(x[1]); if (v) out.push(v); }
  for (const x of plain.matchAll(BARE)) {
    if (UNIT_AFTER.test(plain.slice((x.index || 0) + x[0].length))) continue;
    const vs = (x[0].match(/\d{3}/g) || []).map((d) => byNum.get(d));
    if (vs.length > 1 && vs.every(Boolean)) out.push(...(vs as Vehicle[]));
  }
  return [...new Set(out)];
}

/** The message on one line, short enough for a reason / issue field. */
const summary = (text: string, max = 180) => { const s = text.replace(/\s+/g, ' ').trim(); return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s; };
/** "at Makambako", "near Mbeya", "pale Tunduma": the capitalised place after the word, if any. */
function placeIn(text: string): string | null {
  const m = text.match(/\b(?:at|near|around|pale|karibu na)\s+([A-Z][A-Za-z'-]{2,}(?:\s[A-Z][A-Za-z'-]{2,})?)/);
  return m ? m[1] : null;
}

const nextId = (ids: string[], prefix: string, floor: number, pad = 0) =>
  prefix + String(Math.max(floor, ...ids.filter((i) => String(i).startsWith(prefix)).map((i) => +String(i).slice(prefix.length) || 0)) + 1).padStart(pad, '0');

/** Adds a numbered record (BD-641, JC-2302, INC-0419…) to the workspace and to the writes. */
function add(db: Db, ops: Op[], key: CollectionKey, prefix: string, floor: number, pad: number, rec: Rec): string {
  const list = ((db as unknown as Record<string, Rec[]>)[key] ??= []);
  const id = nextId(list.map((x) => String(x.id)), prefix, floor, pad);
  const full = { ...rec, id };
  list.unshift(full);
  ops.push({ op: 'insert', key, rec: full });
  return id;
}

/** Changes a record in place and lists the write. */
function change(ops: Op[], key: CollectionKey, rec: Rec, patch: Rec) {
  Object.assign(rec, patch);
  ops.push({ op: 'upsert', key, rec: { ...rec } });
}

function setStatus(ops: Op[], v: Vehicle, status: string) {
  if (v.status === status) return;
  v.status = status;
  ops.push({ op: 'vehicle', id: v.id, status });
}

function trail(db: Db, ops: Op[], m: GroupMsg, action: string, record: string, notif?: { mod: string; title: string; text: string; route: string }) {
  const time = new Date().toISOString();
  const a = { id: uid('A'), time, user: 'WhatsApp group · ' + m.group + (m.senderName ? ' · ' + m.senderName : ''), action, record, device: 'WhatsApp group agent' };
  db.audit.unshift(a as never);
  ops.push({ op: 'upsert', key: 'audit', rec: a });
  if (notif) {
    const n = { id: uid('N'), ...notif, time, read: false };
    db.notifications.unshift(n as never);
    ops.push({ op: 'upsert', key: 'notifications', rec: n });
  }
}

/** Where a record came from, kept in its extra data. */
const origin = (m: GroupMsg) => ({ group: m.group, jid: m.jid, msg: m.id, sender: m.senderName || m.sender, at: iso(m.t) });
/** A later message about an open record (at most 30 kept). */
const updates = (rec: Rec, m: GroupMsg) =>
  [...((rec.waUpdates as unknown[]) || []), { at: iso(m.t), group: m.group, sender: m.senderName || m.sender, text: summary(m.text, 600) }].slice(-30);

const openBreakdown = (db: Db, plate: string) => (db.breakdowns || []).filter((b) => b.plate === plate && b.status !== 'Back on road').sort((a, b) => (a.reported < b.reported ? 1 : -1))[0];

/** Records the message as `kind` for truck `v`. Used by the agent and by "Record by hand". */
export function apply(db: Db, m: GroupMsg, kind: Kind, v: Vehicle, ops: Op[]): Outcome {
  const base = { kind, plates: [v.plate] };
  if (kind === 'breakdown') {
    const open = openBreakdown(db, v.plate);
    if (open) {
      change(ops, 'breakdowns', open as Rec, { waUpdates: updates(open as Rec, m) });
      return { ...base, status: 'linked', records: [{ type: 'breakdown', id: open.id }], note: 'Added to the open breakdown ' + open.id };
    }
    const t = db.trips.find((x) => x.plate === v.plate && ACTIVE.includes(x.status));
    const reason = summary(m.text);
    const location = placeIn(m.text) || (v.near ? 'near ' + v.near.name : '—');
    const jid = add(db, ops, 'jobCards', 'JC-', 2301, 0, { plate: v.plate, issue: reason + ' · ' + location, who: 'Unassigned', cost: null, ageH: 0, stage: 'Reported', prio: 'High', type: 'Breakdown', opened: iso(m.t), source: 'WhatsApp group', wa: origin(m) });
    const bid = add(db, ops, 'breakdowns', 'BD-', 640, 0, { plate: v.plate, trip: t?.id || null, reason, location, reported: iso(m.t), etd: null, mechanic: 'Unassigned', load: t ? (t.direction === 'Return' ? 'Empty' : 'Loaded') : '—', status: 'Reported', resolved: null, downH: 0, supervisor: v.supervisor || '', jobCard: jid, via: 'WhatsApp group', source: 'WhatsApp group', wa: origin(m) });
    setStatus(ops, v, 'Breakdown');
    trail(db, ops, m, 'Breakdown read from WhatsApp group', bid, { mod: 'workshop', title: 'Breakdown from WhatsApp', text: bid + ' · ' + v.plate + ' · ' + location + ' · ' + summary(m.text, 90), route: 'workshop' });
    return { ...base, status: 'recorded', records: [{ type: 'breakdown', id: bid }, { type: 'jobCard', id: jid }], note: 'Breakdown ' + bid + ' and job card ' + jid + ' opened; truck marked Breakdown' };
  }
  if (kind === 'fixed') {
    const open = openBreakdown(db, v.plate);
    if (!open) return { ...base, status: 'noted', records: [], note: v.plate + ' has no open breakdown to close' };
    const downH = Math.max(0, Math.round((m.t - Date.parse(open.reported)) / 36e5));
    change(ops, 'breakdowns', open as Rec, { status: 'Back on road', resolved: iso(m.t), downH, waUpdates: updates(open as Rec, m) });
    if (v.status === 'Breakdown') setStatus(ops, v, open.trip ? 'On trip' : 'Idle');
    trail(db, ops, m, 'Back on road (WhatsApp group)', open.id);
    return { ...base, status: 'updated', records: [{ type: 'breakdown', id: open.id }], note: open.id + ' closed: back on road after ' + downH + ' h' };
  }
  if (kind === 'job') {
    const recent = db.jobCards.find((j) => j.plate === v.plate && j.type === 'Repair' && j.stage !== 'Closed' && j.source === 'WhatsApp group' && j.opened && Math.abs(m.t - Date.parse(j.opened)) < 48 * 36e5);
    if (recent) {
      change(ops, 'jobCards', recent as Rec, { waUpdates: updates(recent as Rec, m) });
      return { ...base, status: 'linked', records: [{ type: 'jobCard', id: recent.id }], note: 'Added to job card ' + recent.id + ' (opened from WhatsApp in the last 48 h)' };
    }
    const id = add(db, ops, 'jobCards', 'JC-', 2301, 0, { plate: v.plate, issue: summary(m.text), who: 'Unassigned', cost: null, ageH: 0, stage: 'Reported', prio: 'Normal', type: 'Repair', opened: iso(m.t), loc: placeIn(m.text) || '', source: 'WhatsApp group', wa: origin(m) });
    trail(db, ops, m, 'Job card read from WhatsApp group', id);
    return { ...base, status: 'recorded', records: [{ type: 'jobCard', id }], note: 'Job card ' + id + ' opened' };
  }
  if (kind === 'accident') {
    const recent = db.incidents.find((x) => x.plate === v.plate && x.type === 'Collision' && x.date && Math.abs(m.t - Date.parse(x.date)) < 48 * 36e5);
    if (recent) {
      change(ops, 'incidents', recent as Rec, { waUpdates: updates(recent as Rec, m) });
      return { ...base, status: 'linked', records: [{ type: 'incident', id: recent.id }], note: 'Added to incident ' + recent.id };
    }
    const place = placeIn(m.text);
    const id = add(db, ops, 'incidents', 'INC-', 418, 4, { title: 'Accident · ' + v.plate + (place ? ', ' + place : ''), detail: v.plate + ' · ' + summary(m.text, 500), amount: 0, status: 'Investigating', type: 'Collision', date: iso(m.t), plate: v.plate, downDays: 0, source: 'WhatsApp group', wa: origin(m) });
    trail(db, ops, m, 'Accident read from WhatsApp group', id, { mod: 'compliance', title: 'Accident reported on WhatsApp', text: id + ' · ' + v.plate + ' · ' + summary(m.text, 90), route: 'compliance' });
    return { ...base, status: 'recorded', records: [{ type: 'incident', id }], note: 'Incident ' + id + ' opened' };
  }
  return { ...base, status: 'noted', records: [], note: '' };
}

/* ---------------- fuel from the groups ---------------- */

/** "50litres", "200 L", "300 ltrs": litres written in the message. */
const LITRES_RE = /\d\s*(?:l|lt|lts|ltr|ltrs|lit(?:er|re|a)s?)\b/i;
const RATE_BAND: Record<Currency, [number, number]> = { TZS: [1500, 7000], USD: [0.8, 3] };
/* litres of engine oil, coolant… are a repair, not fuel */
const NOT_FUEL = /\b(oil|grease|coolant|hydraulic|adblue|water|maji)\b/i;
/** The fuel supplier, when the message comes from a supplier's group. */
const supplierOf = (group: string) => (/nufast/i.test(group) ? 'Nufast' : /petro\s*africa/i.test(group) ? 'Petroafrica' : '');
interface FuelLine { v: Vehicle; litres: number; rate: number; currency: Currency }

/** Fuel asked for in a message: one truck and its litres per line ("T702EPB , 50litres , rate 3950"),
    or one truck and one litres figure in the whole message. `unsure`: litres with no clear truck. */
function fuelLines(db: Db, text: string): { items: FuelLine[]; unsure: boolean } {
  const whole = parseFuelMessage(text);
  const cur: Currency = whole.currency || 'TZS';
  const ok = (l: number | null): l is number => !!l && l >= 10 && l <= 2000;
  const rateOf = (r: number | null, c: Currency) => (r && r >= RATE_BAND[c][0] && r <= RATE_BAND[c][1] ? r : 0);
  const items: FuelLine[] = [];
  let unsure = false;
  // a line, or the part of a line that starts at a truck ("T708EPB - 70 litres T709EPB - 100 litres")
  const pieces = text.split(/\n/).flatMap((line) => (trucksIn(db, line).fleet.length > 1 ? line.split(/(?=\b[Tt]\s?\d{3}\s?[A-Za-z]{3}\b)/) : [line]));
  for (const piece of pieces) {
    if (!LITRES_RE.test(piece) || NOT_FUEL.test(piece)) continue;
    const p = parseFuelMessage(piece);
    const { fleet } = trucksIn(db, piece);
    if (ok(p.litres) && fleet.length === 1) items.push({ v: fleet[0], litres: p.litres, rate: rateOf(p.rate || whole.rate, p.currency || cur), currency: p.currency || cur });
    else unsure = true;
  }
  if (!items.length && !NOT_FUEL.test(text)) {
    const { fleet } = trucksIn(db, text);
    const many = (text.match(new RegExp(LITRES_RE.source, 'gi')) || []).length;
    // one truck and one litres figure; or one figure "each" for every truck named ("50litres, each T206ERQ T658EKZ…")
    if (ok(whole.litres) && many === 1 && (fleet.length === 1 || (fleet.length > 1 && /\b(each|kila)\b/i.test(text))))
      return { items: fleet.map((v) => ({ v, litres: whole.litres as number, rate: rateOf(whole.rate, cur), currency: cur })), unsure: false };
  }
  return { items, unsure: unsure && !!items.length };
}

/** Saves the fuel asked for in the message as fuel requests (Fuel page, and the truck's Fuel tab).
    The same truck and litres posted again within 12 hours (forwarded to another group) is the same request. */
function fuelFrom(db: Db, m: GroupMsg, ops: Op[]): Outcome | null {
  const { items, unsure } = fuelLines(db, m.text);
  if (!items.length) return null;
  db.lpos ??= [];
  const records: RecRef[] = [], notes: string[] = [];
  for (const it of items) {
    const dup = fuelRecs(db.lpos).find((r) => r.source === 'whatsapp' && r.plate === it.v.plate && r.litres === it.litres && r.status !== 'Cancelled' && Math.abs(Date.parse(r.requested) - m.t) < 12 * 36e5);
    if (dup) { records.push({ type: 'fuel', id: dup.id }); notes.push(dup.id + ' (already saved): ' + it.v.plate + ' ' + it.litres + ' L'); continue; }
    const t = db.trips.find((x) => x.plate === it.v.plate && ACTIVE.includes(x.status));
    const rec = {
      ...blankFuel({
        id: nextFuelId(db.lpos), plate: it.v.plate, litres: it.litres, rate: it.rate, currency: it.currency, amount: lineAmount(it.litres, it.rate, it.currency),
        supplier: supplierOf(m.group), source: 'whatsapp', waText: summary(m.text, 600), requested: iso(m.t), requestedBy: (m.senderName || m.sender || 'WhatsApp') + ' · ' + m.group,
        trip: t?.id || '', note: 'From the WhatsApp group ' + m.group,
      }),
      wa: origin(m),
    };
    db.lpos.unshift(rec as never);
    ops.push({ op: 'insert', key: 'lpos', rec });
    records.push({ type: 'fuel', id: rec.id });
    notes.push(rec.id + ': ' + it.v.plate + ' ' + it.litres + ' L' + (it.rate ? ' × ' + it.rate.toLocaleString('en-US') + ' = ' + it.currency + ' ' + rec.amount.toLocaleString('en-US') : ' (no rate written)'));
  }
  const made = records.filter((r) => !notes.find((n) => n.startsWith(r.id + ' (already')));
  if (made.length) trail(db, ops, m, 'Fuel request read from WhatsApp group', made.map((r) => r.id).join(', '), { mod: 'fuel', title: 'Fuel from WhatsApp', text: notes.join('; '), route: 'fuel' });
  return { kind: 'fuel', status: unsure ? 'review' : 'recorded', plates: [...new Set(items.map((i) => i.v.plate))], records, note: notes.join('; ') + (unsure ? ' · some lines give litres with no clear truck: check them' : '') };
}

/** "T 708 EPB sorted . T 702 EPB sorted . T 219 EPB small repair remaining": a message naming several
    trucks is read part by part, and each part that names one truck and says it is fixed closes that
    truck's breakdown. Nothing else is recorded from such a message. */
function fixedEach(db: Db, m: GroupMsg, ops: Op[], all: string[]): Outcome | null {
  const parts = m.text.split(/\n|[.;•](?=\s*[Tt]\s?\d{3})/);
  const done: Outcome[] = [];
  for (const p of parts) {
    const { fleet } = trucksIn(db, p);
    if (fleet.length !== 1 || p.includes('?') || classify(p)?.kind !== 'fixed') continue;
    done.push(apply(db, { ...m, text: p.trim() }, 'fixed', fleet[0], ops));
  }
  if (!done.length) return null;
  const closed = done.flatMap((d) => d.plates);
  const rest = all.filter((p) => !closed.includes(p));
  return {
    kind: 'fixed', status: done.some((d) => d.status === 'updated') ? 'updated' : 'noted', plates: all, records: done.flatMap((d) => d.records),
    note: done.map((d) => d.note).join('; ') + (rest.length ? ' · not marked fixed in the message: ' + rest.join(', ') : ''),
  };
}

/* A message that asks rather than tells ("open job cards for T 793 ECE", "how many breakdowns this year"):
   it records nothing, also without a question mark. "open job card for 939 - brakes" (one card) still opens one. */
const ASKS = /^\W*(?:where|which|who|whose|what|when|how|why|is|are|does|did|can|could|any|list|show|tell me|status of|open (?:job ?cards|breakdowns|trips|alerts)\b|je|vipi|wapi|ngapi|gani|lini)\b/i;
export const asksQuestion = (text: string) => text.length < 220 && (text.includes('?') || ASKS.test(text));

/** What the agent does with one message. */
export function decide(db: Db, m: GroupMsg, ops: Op[]): Outcome {
  const rule = classify(m.text);
  const asks = asksQuestion(m.text);
  const { named, fleet } = trucksIn(db, m.text);
  const plates = fleet.map((v) => v.plate);
  // fuel asked for ("T702EPB , 50litres , rate 3950"), also when the message has no fuel word
  if (!ASKS.test(m.text) && (rule?.kind === 'fuel' || (LITRES_RE.test(m.text) && (!rule || ['money', 'docs', 'border'].includes(rule.kind) || /\b(fuel|diesel|dizeli|mafuta)\b/i.test(m.text))))) {
    const f = fuelFrom(db, m, ops);
    if (f) return f;
  }
  if (!rule) {
    const u = truckUpdate(m.text, db.vehicles.map((v) => v.plate));
    return u ? { kind: 'update', status: 'noted', plates: [...new Set([...plates, ...u.plates])], records: [], note: u.note } : { kind: 'other', status: 'skipped', plates, records: [], note: '' };
  }
  if (!RECORDING.includes(rule.kind)) {
    const vals = rule.extract ? readValues(m.text, rule.extract, plates) : [];
    const u = truckUpdate(m.text, db.vehicles.map((v) => v.plate));
    return { kind: rule.kind, status: 'noted', plates: [...new Set([...plates, ...(u?.plates || [])])], records: [], note: vals.map((x) => fmtVal(x) + (x.plate ? ' · ' + x.plate : '')).join('; ') || u?.note || '' };
  }
  const review = (note: string, why: Outcome['why']): Outcome => ({ kind: rule.kind, status: 'review', plates, records: [], note, why });
  // a question records nothing and gets no "not recorded" warning: the bot answers it where it may
  if (asks) return review('Reads as a question', 'question');
  if (!fleet.length) return named.length ? review(named.join(', ') + (named.length > 1 ? ' are' : ' is') + ' not in the FCL fleet', 'unknown') : review('No truck number in the message', 'none');
  if (fleet.length > 1 && rule.kind === 'fixed') { const f = fixedEach(db, m, ops, plates); if (f) return f; }
  if (fleet.length > 1) return review('Names ' + fleet.length + ' trucks (' + plates.join(', ') + '): pick the one to record', 'multi');
  return apply(db, m, rule.kind, fleet[0], ops);
}

/* ---------------- replies in the group ---------------- */

/** Every reply starts with this, so the agent never reads its own replies back. */
const MARK = '*FCL Fleet*';
export const isOwnReply = (text: string) => /^\W{0,4}\*?FCL Fleet\*?\s·/.test(text.trim())
  // the map image after an answer (its first captions had no mark)
  || /OpenStreetMap contributors_?\s*$/.test(text.trim());
/** Only messages this recent get a reply: reading a group's last days must not flood it. */
export const REPLY_WINDOW = 30 * 60e3;
const ref = (out: Outcome, type: RecRef['type']) => out.records.find((r) => r.type === type)?.id;

/** The reply for an outcome, or null when the message gets none (chat, fuel, follow-ups, questions…). */
export function replyText(out: Outcome): string | null {
  const plate = out.plates[0] ? '*' + out.plates[0] + '*' : 'the truck';
  if (out.status === 'recorded') {
    if (out.kind === 'breakdown') return `✅ ${MARK} · Breakdown *${ref(out, 'breakdown')}* recorded for ${plate}` + (ref(out, 'jobCard') ? ` (job card ${ref(out, 'jobCard')})` : '') + '. Truck marked Breakdown.';
    if (out.kind === 'job') return `✅ ${MARK} · Job card *${ref(out, 'jobCard')}* opened for ${plate}.`;
    if (out.kind === 'accident') return `🚨 ${MARK} · Accident recorded for ${plate}: incident *${ref(out, 'incident')}*.`;
  }
  if (out.status === 'updated' && out.kind === 'fixed') {
    const h = out.note.match(/after (\d+) h/);
    return `✅ ${MARK} · ${plate} back on road. Breakdown ${ref(out, 'breakdown')} closed` + (h ? ` after ${h[1]} h down.` : '.');
  }
  if (out.status === 'review' && out.why === 'multi') return `⚠️ ${MARK} · Not recorded: this message names ${out.plates.length} trucks (${out.plates.join(', ')}). Send one truck per message.`;
  if (out.status === 'review' && out.why === 'unknown') return `⚠️ ${MARK} · Not recorded: ${out.note}. Check the truck number.`;
  return null;
}
