/* The group agent on the server (Supabase mode): stores each new message from a marked group
   (wa_groups.marked) in wa_messages, decides what it is with the shared rules (src/lib/groupAgent.ts)
   and writes the resulting breakdowns, job cards and incidents to Supabase. Messages from groups
   that are not marked are dropped without being stored. In demo mode (no Supabase) the same rules
   run in the browser instead (src/lib/groupsDemo.ts) and the server only relays Whapi.
   In the groups ticked in the app ("WhatsApp bot replies", src/lib/waBot.ts) the bot also answers: report requests (summary + Excel),
   and questions about the fleet, from all the live data, the way the WhatsApp assistant does
   (fleet-chat/ask). Every other group is only read. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { TABLES, toRow } from '../../src/data/schema';
import type { Db } from '../../src/data/types';
import { REPLY_WINDOW, apply, decide, findTruck, isOwnReply, needsTruck, replyText, type GroupMsg, type Op, type Outcome } from '../../src/lib/groupAgent';
import { RECORDING, REPORT_HELP, classify, reportCommand, type Kind, type RecRef, type ReportCmd } from '../../src/lib/groupAgentRules';
import { buildXlsx } from '../../src/lib/xlsx';
import { aiConfigured } from '../fleet-chat/ask';
import { answer } from '../fleet-chat/intents';
import { bookFor, type FileReq } from '../fleet-chat/reports';
import { invalidate, supabaseAdmin, workspace } from '../fleet-chat/data';
import { canPost, getMessage, groupAllowed, messageText, pdfOf, sendDocument, sendImage, sendLocation, sendText, type WhapiMessage } from './whapi';
import { mapPreview, mapSnapshot, placeOf, withoutMapLinks, type TruckMap } from '../fleet-chat/mapImage';
import { botSettings } from './botSettings';
import type { BotSettings } from '../../src/lib/waBot';
import type { Receipt } from '../../src/lib/receiptTypes';
import { expenseNote, expenseOf, fleetPlates, paymentExpense, review, saveExpenses } from './expense';
import { pdfMessage, type PdfResult } from './pdf';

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
  const q = m.context?.quoted_id ? { id: String(m.context.quoted_id), text: String(m.context.quoted_content?.body || m.context.quoted_content?.caption || '') } : null;
  return { id: String(m.id), jid, group: String(m.chat_name || ''), sender: String(m.from || ''), senderName: String(m.from_name || ''), text, t: (m.timestamp || Date.now() / 1000) * 1000, ...(m.from_me ? { fromMe: true } : {}), ...(pdf ? { doc: { ...pdf, caption } } : {}), ...(q ? { quoted: q } : {}) };
};

export interface IngestResult { mode: 'demo' | 'supabase'; received: number; marked: number; processed: number; recorded: number; review: number; /** Messages that gave an expense or receipt. */ money?: number; /** Messages that could not be finished: tried again by the 10-minute job (originals.ts). */ failed: { id: string; error: string }[] }
/** take: the caller has claimed the messages (wa_originals). quiet: nothing is posted in the group (a second try).
    careful: a message over a day old opens or closes no record by itself. files: the PDFs, by message id. */
export interface IngestOpts { take?: boolean; quiet?: boolean; careful?: boolean; files?: Map<string, Uint8Array> }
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
  if (!(await canPost(m.jid))) return 'not sent: read only';
  if (!anyAge && Date.now() - m.t > REPLY_WINDOW) return 'not sent: older than 30 min when read';
  try { await sendText(m.jid, body, m.id); return 'sent'; } catch (e) { console.error('group-agent reply', m.id, e); return 'failed: ' + (e as Error).message; }
}

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Answers a report request in the group: the same summary and Excel file as the WhatsApp assistant,
    for the day or period the message names (yesterday when it names none).
    Says what happened (sent | failed: …). Never throws. */
export async function sendGroupReport(jid: string, quoted: string, cmd: ReportCmd, originUrl?: string): Promise<string> {
  if (!(await canPost(jid))) return 'not sent: read only';
  try {
    if (cmd.intent === 'help') { await sendText(jid, REPORT_HELP, quoted); return 'sent'; }
    const w = await workspace(originUrl);
    const r = await answer({ w, role: 'manager', phone: 'WhatsApp group', origin: originUrl || '' }, cmd.intent, { ...(cmd.plate ? { vehicle_plate: cmd.plate } : {}), incoming_message: cmd.text || '' });
    const said = await sendAnswer(jid, '📊 *FCL Fleet* · ' + r.message, r.map, quoted);
    if (r.type === 'file' && r.file?.req && w.F) {
      const b = await bookFor(w, r.file.req as FileReq);
      try { await sendDocument(jid, buildXlsx(b.sheets), b.file, XLSX); } catch (e) { return 'summary sent; Excel failed: ' + (e as Error).message; }
    }
    return said;
  } catch (e) {
    console.error('group-agent report', cmd.intent, e);
    return 'failed: ' + (e as Error).message;
  }
}

/** Sends an answer. About one truck, it goes as one message with the truck's picture: a location whose
    preview is the truck and its trail on the map (tapping it opens the location) and the answer as its
    text, without Maps links. If that cannot be sent, the full picture with the answer as its caption;
    if that fails too, the text alone. Says what was sent. */
async function sendAnswer(jid: string, text: string, map: TruckMap | undefined, quoted?: string): Promise<string> {
  if (!map) { await sendText(jid, text, quoted); return 'sent'; }
  const body = withoutMapLinks(text);
  try {
    await sendLocation(jid, { latitude: map.lat, longitude: map.lng, ...placeOf(map), comment: body, preview: await mapPreview(map) }, quoted);
    return 'sent';
  } catch (e) { console.error('group-agent location', jid, e); }
  try {
    const pic = await mapSnapshot(map);
    if (pic) { await sendImage(jid, pic.data, pic.mime, body, quoted); return 'sent; as a picture'; }
  } catch (e) { console.error('group-agent picture', jid, e); }
  await sendText(jid, text, quoted);
  return 'sent; without the map';
}

/* ---------------- questions to the bot in a reply group ---------------- */

/** "bot …", "fcl …", "FCL Fleet, …", "assistant …", "/ask …", "#ask …" at the start of a message. */
const BOT_CALL = /^\s*(?:@?(?:fcl\s*fleet|fcl|fleet\s*bot|bot|assistant)\b[\s,:.\-]*|[/#!]\s*ask\b\s*)/i;
const Q_START = /^\s*(?:where|which|who|whose|what|when|how|why|is|are|was|were|does|do|did|has|have|can|could|any|list|show|give|send|tell|check|status|update|nipe|niambie|naomba|iko|yuko|ziko|wapi|ngapi|gani|lini|je|vipi)\b/i;
const FLEET_WORD = /\b(?:trucks?|gari|magari|lori|fleet|trips?|safari|borders?|mpaka(?:ni)?|yard|break ?downs?|drivers?|dereva|madereva|location|position|moving|overdue|speed|fuel|mafuta|lpo|job ?cards?|tunduma|nakonde|kasumbalesa|sakania|customers?|cargo|mzigo|loaded|offload\w*|km|insurance|alerts?|workshop)\b/i;

/** Does the message name a fleet truck ("T 939 EQK", "T939", "939")? */
function namesTruck(text: string, fleet: Set<string>) {
  if (/\b[Tt]\s?\d{3}\s?[A-Za-z]{3}\b/.test(text)) return true;
  const nums = text.match(/(?<![\d,.])\d{3}(?![\d]|[,.]\d)/g) || [];
  return nums.some((n) => [...fleet].some((p) => p.replace(/\D/g, '') === n));
}

/** Whether a group message asks the bot something, and the question without "bot …" / "@<number>".
    Null when the bot should stay quiet (the reply mode chosen in the app decides how much it answers). */
export function botQuestion(text: string, fleet: Set<string>, bs: Pick<BotSettings, 'mode' | 'number'>): string | null {
  const t = text.trim();
  if (!t || t.length > 800 || reportCommand(t)) return null;
  const bot = bs.number;
  const addressed = BOT_CALL.test(t) || (!!bot && t.includes('@' + bot));
  const rest = t.replace(BOT_CALL, '');
  const q = (bot ? rest.split('@' + bot).join('') : rest).trim() || t;
  if (addressed) return q;
  // without the AI a question would only get the fleet status: answered when asked by name only
  const mode = bs.mode;
  if (mode === 'mention' || !aiConfigured()) return null;
  // every message: anything with words in it ("hi" too), not a lone emoji or sticker caption
  if (mode === 'all') return /\p{L}{2,}/u.test(t) || t.includes('?') ? q : null;
  const question = /\?\s*$/.test(t) || Q_START.test(t);
  return question && (FLEET_WORD.test(t) || namesTruck(t, fleet)) ? q : null;
}

/** Answers a question in the group from all the live data, as a reply to the message.
    Says what happened (sent | failed: … | not sent: …). Never throws. */
async function answerInGroup(sb: SupabaseClient, m: GroupMsg, question: string, originUrl?: string): Promise<string> {
  if (!(await canPost(m.jid))) return 'not sent: read only';
  if (Date.now() - m.t > REPLY_WINDOW) return 'not sent: older than 30 min when read';
  try {
    // the group's last messages, so "and 939?" or "is it fixed?" can be followed
    const { data } = await sb.from('wa_messages').select('sender,sender_name,text,sent_at').eq('group_jid', m.jid).lt('sent_at', iso(m.t)).order('sent_at', { ascending: false }).limit(12);
    const recent = (data || []).reverse().map((r) => ({ who: String(r.sender_name || r.sender || ''), text: String(r.text || ''), t: Date.parse(r.sent_at as string) }));
    const w = await workspace(originUrl);
    // a group the bot is set to answer in gets everything, finance included (no role checks)
    const r = await answer({ w, role: 'manager', phone: 'WhatsApp group', origin: originUrl || '' }, 'ask_fleet', { incoming_message: question, group_context: { name: m.group, sender: m.senderName, recent } });
    return await sendAnswer(m.jid, '🤖 *FCL Fleet* · ' + r.message, r.map, m.id);
  } catch (e) {
    console.error('group-agent answer', m.id, e);
    return 'failed: ' + (e as Error).message;
  }
}

/** For a message that would be recorded but names no truck ("Fundi wamefika", "Sorted") and answers
    another message: the text of that message (from Whapi, else as stored). Guessing from the sender's
    earlier messages was tried on the stored messages and picked the wrong truck too often. */
async function contextFor(c: Ctx, m: GroupMsg): Promise<string | undefined> {
  if (!m.quoted || !needsTruck(c.db, m.text)) return undefined;
  if (m.quoted.text) return m.quoted.text;
  const { data } = await c.sb.from('wa_messages').select('text').eq('id', m.quoted.id).maybeSingle();
  return (data?.text as string) || undefined;
}

/** Decides and writes one message. A failed write drops the cached workspace (it already holds the
    change) and, for the agent, leaves the message for review. */
async function handle(c: Ctx, m: GroupMsg, by?: { kind: Kind; plate: string }, errs?: string[]): Promise<Outcome> {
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
    errs?.push((e as Error).message);
    return { kind: classify(m.text)?.kind || 'other', status: 'review', plates: [], records: [], note: 'Not recorded: ' + (e as Error).message };
  }
}

/** The records this message already made or was added to: a try cut off half-way has written some. */
export function madeFrom(db: Db, m: GroupMsg): RecRef[] {
  const at = iso(m.t), who = m.senderName || m.sender;
  const from = (x: unknown) => {
    const r = x as { wa?: { msg?: string }; waUpdates?: { at: string; sender: string }[] };
    return r.wa?.msg === m.id || !!r.waUpdates?.some((u) => u.at === at && u.sender === who);
  };
  const pick = (type: RecRef['type'], xs: unknown[] | undefined) => (xs || []).filter(from).map((x) => ({ type, id: String((x as { id: string }).id) }));
  return [...pick('breakdown', db.breakdowns), ...pick('jobCard', db.jobCards), ...pick('incident', db.incidents), ...pick('fuel', db.lpos)];
}

const LATE = 24 * 36e5;
/** A message read more than a day late that would open or close a record: GPS and newer messages know better by
    now ("sorted" from last week would close today's breakdown), so a person decides. Tried on a copy. */
function tooLate(db: Db, m: GroupMsg): Outcome | null {
  if (Date.now() - m.t < LATE) return null;
  const copy = { ...db, audit: [], notifications: [], ...structuredClone({ vehicles: db.vehicles, breakdowns: db.breakdowns, jobCards: db.jobCards, incidents: db.incidents, lpos: db.lpos }) } as Db;
  const ops: Op[] = [], out = decide(copy, m, ops);
  if (!ops.some((o) => o.op === 'vehicle' || ['breakdowns', 'jobCards', 'incidents'].includes(o.key))) return null;
  return { kind: out.kind, status: 'review', plates: out.plates, records: [], note: 'Read late, so not recorded automatically: record it by hand if it still matters' };
}

/** What one message says, apart from its money. On a second try, what the first one made stays. */
async function firstPart(c: Ctx, m: GroupMsg, o: IngestOpts, prev: Row | undefined, errs: string[]): Promise<Outcome> {
  if (o.take) {
    if (prev?.processed_at && prev.records?.length) return { kind: prev.kind, status: prev.status, plates: prev.plates || [], records: prev.records, note: String(prev.note || '').split(' · ').filter((x) => !/^(?:PDF |Not finished)/.test(x)).join(' · ') };
    const made = madeFrom(c.db, m);
    if (made.length) return { kind: classify(m.text)?.kind || 'other', status: 'review', plates: [], records: made, note: 'Recorded, then interrupted: check nothing is missing' };
    const late = o.careful ? tooLate(c.db, m) : null;
    if (late) return late;
  }
  return handle(c, m, undefined, errs);
}
type Row = Outcome & { id: string; processed_at: string | null };

/** The message's outcome with what its PDF gave: an expense, documents (a record each), or a note. */
function withPdf(out: Outcome, p: PdfResult): Outcome {
  const plates = [...new Set([...out.plates, ...(p.rc?.lines.map((l) => l.plate).filter(Boolean) || []), ...p.docs.map((x) => x.owner)])];
  const unsure = p.failed || (!!p.rc && !p.rc.checked);
  // a document kept on the trucks it names is a record of its own (the register row per plate)
  const docRefs = p.docs.map((x) => ({ type: 'document' as const, id: x.id }));
  const records = [...out.records.filter((r) => !docRefs.some((d) => d.id === r.id)), ...docRefs];
  const made = out.records.filter((r) => r.type !== 'document').length > 0;
  return { ...out, kind: made ? out.kind : docRefs.length ? 'docs' : 'money', plates, records, note: [out.note, p.note].filter(Boolean).join(' · '), status: made ? out.status : docRefs.length ? 'recorded' : unsure ? 'review' : 'noted' };
}

/** PDF messages read before the app could read scans and documents ("no amount in it", "not read"): */
const REREAD = /no amount in it|\.pdf not read:|amount not read/i;

/** Reads the PDFs of older messages again (the file fetched from Whapi again), oldest first, for up to
    `budgetMs`. Used once after the PDF reading got better; a message is only re-read while its note still
    says the PDF was not read, so running it again changes nothing. */
export async function rereadPdfs(days: number, budgetMs = 35_000, originUrl?: string): Promise<{ done: number; left: number; notes: string[] }> {
  const start = Date.now();
  const sb = supabaseAdmin();
  if (!sb) throw new Error('Supabase is not connected');
  const since = iso(Date.now() - Math.min(90, Math.max(1, days)) * 864e5);
  const { data, error } = await sb.from('wa_messages').select('*').like('text', '%📄%').gte('sent_at', since).order('sent_at').limit(500);
  if (error) throw new Error('wa_messages: ' + error.message);
  const todo = (data || []).filter((r) => REREAD.test(String(r.note || '')));
  if (!todo.length) return { done: 0, left: 0, notes: [] };
  const c = await context(originUrl);
  if (!c) throw new Error('Supabase is not connected');
  const fleet = fleetPlates(c.db);
  const notes: string[] = [];
  let done = 0;
  for (const row of todo) {
    if (Date.now() - start > budgetMs) break;
    done++;
    let doc: ReturnType<typeof pdfOf> = null;
    // the file kept when it arrived (wa_originals), else WhatsApp's own copy (gone after 30 days)
    const { data: own } = await sb.from('wa_originals').select('file_key,payload').eq('id', row.id).eq('file_status', 'saved').maybeSingle();
    const blob = own?.file_key ? (await sb.storage.from('whatsapp').download(own.file_key)).data : null;
    const bytes = blob ? new Uint8Array(await blob.arrayBuffer()) : undefined;
    if (bytes) doc = pdfOf(own!.payload as WhapiMessage);
    else try { doc = pdfOf(await getMessage(row.id)); } catch (e) { notes.push(row.id + ': ' + (e as Error).message); }
    if (!doc) { await sb.from('wa_messages').update({ note: String(row.note).replace(REREAD, (x) => x + ' (the file is no longer on WhatsApp)') }).eq('id', row.id); continue; }
    const m: GroupMsg = { id: row.id, jid: row.group_jid, group: row.group_name, sender: row.sender, senderName: row.sender_name, text: row.text, t: Date.parse(row.sent_at), doc: { ...doc, caption: '' } };
    const p = await pdfMessage(sb, m, fleet, bytes);
    // a receipt saved before with no amount read is replaced by the new reading (never one a person checked)
    if (p.rc) { await sb.from('receipts').delete().eq('id', p.rc.id).eq('checked', false); await saveExpenses(sb, [p.rc]); }
    // the old words about the PDF give way to the new reading; what the caption gave stays
    const kept = String(row.note || '').split(' · ').filter((x) => !REREAD.test(x) && !/^PDF /.test(x)).join(' · ');
    const base: Outcome = { kind: row.kind, status: row.status, plates: row.plates || [], records: row.records || [], note: kept };
    const out = withPdf({ ...base, records: base.records, status: base.records.length ? base.status : 'noted' }, p);
    const { error: e2 } = await sb.from('wa_messages').update({ kind: out.kind, status: out.status, plates: out.plates, records: out.records, note: out.note, processed_at: new Date().toISOString() }).eq('id', row.id);
    if (e2) console.error('wa_messages', row.id, e2.message);
    notes.push(m.doc!.name + ': ' + p.note);
  }
  if (done) invalidate();
  return { done, left: todo.length - done, notes };
}

/** Stores and processes the messages that come from marked groups. Each message is handled once:
    it is claimed by inserting its row first, so a webhook retry or a second pull skips it. */
export async function ingest(msgs: GroupMsg[], originUrl?: string, o: IngestOpts = {}): Promise<IngestResult> {
  const res: IngestResult = { mode: 'supabase', received: msgs.length, marked: 0, processed: 0, recorded: 0, review: 0, money: 0, failed: [] };
  if (!msgs.length) return res;
  const sb = supabaseAdmin();
  if (!sb) return { ...res, mode: 'demo' };
  const { data: groups, error } = await sb.from('wa_groups').select('jid,name,reply').eq('marked', true);
  if (error) throw new Error('wa_groups: ' + error.message);
  const marked = new Map((groups || []).map((g) => [g.jid as string, g.name as string]));
  // the bot answers only in the groups ticked in the app ("WhatsApp bot replies"); the rest are only read
  const bs = await botSettings();
  // (the card is the only switch: the older per-group "reply" column, off in every group since the
  // read-only rule and not shown in the app, no longer counts)
  const replies = new Set((groups || []).filter((g) => bs.groups.includes(g.jid as string)).map((g) => g.jid as string));
  const mine = msgs.filter((m) => marked.has(m.jid)).map((m) => ({ ...m, group: marked.get(m.jid) || m.group }));
  res.marked = mine.length;
  if (!mine.length) return res;

  // a message the caller claimed is processed whatever its row says; the row tells what an earlier try made
  const prev = new Map<string, Row>();
  if (o.take) for (let i = 0; i < mine.length; i += 100) {
    const { data, error: e } = await sb.from('wa_messages').select('id,kind,status,plates,records,note,processed_at').in('id', mine.slice(i, i + 100).map((m) => m.id));
    if (e) throw new Error('wa_messages: ' + e.message);
    (data || []).forEach((x) => prev.set(x.id as string, x as unknown as Row));
  }
  const { data: claimed, error: e2 } = await sb.from('wa_messages')
    .upsert(mine.map((m) => ({ id: m.id, group_jid: m.jid, group_name: m.group, sender: m.sender, sender_name: m.senderName, text: m.text.slice(0, 4000), sent_at: iso(m.t), status: 'pending' })), { onConflict: 'id', ignoreDuplicates: true })
    .select('id');
  if (e2) throw new Error('wa_messages: ' + e2.message);
  const mineIds = new Set((o.take ? mine : claimed || []).map((r) => r.id as string));
  // a message left half-done (the function stopped mid-batch) is taken up again after 5 minutes
  const { data: stuck } = o.take ? { data: [] } : await sb.from('wa_messages').select('id').in('id', mine.map((m) => m.id).filter((id) => !mineIds.has(id))).eq('status', 'pending').lt('created_at', iso(Date.now() - 5 * 60e3));
  (stuck || []).forEach((r) => mineIds.add(r.id as string));
  const todo = mine.filter((m) => mineIds.has(m.id)).sort((a, b) => a.t - b.t);
  if (!todo.length) return res;
  const c = await context(originUrl);
  if (!c) return { ...res, mode: 'demo' };

  const rows: Record<string, unknown>[] = [];
  const fleet = fleetPlates(c.db);
  const row = (m: GroupMsg, out: Outcome, reply: string) => ({ reply, id: m.id, group_jid: m.jid, group_name: m.group, sender: m.sender, sender_name: m.senderName, text: m.text.slice(0, 4000), sent_at: iso(m.t), kind: out.kind, status: out.status, plates: out.plates, records: out.records, note: out.note, processed_at: new Date().toISOString() });
  // an empty receipt (amount not read) from an earlier try gives way to the new reading, never one a person checked
  const saveNew = async (rc: Receipt) => {
    if (o.take) await sb.from('receipts').delete().eq('id', rc.id).eq('checked', false).eq('data->>total', '0');
    await saveExpenses(sb, [rc]);
  };
  for (const m of todo) {
    const cmd = reportCommand(m.text), errs: string[] = [];
    let out: Outcome = { kind: 'other', status: 'review', plates: [], records: [], note: '' }, rep = '';
    try {
      if (cmd) {
        out = { kind: 'report', status: 'noted', plates: cmd.plate ? [cmd.plate] : [], records: [], note: cmd.name + (cmd.intent === 'help' ? '' : ' report') + ' asked' };
        rep = !replies.has(m.jid) ? 'replies off' : o.quiet ? 'not sent: read again later' : Date.now() - m.t > REPLY_WINDOW ? 'not sent: older than 30 min when read' : await sendGroupReport(m.jid, m.id, cmd, originUrl);
      } else if (m.doc) {
        // a PDF: the caption is read like any message (a breakdown, a job); the money comes from the file
        const cap = m.doc.caption;
        out = cap || prev.get(m.id)?.records?.length ? await firstPart(c, { ...m, text: cap, context: await contextFor(c, { ...m, text: cap }) }, o, prev.get(m.id), errs) : { kind: 'money', status: 'noted', plates: [], records: [], note: '' };
        const p = await pdfMessage(sb, m, fleet, o.files?.get(m.id));
        if (p.rc) { await saveNew(p.rc); res.money!++; }
        if (p.failed || p.unread) errs.push(p.failed ? p.note : 'the PDF could not be read by Gemini');
        out = withPdf(out, p);
        rep = '';
      } else {
        out = await firstPart(c, { ...m, context: await contextFor(c, m) }, o, prev.get(m.id), errs);
        // money posted in the group goes onto the truck's file as an expense, approved unless it is flagged
        // a fuel request saved from the message is its cost already (Fuel page): not saved twice as an expense
        const read = out.records.some((r) => r.type === 'fuel') ? null : expenseOf(m, fleet) || await paymentExpense(sb, m, fleet);
        const rc = read && await review(sb, read, fleet);
        // saved at once, so a payment later in the same batch sees the request it pays
        if (rc) {
          await saveNew(rc);
          res.money!++;
          const plates = [...new Set([...out.plates, ...rc.lines.map((l) => l.plate).filter(Boolean)])];
          // a cost with nothing else in it is read as money, not "nothing to read"
          out = { ...out, plates, kind: out.kind === 'other' || out.kind === 'update' ? 'money' : out.kind, status: !rc.checked && !out.records.length ? 'review' : out.status === 'skipped' ? 'noted' : out.status, note: [out.kind === 'update' ? '' : out.note, expenseNote(rc)].filter(Boolean).join(' · ') };
        }
        rep = replies.has(m.jid) && !o.quiet ? await replyInGroup(m, out) : replyText(out) ? (o.quiet ? 'not sent: read again later' : 'replies off') : '';
        // nothing else to say, in a group the bot may answer in: a question to the bot gets its answer
        // never a message from the bot's own number: answering it could start a loop
        const q = !rep && !o.quiet && !m.fromMe && replies.has(m.jid) ? botQuestion(m.text, fleet, bs) : null;
        if (q) {
          rep = await answerInGroup(sb, m, q, originUrl);
          if (rep.startsWith('sent') && !out.records.length) out = { ...out, kind: 'report', status: 'noted', note: [out.note, 'Question answered by the bot'].filter(Boolean).join(' · ') };
        }
      }
    } catch (e) {
      console.error('group-agent', m.id, e);
      errs.push((e as Error).message);
      out = { ...out, status: out.records.length ? out.status : 'review', note: [out.note, 'Not finished: ' + (e as Error).message].filter(Boolean).join(' · ') };
    }
    // a message that changed a record is written at once; the rest in one go at the end
    if (out.records.length) {
      const { error: e3 } = await sb.from('wa_messages').upsert(row(m, out, rep));
      if (e3) { console.error('wa_messages', m.id, e3.message); errs.push('wa_messages: ' + e3.message); }
    } else rows.push(row(m, out, rep));
    if (errs.length) res.failed.push({ id: m.id, error: errs.join('; ') });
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
    reply = await replyInGroup(m, out, true); // posts only where the bot card allows
    out.note = (out.note ? out.note + ' · ' : '') + 'by ' + who;
    invalidate();
  }
  const { error: e2 } = await c.sb.from('wa_messages').update({ kind: out.kind, status: out.status, plates: out.plates, records: out.records, note: out.note, reply, processed_at: new Date().toISOString() }).eq('id', msgId);
  if (e2) throw new Error('wa_messages: ' + e2.message);
  return out;
}
