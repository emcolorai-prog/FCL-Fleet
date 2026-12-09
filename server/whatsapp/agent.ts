/* The group agent: reads each new message from the WhatsApp groups marked on the app's WhatsApp
   groups page (table wa_groups, marked = true) and stores what it finds in FCL Fleet:
     breakdown   → a breakdown + a job card, and the truck is marked Breakdown
     back on road→ the truck's open breakdown is closed (downtime worked out from the message times)
     repair work → a job card
     accident    → an incident (Collision)
     fuel, money, fines, documents, border → kept with what was read (litres, amounts), no record
   Messages from groups that are not marked are ignored and not stored.

   It works by rules (the same word lists as the WhatsApp agents page), not guesses: a record is
   only created when the message names exactly one truck of the fleet. A message that names several
   trucks, an unknown truck or none, or that reads as a question, is kept as "review" for a person
   to record or dismiss on the WhatsApp groups page. Each record keeps the group, sender and message
   it came from, and repeats are added to the truck's open record instead of opening a second one.
   Writes need Supabase; on the demo snapshot nothing is stored. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { TABLES, toRow } from '../../src/data/schema';
import type { CollectionKey, Db, Vehicle } from '../../src/data/types';
import { uid } from '../../src/lib/format';
import { RECORDING, classify, type Kind, type RecRef, type Status as RuleStatus } from '../../src/lib/groupAgentRules';
import { fmtVal, normPlate, readValues } from '../../src/lib/waAgents';
import { invalidate, supabaseAdmin, workspace } from '../fleet-chat/data';
import { messageText, type WhapiMessage } from './whapi';

export type { Kind, RecRef } from '../../src/lib/groupAgentRules';
export type Status = Exclude<RuleStatus, 'pending'>;
export interface Outcome { kind: Kind; status: Status; plates: string[]; records: RecRef[]; note: string }
/** A group message, whatever brought it in (webhook or a pull). t: milliseconds. */
export interface GroupMsg { id: string; jid: string; group: string; sender: string; senderName: string; text: string; t: number }

const PLATE = /\bT\s?(\d{3})\s?([A-Z]{3})\b/g;
const compact = (s: string) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const iso = (t: number) => new Date(t).toISOString();
const ACTIVE = ['Loading', 'In transit', 'At border'];
const BY = (m: GroupMsg) => 'WhatsApp group · ' + m.group;

/** Plates written in the text (normalised) and the fleet trucks among them. */
function trucksIn(db: Db, text: string): { named: string[]; fleet: Vehicle[] } {
  const named = [...new Set([...text.matchAll(PLATE)].map((x) => normPlate('T' + x[1] + x[2])))];
  const fleet = named.map((p) => db.vehicles.find((v) => compact(v.plate) === compact(p))).filter((v): v is Vehicle => !!v);
  return { named, fleet };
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

interface Ctx { sb: SupabaseClient; db: Db }

/** Inserts a record with the next free number (BD-641, JC-2302…); retries if another write took it. */
async function insertNumbered(c: Ctx, key: CollectionKey, prefix: string, floor: number, pad: number, rec: Record<string, unknown>): Promise<string> {
  const list = (c.db[key] || []) as { id: string }[];
  const taken = list.map((x) => x.id);
  for (let i = 0; i < 6; i++) {
    const id = nextId(taken, prefix, floor, pad);
    const full = { ...rec, id };
    const { error } = await c.sb.from(TABLES[key].table).insert(toRow(key, full));
    if (!error) { list.push(full as never); return id; }
    if (error.code !== '23505') throw new Error(TABLES[key].table + ': ' + error.message);
    taken.push(id);
  }
  throw new Error(TABLES[key].table + ': no free number after 6 tries');
}

async function save(c: Ctx, key: CollectionKey, rec: Record<string, unknown>) {
  const { error } = await c.sb.from(TABLES[key].table).upsert(toRow(key, rec));
  if (error) throw new Error(TABLES[key].table + ': ' + error.message);
}

async function trail(c: Ctx, m: GroupMsg, action: string, record: string, notif?: { mod: string; title: string; text: string; route: string }) {
  const time = new Date().toISOString();
  await save(c, 'audit', { id: uid('A'), time, user: BY(m) + (m.senderName ? ' · ' + m.senderName : ''), action, record, device: 'WhatsApp group agent' });
  if (notif) await save(c, 'notifications', { id: uid('N'), ...notif, time, read: false });
}

/** Where a record came from, kept in its extra data and shown in the app. */
const origin = (m: GroupMsg) => ({ group: m.group, jid: m.jid, msg: m.id, sender: m.senderName || m.sender, at: iso(m.t) });
/** Adds a later message to an open record (at most 30 kept). */
const withUpdate = <T extends Record<string, unknown>>(rec: T, m: GroupMsg): T =>
  ({ ...rec, waUpdates: [...((rec.waUpdates as unknown[]) || []), { at: iso(m.t), group: m.group, sender: m.senderName || m.sender, text: summary(m.text, 600) }].slice(-30) });

const openBreakdown = (db: Db, plate: string) => (db.breakdowns || []).filter((b) => b.plate === plate && b.status !== 'Back on road').sort((a, b) => (a.reported < b.reported ? 1 : -1))[0];

/** Records the message as `kind` for truck `v`. Used by the agent and by "Record as" on the page. */
export async function apply(c: Ctx, m: GroupMsg, kind: Kind, v: Vehicle): Promise<Outcome> {
  const db = c.db;
  const base = { kind, plates: [v.plate] };
  if (kind === 'breakdown') {
    const open = openBreakdown(db, v.plate);
    if (open) {
      await save(c, 'breakdowns', withUpdate(open as Record<string, unknown>, m));
      return { ...base, status: 'linked', records: [{ type: 'breakdown', id: open.id }], note: 'Added to the open breakdown ' + open.id };
    }
    const t = db.trips.find((x) => x.plate === v.plate && ACTIVE.includes(x.status));
    const reason = summary(m.text);
    const location = placeIn(m.text) || (v.near ? 'near ' + v.near.name : '—');
    const jid = await insertNumbered(c, 'jobCards', 'JC-', 2301, 0, { plate: v.plate, issue: reason + ' · ' + location, who: 'Unassigned', cost: null, ageH: 0, stage: 'Reported', prio: 'High', type: 'Breakdown', opened: iso(m.t), source: 'WhatsApp group', wa: origin(m) });
    const bid = await insertNumbered(c, 'breakdowns', 'BD-', 640, 0, { plate: v.plate, trip: t?.id || null, reason, location, reported: iso(m.t), etd: null, mechanic: 'Unassigned', load: t ? (t.direction === 'Return' ? 'Empty' : 'Loaded') : '—', status: 'Reported', resolved: null, downH: 0, supervisor: v.supervisor || '', jobCard: jid, via: 'WhatsApp group', source: 'WhatsApp group', wa: origin(m) });
    if (v.status !== 'Breakdown') {
      const { error } = await c.sb.from(TABLES.vehicles.table).update({ status: 'Breakdown' }).eq('id', v.id);
      if (error) throw new Error('vehicles: ' + error.message);
      v.status = 'Breakdown';
    }
    await trail(c, m, 'Breakdown read from WhatsApp group', bid, { mod: 'workshop', title: 'Breakdown from WhatsApp', text: bid + ' · ' + v.plate + ' · ' + location + ' · ' + summary(m.text, 90), route: 'workshop' });
    return { ...base, status: 'recorded', records: [{ type: 'breakdown', id: bid }, { type: 'jobCard', id: jid }], note: 'Breakdown ' + bid + ' and job card ' + jid + ' opened; truck marked Breakdown' };
  }
  if (kind === 'fixed') {
    const open = openBreakdown(db, v.plate);
    if (!open) return { ...base, status: 'noted', records: [], note: v.plate + ' has no open breakdown to close' };
    const downH = Math.max(0, Math.round((m.t - Date.parse(open.reported)) / 36e5));
    const closed = withUpdate({ ...(open as Record<string, unknown>), status: 'Back on road', resolved: iso(m.t), downH }, m);
    await save(c, 'breakdowns', closed);
    Object.assign(open, closed);
    if (v.status === 'Breakdown') {
      const next = open.trip ? 'On trip' : 'Idle';
      const { error } = await c.sb.from(TABLES.vehicles.table).update({ status: next }).eq('id', v.id);
      if (error) throw new Error('vehicles: ' + error.message);
      v.status = next;
    }
    await trail(c, m, 'Back on road (WhatsApp group)', open.id);
    return { ...base, status: 'updated', records: [{ type: 'breakdown', id: open.id }], note: open.id + ' closed: back on road after ' + downH + ' h' };
  }
  if (kind === 'job') {
    const recent = db.jobCards.find((j) => j.plate === v.plate && j.type === 'Repair' && j.stage !== 'Closed' && j.source === 'WhatsApp group' && j.opened && Math.abs(m.t - Date.parse(j.opened)) < 48 * 36e5);
    if (recent) {
      await save(c, 'jobCards', withUpdate(recent as Record<string, unknown>, m));
      return { ...base, status: 'linked', records: [{ type: 'jobCard', id: recent.id }], note: 'Added to job card ' + recent.id + ' (opened from WhatsApp in the last 48 h)' };
    }
    const id = await insertNumbered(c, 'jobCards', 'JC-', 2301, 0, { plate: v.plate, issue: summary(m.text), who: 'Unassigned', cost: null, ageH: 0, stage: 'Reported', prio: 'Normal', type: 'Repair', opened: iso(m.t), loc: placeIn(m.text) || '', source: 'WhatsApp group', wa: origin(m) });
    await trail(c, m, 'Job card read from WhatsApp group', id);
    return { ...base, status: 'recorded', records: [{ type: 'jobCard', id }], note: 'Job card ' + id + ' opened' };
  }
  if (kind === 'accident') {
    const recent = db.incidents.find((x) => x.plate === v.plate && x.type === 'Collision' && x.date && Math.abs(m.t - Date.parse(x.date)) < 48 * 36e5);
    if (recent) {
      await save(c, 'incidents', withUpdate(recent as Record<string, unknown>, m));
      return { ...base, status: 'linked', records: [{ type: 'incident', id: recent.id }], note: 'Added to incident ' + recent.id };
    }
    const place = placeIn(m.text);
    const id = await insertNumbered(c, 'incidents', 'INC-', 418, 4, { title: 'Accident · ' + v.plate + (place ? ', ' + place : ''), detail: v.plate + ' · ' + summary(m.text, 500), amount: 0, status: 'Investigating', type: 'Collision', date: iso(m.t), plate: v.plate, downDays: 0, source: 'WhatsApp group', wa: origin(m) });
    await trail(c, m, 'Accident read from WhatsApp group', id, { mod: 'compliance', title: 'Accident reported on WhatsApp', text: id + ' · ' + v.plate + ' · ' + summary(m.text, 90), route: 'compliance' });
    return { ...base, status: 'recorded', records: [{ type: 'incident', id }], note: 'Incident ' + id + ' opened' };
  }
  return { ...base, status: 'noted', records: [], note: '' };
}

/** What the agent does with one message. */
export async function decide(c: Ctx, m: GroupMsg): Promise<Outcome> {
  const rule = classify(m.text);
  const { named, fleet } = trucksIn(c.db, m.text);
  const plates = fleet.map((v) => v.plate);
  if (!rule) return { kind: 'other', status: 'skipped', plates, records: [], note: '' };
  if (!RECORDING.includes(rule.kind)) {
    const vals = rule.extract ? readValues(m.text, rule.extract, plates) : [];
    return { kind: rule.kind, status: 'noted', plates, records: [], note: vals.map((x) => fmtVal(x) + (x.plate ? ' · ' + x.plate : '')).join('; ') };
  }
  const review = (note: string): Outcome => ({ kind: rule.kind, status: 'review', plates, records: [], note });
  if (!fleet.length) return review(named.length ? named.join(', ') + (named.length > 1 ? ' are' : ' is') + ' not in the FCL fleet' : 'No truck number in the message');
  if (fleet.length > 1) return review('Names ' + fleet.length + ' trucks (' + plates.join(', ') + '): pick the one to record');
  if (m.text.includes('?') && m.text.length < 220) return review('Reads as a question');
  return apply(c, m, rule.kind, fleet[0]);
}

export const fromWhapi = (m: WhapiMessage): GroupMsg | null => {
  const jid = String(m.chat_id || '');
  const text = messageText(m);
  if (!jid.endsWith('@g.us') || !text || !m.id) return null;
  return { id: String(m.id), jid, group: String(m.chat_name || ''), sender: String(m.from || ''), senderName: String(m.from_name || ''), text, t: (m.timestamp || Date.now() / 1000) * 1000 };
};

export interface IngestResult { mode: 'demo' | 'supabase'; received: number; marked: number; processed: number; recorded: number; review: number }

/** The workspace the agent writes to (Supabase only; null on the demo snapshot). */
async function context(origin?: string): Promise<Ctx | null> {
  if (!supabaseAdmin()) return null;
  const w = await workspace(origin);
  return w.mode === 'supabase' && w.sb ? { sb: w.sb, db: w.db } : null;
}

/** Stores and processes the messages that come from marked groups. Each message is handled once:
    it is claimed by inserting its row first, so a webhook retry or a second pull skips it. */
export async function ingest(msgs: GroupMsg[], originUrl?: string): Promise<IngestResult> {
  const res: IngestResult = { mode: 'supabase', received: msgs.length, marked: 0, processed: 0, recorded: 0, review: 0 };
  if (!msgs.length) return res;
  const sb = supabaseAdmin();
  if (!sb) return { ...res, mode: 'demo' };
  const { data: groups, error } = await sb.from('wa_groups').select('jid,name').eq('marked', true);
  if (error) throw new Error('wa_groups: ' + error.message);
  const marked = new Map((groups || []).map((g) => [g.jid as string, g.name as string]));
  const mine = msgs.filter((m) => marked.has(m.jid)).map((m) => ({ ...m, group: marked.get(m.jid) || m.group }));
  res.marked = mine.length;
  if (!mine.length) return res;

  const { data: claimed, error: e2 } = await sb.from('wa_messages')
    .upsert(mine.map((m) => ({ id: m.id, group_jid: m.jid, group_name: m.group, sender: m.sender, sender_name: m.senderName, text: m.text.slice(0, 4000), sent_at: iso(m.t), status: 'pending' })), { onConflict: 'id', ignoreDuplicates: true })
    .select('id');
  if (e2) throw new Error('wa_messages: ' + e2.message);
  const mineIds = new Set((claimed || []).map((r) => r.id as string));
  // a message left half-done (the function stopped mid-batch) is taken up again after 5 minutes
  const { data: stuck } = await sb.from('wa_messages').select('id').in('id', mine.map((m) => m.id).filter((id) => !mineIds.has(id))).eq('status', 'pending').lt('created_at', iso(Date.now() - 5 * 60e3));
  (stuck || []).forEach((r) => mineIds.add(r.id as string));
  const todo = mine.filter((m) => mineIds.has(m.id)).sort((a, b) => a.t - b.t);
  if (!todo.length) return res;
  const c = await context(originUrl);
  if (!c) return { ...res, mode: 'demo' };

  // outcomes are written in one go at the end; a message that changed a record is written at once
  const rows: Record<string, unknown>[] = [];
  const row = (m: GroupMsg, out: Outcome) => ({ id: m.id, group_jid: m.jid, group_name: m.group, sender: m.sender, sender_name: m.senderName, text: m.text.slice(0, 4000), sent_at: iso(m.t), kind: out.kind, status: out.status, plates: out.plates, records: out.records, note: out.note, processed_at: new Date().toISOString() });
  for (const m of todo) {
    let out: Outcome;
    try { out = await decide(c, m); } catch (e) {
      console.error('group-agent', m.id, e);
      out = { kind: classify(m.text)?.kind || 'other', status: 'review', plates: [], records: [], note: 'Not recorded: ' + (e as Error).message };
    }
    if (out.records.length) {
      const { error: e3 } = await c.sb.from('wa_messages').upsert(row(m, out));
      if (e3) console.error('wa_messages', m.id, e3.message);
    } else rows.push(row(m, out));
    res.processed++;
    if (out.records.length) res.recorded++;
    if (out.status === 'review') res.review++;
  }
  for (let i = 0; i < rows.length; i += 500) {
    const { error: e4 } = await c.sb.from('wa_messages').upsert(rows.slice(i, i + 500));
    if (e4) throw new Error('wa_messages: ' + e4.message);
  }
  // newest message per group
  const last: Record<string, number> = {};
  todo.forEach((m) => { last[m.jid] = Math.max(last[m.jid] || 0, m.t); });
  for (const [jid, t] of Object.entries(last)) {
    await c.sb.from('wa_groups').update({ last_message_at: iso(t) }).eq('jid', jid).lt('last_message_at', iso(t));
    await c.sb.from('wa_groups').update({ last_message_at: iso(t) }).eq('jid', jid).is('last_message_at', null);
  }
  if (res.recorded) invalidate();
  return res;
}

/** A person's decision on a stored message: record it as a kind for one truck, or dismiss it. */
export async function decideByHand(msgId: string, action: Kind | 'dismiss', plate: string, who: string, originUrl?: string): Promise<Outcome> {
  const c = await context(originUrl);
  if (!c) throw new Error('Supabase is not connected');
  const { data: row, error } = await c.sb.from('wa_messages').select('*').eq('id', msgId).maybeSingle();
  if (error) throw new Error('wa_messages: ' + error.message);
  if (!row) throw new Error('Message not found');
  const m: GroupMsg = { id: row.id, jid: row.group_jid, group: row.group_name, sender: row.sender, senderName: row.sender_name, text: row.text, t: Date.parse(row.sent_at) };
  let out: Outcome;
  if (action === 'dismiss') {
    out = { kind: row.kind, status: 'dismissed', plates: row.plates || [], records: row.records || [], note: 'Dismissed by ' + who };
  } else {
    if (!RECORDING.includes(action)) throw new Error('Cannot record a message as "' + action + '"');
    const v = c.db.vehicles.find((x) => compact(x.plate) === compact(plate));
    if (!v) throw new Error('Truck ' + plate + ' is not in the fleet');
    out = await apply(c, m, action, v);
    out.note = (out.note ? out.note + ' · ' : '') + 'by ' + who;
    invalidate();
  }
  const { error: e2 } = await c.sb.from('wa_messages').update({ kind: out.kind, status: out.status, plates: out.plates, records: out.records, note: out.note, processed_at: new Date().toISOString() }).eq('id', msgId);
  if (e2) throw new Error('wa_messages: ' + e2.message);
  return out;
}
