/* The group agent on the server (Supabase mode): stores each new message from a marked group
   (wa_groups.marked) in wa_messages, decides what it is with the shared rules (src/lib/groupAgent.ts)
   and writes the resulting breakdowns, job cards and incidents to Supabase. Messages from groups
   that are not marked are dropped without being stored. In demo mode (no Supabase) the same rules
   run in the browser instead (src/lib/groupsDemo.ts) and the server only relays Whapi. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { TABLES, toRow } from '../../src/data/schema';
import type { Db } from '../../src/data/types';
import { REPLY_WINDOW, apply, decide, findTruck, isOwnReply, replyText, type GroupMsg, type Op, type Outcome } from '../../src/lib/groupAgent';
import { RECORDING, REPORT_HELP, classify, reportCommand, type Kind, type ReportCmd } from '../../src/lib/groupAgentRules';
import { buildXlsx } from '../../src/lib/xlsx';
import { answer } from '../fleet-chat/intents';
import { bookFor, type FileReq } from '../fleet-chat/reports';
import { invalidate, supabaseAdmin, workspace } from '../fleet-chat/data';
import { GROUPS_READ_ONLY, groupAllowed, messageText, pdfOf, sendDocument, sendText, type WhapiMessage } from './whapi';
import { expenseNote, expenseOf, fleetPlates, paymentExpense, saveExpenses } from './expense';
import { pdfMessage } from './pdf';

export type { GroupMsg, Outcome } from '../../src/lib/groupAgent';
export type { Kind } from '../../src/lib/groupAgentRules';

const iso = (t: number) => new Date(t).toISOString();

/** Makes the writes the agent listed, in order. */
async function run(sb: SupabaseClient, ops: Op[]) {
  for (const o of ops) {
    if (o.op === 'vehicle') {
      const { error } = await sb.from(TABLES.vehicles.table).update({ status: o.status }).eq('id', o.id);
      if (error) throw new Error('vehicles: ' + error.message);
      continue;
    }
    const q = sb.from(TABLES[o.key].table);
    const { error } = await (o.op === 'insert' ? q.insert(toRow(o.key, o.rec)) : q.upsert(toRow(o.key, o.rec)));
    if (error) throw new Error(TABLES[o.key].table + ': ' + error.message);
  }
}

export const fromWhapi = (m: WhapiMessage): GroupMsg | null => {
  const jid = String(m.chat_id || '');
  // a PDF (receipt, invoice) is kept even without a caption: its text is read from the file
  const pdf = pdfOf(m);
  const caption = messageText(m);
  const text = pdf ? [caption, '📄 ' + pdf.name].filter(Boolean).join('\n') : caption;
  if (!jid.endsWith('@g.us') || !groupAllowed(jid) || !text || !m.id || isOwnReply(text)) return null;
  return { id: String(m.id), jid, group: String(m.chat_name || ''), sender: String(m.from || ''), senderName: String(m.from_name || ''), text, t: (m.timestamp || Date.now() / 1000) * 1000, ...(pdf ? { doc: { ...pdf, caption } } : {}) };
};

export interface IngestResult { mode: 'demo' | 'supabase'; received: number; marked: number; processed: number; recorded: number; review: number }
interface Ctx { sb: SupabaseClient; db: Db }

/** The workspace the agent writes to (Supabase only). */
async function context(origin?: string): Promise<Ctx | null> {
  if (!supabaseAdmin()) return null;
  const w = await workspace(origin);
  return w.mode === 'supabase' && w.sb ? { sb: w.sb, db: w.db } : null;
}

/** Answers in the group (as a reply to the message) when the outcome calls for it, and says what
    happened (sent | failed: … | not sent: …; '' when no answer is due). Never throws. */
export async function replyInGroup(m: GroupMsg, out: Outcome, anyAge = false): Promise<string> {
  const body = replyText(out);
  if (!body) return '';
  if (GROUPS_READ_ONLY) return 'not sent: read only';
  if (!anyAge && Date.now() - m.t > REPLY_WINDOW) return 'not sent: older than 30 min when read';
  try { await sendText(m.jid, body, m.id); return 'sent'; } catch (e) { console.error('group-agent reply', m.id, e); return 'failed: ' + (e as Error).message; }
}

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Answers a report request in the group: the same summary and Excel file as the WhatsApp assistant,
    always for its default period (the latest day in the FCL data), whatever day was asked for.
    Says what happened (sent | failed: …). Never throws. */
export async function sendGroupReport(jid: string, quoted: string, cmd: ReportCmd, originUrl?: string): Promise<string> {
  if (GROUPS_READ_ONLY) return 'not sent: read only';
  try {
    if (cmd.intent === 'help') { await sendText(jid, REPORT_HELP, quoted); return 'sent'; }
    const w = await workspace(originUrl);
    const r = await answer({ w, role: 'ops', phone: 'WhatsApp group', origin: originUrl || '' }, cmd.intent, { ...(cmd.plate ? { vehicle_plate: cmd.plate } : {}), incoming_message: cmd.text || '' });
    await sendText(jid, '📊 *FCL Fleet* · ' + r.message, quoted);
    if (r.type === 'file' && r.file?.req && w.F) {
      const b = await bookFor(w, r.file.req as FileReq);
      try { await sendDocument(jid, buildXlsx(b.sheets), b.file, XLSX); } catch (e) { return 'summary sent; Excel failed: ' + (e as Error).message; }
    }
    return 'sent';
  } catch (e) {
    console.error('group-agent report', cmd.intent, e);
    return 'failed: ' + (e as Error).message;
  }
}

/** Decides and writes one message. A failed write drops the cached workspace (it already holds the
    change) and, for the agent, leaves the message for review. */
async function handle(c: Ctx, m: GroupMsg, by?: { kind: Kind; plate: string }): Promise<Outcome> {
  const ops: Op[] = [];
  try {
    let out: Outcome;
    if (by) {
      const v = findTruck(c.db, by.plate);
      if (!v) throw new Error('Truck ' + by.plate + ' is not in the fleet');
      out = apply(c.db, m, by.kind, v, ops);
    } else out = decide(c.db, m, ops);
    await run(c.sb, ops);
    return out;
  } catch (e) {
    console.error('group-agent', m.id, e);
    if (ops.length) invalidate();
    if (by) throw e;
    return { kind: classify(m.text)?.kind || 'other', status: 'review', plates: [], records: [], note: 'Not recorded: ' + (e as Error).message };
  }
}

/** Stores and processes the messages that come from marked groups. Each message is handled once:
    it is claimed by inserting its row first, so a webhook retry or a second pull skips it. */
export async function ingest(msgs: GroupMsg[], originUrl?: string): Promise<IngestResult> {
  const res: IngestResult = { mode: 'supabase', received: msgs.length, marked: 0, processed: 0, recorded: 0, review: 0 };
  if (!msgs.length) return res;
  const sb = supabaseAdmin();
  if (!sb) return { ...res, mode: 'demo' };
  const { data: groups, error } = await sb.from('wa_groups').select('jid,name,reply').eq('marked', true);
  if (error) throw new Error('wa_groups: ' + error.message);
  const marked = new Map((groups || []).map((g) => [g.jid as string, g.name as string]));
  const replies = new Set((groups || []).filter((g) => g.reply !== false).map((g) => g.jid as string));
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

  const rows: Record<string, unknown>[] = [];
  const fleet = fleetPlates(c.db);
  const row = (m: GroupMsg, out: Outcome, reply: string) => ({ reply, id: m.id, group_jid: m.jid, group_name: m.group, sender: m.sender, sender_name: m.senderName, text: m.text.slice(0, 4000), sent_at: iso(m.t), kind: out.kind, status: out.status, plates: out.plates, records: out.records, note: out.note, processed_at: new Date().toISOString() });
  for (const m of todo) {
    const cmd = reportCommand(m.text);
    let out: Outcome, rep: string;
    if (cmd) {
      out = { kind: 'report', status: 'noted', plates: cmd.plate ? [cmd.plate] : [], records: [], note: cmd.name + (cmd.intent === 'help' ? '' : ' report') + ' asked' };
      rep = !replies.has(m.jid) ? 'replies off' : Date.now() - m.t > REPLY_WINDOW ? 'not sent: older than 30 min when read' : await sendGroupReport(m.jid, m.id, cmd, originUrl);
    } else if (m.doc) {
      // a PDF: the caption is read like any message (a breakdown, a job); the money comes from the file
      const cap = m.doc.caption;
      out = cap ? await handle(c, { ...m, text: cap }) : { kind: 'money', status: 'noted', plates: [], records: [], note: '' };
      const p = await pdfMessage(sb, m, fleet);
      if (p.rc) await saveExpenses(sb, [p.rc]);
      const plates = [...new Set([...out.plates, ...(p.rc?.lines.map((l) => l.plate).filter(Boolean) || [])])];
      const unsure = p.failed || (!!p.rc && !p.rc.checked);
      out = { ...out, kind: out.records.length ? out.kind : 'money', plates, note: [out.note, p.note].filter(Boolean).join(' · '), status: out.records.length ? out.status : unsure ? 'review' : 'noted' };
      rep = '';
    } else {
      out = await handle(c, m);
      // FCL rule: money posted in the group goes onto the truck's file as an expense, no approval
      // a fuel request saved from the message is its cost already (Fuel page): not saved twice as an expense
      const rc = out.records.some((r) => r.type === 'fuel') ? null : expenseOf(m, fleet) || await paymentExpense(sb, m, fleet);
      // saved at once, so a payment later in the same batch sees the request it pays
      if (rc) {
        await saveExpenses(sb, [rc]);
        const plates = [...new Set([...out.plates, ...rc.lines.map((l) => l.plate).filter(Boolean)])];
        // a cost with nothing else in it is read as money, not "nothing to read"
        out = { ...out, plates, kind: out.kind === 'other' || out.kind === 'update' ? 'money' : out.kind, status: out.status === 'skipped' ? 'noted' : out.status, note: [out.kind === 'update' ? '' : out.note, expenseNote(rc)].filter(Boolean).join(' · ') };
      }
      rep = replies.has(m.jid) ? await replyInGroup(m, out) : replyText(out) ? 'replies off' : '';
    }
    // a message that changed a record is written at once; the rest in one go at the end
    if (out.records.length) {
      const { error: e3 } = await sb.from('wa_messages').upsert(row(m, out, rep));
      if (e3) console.error('wa_messages', m.id, e3.message);
    } else rows.push(row(m, out, rep));
    res.processed++;
    if (out.records.length) res.recorded++;
    if (out.status === 'review') res.review++;
  }
  for (let i = 0; i < rows.length; i += 500) {
    const { error: e4 } = await sb.from('wa_messages').upsert(rows.slice(i, i + 500));
    if (e4) throw new Error('wa_messages: ' + e4.message);
  }
  const last: Record<string, number> = {};
  todo.forEach((m) => { last[m.jid] = Math.max(last[m.jid] || 0, m.t); });
  for (const [jid, t] of Object.entries(last)) {
    await sb.from('wa_groups').update({ last_message_at: iso(t) }).eq('jid', jid).lt('last_message_at', iso(t));
    await sb.from('wa_groups').update({ last_message_at: iso(t) }).eq('jid', jid).is('last_message_at', null);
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
  let reply: string = row.reply || '';
  if (action === 'dismiss') {
    out = { kind: row.kind, status: 'dismissed', plates: row.plates || [], records: row.records || [], note: 'Dismissed by ' + who };
  } else {
    if (!RECORDING.includes(action)) throw new Error('Cannot record a message as "' + action + '"');
    out = await handle(c, m, { kind: action, plate });
    const { data: grp } = await c.sb.from('wa_groups').select('reply').eq('jid', m.jid).maybeSingle();
    reply = grp?.reply !== false ? await replyInGroup(m, out, true) : 'replies off';
    out.note = (out.note ? out.note + ' · ' : '') + 'by ' + who;
    invalidate();
  }
  const { error: e2 } = await c.sb.from('wa_messages').update({ kind: out.kind, status: out.status, plates: out.plates, records: out.records, note: out.note, reply, processed_at: new Date().toISOString() }).eq('id', msgId);
  if (e2) throw new Error('wa_messages: ' + e2.message);
  return out;
}
