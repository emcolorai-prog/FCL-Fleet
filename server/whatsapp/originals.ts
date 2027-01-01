/* Keeps every message of the marked groups, and its file, exactly as it arrived, before anything is read from
   it (table wa_originals, private bucket "whatsapp"; supabase/migrations/0008_wa_originals.sql). Then:
   - receive()       stores the messages, fetches their files, and has the group agent process them
   - catchUp()       the 10-minute job: tries failed messages and files again, and once an hour compares each
                     group with WhatsApp to take in what never arrived (the site was down, a lost webhook)
   - processAgain()  staff ask for it: only messages nothing came of are processed, so nothing is made twice
   A message is claimed before it is processed (tries goes up by one, only if nobody else did), so two runs
   never work on the same one, and one that stops the server every time is given up after MAX_TRIES.
   Whapi keeps files for 30 days: a file not fetched by then is gone. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { isOwnReply } from '../../src/lib/groupAgent';
import { fromWhapi, ingest, type GroupMsg, type IngestResult } from './agent';
import { downloadMedia, groupAllowed, messagePage, messageText, pdfOf, whapiConfigured, type WhapiMessage } from './whapi';

export const BUCKET = 'whatsapp';
const MAX_FILE = 25 * 1024 * 1024, MAX_TRIES = 5, MAX_FILE_TRIES = 8;
/** A message being processed longer than this was cut off: functions stop after 60 s. */
const STALE = 5 * 60e3;
const CHECK = 'wa_check', CHECK_EVERY = 55 * 60e3;
/** The groups are read since this day. */
const READ_FROM = Date.parse('2026-12-11T00:00:00Z');
const DAY = 864e5;
/** Gemini may take 40 s over a PDF: one is started only this early in a run of at most 60 s. */
const PDF_START = 15e3;
const iso = (t: number) => new Date(t).toISOString();
/** Wait before the next try: 10 min, 20, 40… at most 12 h. */
const later = (tries: number) => iso(Date.now() + Math.min(12 * 36e5, 10 * 60e3 * 2 ** Math.max(0, tries - 1)) - 60e3);
const noTable = (e: { code?: string } | null) => !!e && (e.code === 'PGRST205' || e.code === '42P01');

export type Source = 'webhook' | 'read' | 'check';
export interface Original {
  id: string; group_jid: string; group_name: string; sent_at: string; payload: WhapiMessage;
  file_status: string; file_key: string | null; file_name: string; file_type: string; file_tries: number; status: string; tries: number;
}
const COLS = 'id,group_jid,group_name,sent_at,payload,file_status,file_key,file_name,file_type,file_tries,status,tries';

interface Media { id: string; link: string; mime: string; name: string; size: number }
/** The file of a message, whatever its type: Whapi puts it under the type's name (image, document, voice…). */
export function mediaOf(m: WhapiMessage): Media | null {
  for (const v of Object.values(m as unknown as Record<string, unknown>)) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    const x = v as Record<string, unknown>;
    if (typeof x.mime_type !== 'string' || !(x.id || x.link)) continue;
    return { id: String(x.id || ''), link: String(x.link || ''), mime: x.mime_type.split(';')[0].trim(), name: String(x.file_name || x.filename || ''), size: Number(x.file_size) || 0 };
  }
  return null;
}
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'video/mp4': 'mp4' };
function keyOf(r: Original): string {
  const own = r.file_name.match(/\.([a-z0-9]{1,5})$/i)?.[1]?.toLowerCase();
  return r.sent_at.slice(0, 7) + '/' + r.id.replace(/[^A-Za-z0-9_-]/g, '_') + '.' + (own || EXT[r.file_type] || 'bin');
}

function rowOf(m: WhapiMessage, group: string, source: Source) {
  const f = mediaOf(m), big = !!f && f.size > MAX_FILE;
  return {
    id: String(m.id), group_jid: String(m.chat_id), group_name: group, sender_name: String(m.from_name || ''), sent_at: iso((m.timestamp || Date.now() / 1000) * 1000), type: String(m.type || ''),
    // Postgres cannot hold the null character
    payload: JSON.parse(JSON.stringify(m).replace(/\\u0000/g, '')) as WhapiMessage, source,
    file_status: !f ? 'none' : big ? 'too_big' : 'waiting', file_name: f?.name || '', file_type: f?.mime || '', file_size: f?.size || null,
    status: fromWhapi(m) ? 'new' : 'kept', tries: 0,
  };
}

/** Stores messages not stored before and returns those. Only marked groups; not the bot's own answers, and
    not reactions or group notices. Null when the table is not there yet (migration 0008). */
async function store(sb: SupabaseClient, raws: WhapiMessage[], marked: Map<string, string>, source: Source): Promise<Original[] | null> {
  const mine = new Map(raws.filter((m) => m.id && marked.has(String(m.chat_id)) && groupAllowed(String(m.chat_id)) && !/^(action|system)$/.test(String(m.type)) && !isOwnReply(messageText(m))).map((m) => [String(m.id), m]));
  const rows = [...mine.values()].map((m) => rowOf(m, marked.get(String(m.chat_id))!, source)), out: Original[] = [];
  for (let i = 0; i < rows.length; i += 100) {
    const part = rows.slice(i, i + 100);
    // processed before the originals were kept: nothing to do but keep the original and its file
    const { data: old, error: e1 } = await sb.from('wa_messages').select('id').in('id', part.map((r) => r.id)).neq('status', 'pending');
    if (e1) throw new Error('wa_messages: ' + e1.message);
    const done = new Set((old || []).map((r) => r.id as string));
    part.forEach((r) => { if (done.has(r.id)) r.status = 'done'; });
    // a message handled at once is claimed as it is stored
    const now = source === 'check' ? null : iso(Date.now());
    const { data, error } = await sb.from('wa_originals')
      .upsert(part.map((r) => (now && r.status === 'new' ? { ...r, status: 'working', tries: 1, claimed_at: now } : { ...r, claimed_at: null })), { onConflict: 'id', ignoreDuplicates: true }).select(COLS);
    if (noTable(error)) return null;
    if (error) throw new Error('wa_originals: ' + error.message);
    out.push(...((data || []) as unknown as Original[]));
  }
  return out;
}

/** Fetches the files of these messages into the bucket, three at a time, starting none after `until`.
    What fails stays "waiting" for the 10-minute job. Returns the PDFs, which are read next. */
async function keepFiles(sb: SupabaseClient, rows: Original[], until: number): Promise<Map<string, Uint8Array>> {
  const got = new Map<string, Uint8Array>();
  // PDFs first: processing needs them
  const queue = rows.filter((r) => r.file_status === 'waiting').sort((a, b) => Number(b.file_type === 'application/pdf') - Number(a.file_type === 'application/pdf'));
  const one = async (r: Original) => {
    const f = mediaOf(r.payload);
    if (!f) return;
    let set: Record<string, unknown>;
    try {
      const bytes = await downloadMedia(f, MAX_FILE, 15000);
      const key = keyOf(r);
      const { error } = await sb.storage.from(BUCKET).upload(key, bytes, { contentType: r.file_type || 'application/octet-stream', upsert: true });
      if (error) throw new Error('could not be stored: ' + error.message);
      if (pdfOf(r.payload)) got.set(r.id, bytes);
      set = { file_status: 'saved', file_key: key, file_size: bytes.length, file_error: '' };
    } catch (e) {
      const msg = (e as Error).message, tries = r.file_tries + 1;
      set = { file_status: /is over \d+ MB/.test(msg) ? 'too_big' : tries >= MAX_FILE_TRIES ? 'failed' : 'waiting', file_tries: tries, file_error: msg.slice(0, 300), file_next: later(tries) };
    }
    Object.assign(r, set);
    const { error } = await sb.from('wa_originals').update(set).eq('id', r.id);
    if (error) console.error('wa_originals file', r.id, error.message);
  };
  await Promise.all([0, 1, 2].map(async () => { while (Date.now() < until) { const r = queue.shift(); if (!r) return; await one(r); } }));
  return got;
}

/** The kept file of a message, or null. */
export async function keptFile(sb: SupabaseClient, r: Pick<Original, 'file_status' | 'file_key'>): Promise<Uint8Array | null> {
  if (r.file_status !== 'saved' || !r.file_key) return null;
  const { data, error } = await sb.storage.from(BUCKET).download(r.file_key);
  if (error) { console.error('whatsapp bucket', r.file_key, error.message); return null; }
  return new Uint8Array(await data.arrayBuffer());
}

/** Claims one message for this run; false when another run has it. */
async function claim(sb: SupabaseClient, r: Original, tries = r.tries + 1): Promise<boolean> {
  const { data, error } = await sb.from('wa_originals').update({ status: 'working', tries, claimed_at: iso(Date.now()) }).eq('id', r.id).eq('tries', r.tries).eq('status', r.status).select('id');
  if (error) throw new Error('wa_originals: ' + error.message);
  if (!data?.length) return false;
  r.tries = tries; r.status = 'working';
  return true;
}

/** Runs the group agent on claimed messages and keeps how it went. */
async function work(sb: SupabaseClient, rows: Original[], origin: string | undefined, o: { quiet?: boolean; careful?: boolean; until?: number; files?: Map<string, Uint8Array> }): Promise<IngestResult> {
  const files = o.files || new Map<string, Uint8Array>(), none: IngestResult = { mode: 'supabase', received: rows.length, marked: rows.length, processed: 0, recorded: 0, review: 0, failed: [] };
  if (!rows.length) return none;
  let res = none, all = '';
  try {
    const msgs: GroupMsg[] = [];
    for (const r of rows) {
      const m = fromWhapi(r.payload);
      if (!m) continue;
      if (m.doc && !files.has(r.id)) {
        if (r.file_status === 'waiting') (await keepFiles(sb, [r], o.until ?? Date.now() + 1000)).forEach((b, id) => files.set(id, b));
        if (!files.has(r.id)) { const b = await keptFile(sb, r); if (b) files.set(r.id, b); }
      }
      msgs.push({ ...m, group: r.group_name || m.group });
    }
    res = await ingest(msgs, origin, { take: true, quiet: o.quiet, careful: o.careful, files });
    if (res.mode === 'demo') all = 'the database could not be read';
  } catch (e) { console.error('whatsapp originals', e); all = (e as Error).message; }
  const why = new Map(res.failed.map((f) => [f.id, f.error]));
  const ok = rows.filter((r) => !all && !why.has(r.id)).map((r) => r.id), now = iso(Date.now());
  for (let i = 0; i < ok.length; i += 100) {
    const { error } = await sb.from('wa_originals').update({ status: 'done', error: '', processed_at: now }).in('id', ok.slice(i, i + 100));
    if (error) console.error('wa_originals', error.message);
  }
  for (const r of rows) {
    if (!all && !why.has(r.id)) continue;
    const { error } = await sb.from('wa_originals').update({ status: 'failed', error: (all || why.get(r.id)!).slice(0, 300), next_try: later(r.tries) }).eq('id', r.id);
    if (error) console.error('wa_originals', r.id, error.message);
  }
  return all ? { ...res, failed: rows.map((r) => ({ id: r.id, error: all })) } : res;
}

async function markedGroups(sb: SupabaseClient) {
  const { data, error } = await sb.from('wa_groups').select('jid,name,marked_at').eq('marked', true);
  if (error) throw new Error('wa_groups: ' + error.message);
  return (data || []) as { jid: string; name: string; marked_at: string | null }[];
}

/** New messages, from the webhook or "Read recent": kept first, then processed. Throws only when they could
    not be kept; a message that fails after that is tried again by the 10-minute job. */
export async function receive(sb: SupabaseClient, raws: WhapiMessage[], source: Source, origin?: string): Promise<IngestResult> {
  const start = Date.now(), marked = new Map((await markedGroups(sb)).map((g) => [g.jid, g.name]));
  const fresh = await store(sb, raws, marked, source);
  if (!fresh) return ingest(raws.map(fromWhapi).filter((m): m is GroupMsg => !!m), origin);
  const files = await keepFiles(sb, fresh.filter((r) => pdfOf(r.payload)), start + 10e3);
  const todo = fresh.filter((r) => r.status === 'working');
  const res = await work(sb, todo, origin, { files, until: start + 10e3 });
  // photos, voice notes…: nothing waits for them
  await keepFiles(sb, fresh.filter((r) => !pdfOf(r.payload)), start + 35e3);
  return { ...res, received: raws.length, marked: raws.filter((m) => marked.has(String(m.chat_id))).length };
}

/* ---------------- the 10-minute job ---------------- */

interface CheckState { at?: string; /** Per group: read up to here, and when it was last read to the end. */ groups?: Record<string, { upTo: string; done?: string }>; found?: number; foundAt?: string; error?: string }

/** Compares the groups with WhatsApp and keeps the messages that never arrived. A group is read a day back
    each time (a phone that was offline delivers late); the first time, since the groups are read. */
async function check(sb: SupabaseClient, until: number): Promise<{ found: number; error: string; groups: number }> {
  const { data } = await sb.from('workspace_settings').select('value').eq('key', CHECK).maybeSingle();
  const st = ((data?.value as CheckState) || {}), seen = st.groups || {}, list = await markedGroups(sb);
  const marked = new Map(list.map((g) => [g.jid, g.name]));
  const due = list.filter((g) => groupAllowed(g.jid) && !(Date.parse(seen[g.jid]?.done || '') > Date.now() - CHECK_EVERY)).sort((a, b) => (seen[a.jid]?.done || '').localeCompare(seen[b.jid]?.done || ''));
  let found = 0, error = '', groups = 0;
  for (const g of due) {
    if (Date.now() > until) break;
    const first = Math.max(READ_FROM, Date.now() - 30 * DAY, Date.parse(g.marked_at || '') || 0), s = seen[g.jid];
    // read to the end before: a day back from there; cut off: on from where it stopped
    const from = !s ? first : Math.max(first, Date.parse(s.upTo) - (s.done && s.done >= s.upTo ? DAY : 60e3)), began = Date.now();
    try {
      let upTo = from, whole = false;
      for (let offset = 0; Date.now() < until; offset += 100) {
        const page = await messagePage(g.jid, from / 1000, offset);
        const got = await store(sb, page, marked, 'check');
        if (!got) return { found, error: 'migration 0008 has not been run', groups };
        // the first time a group is compared, most of it is simply older than the originals
        if (s?.done) found += got.filter((r) => r.status !== 'done').length;
        page.forEach((m) => { upTo = Math.max(upTo, (m.timestamp || 0) * 1000); });
        if (page.length < 100) { whole = true; break; }
      }
      seen[g.jid] = whole ? { upTo: iso(began), done: iso(began) } : { upTo: iso(upTo), ...(s?.done ? { done: s.done } : {}) };
      groups++;
    } catch (e) { error = g.name + ': ' + (e as Error).message; console.error('whatsapp check', error); }
  }
  if (due.length) {
    const now = iso(Date.now());
    const value: CheckState = { at: now, groups: seen, found: found || st.found || 0, foundAt: found ? now : st.foundAt, error };
    const { error: e } = await sb.from('workspace_settings').upsert({ key: CHECK, value });
    if (e) console.error('workspace_settings', e.message);
  }
  return { found, error, groups };
}

/** Everything still to do, for up to about 45 s; the next run goes on from there. */
export async function catchUp(sb: SupabaseClient, origin?: string) {
  const start = Date.now(), out = { checked: 0, found: 0, processed: 0, failed: 0, files: 0, error: '' };
  if (whapiConfigured()) { const c = await check(sb, start + 10e3); out.checked = c.groups; out.found = c.found; out.error = c.error; }
  const now = iso(Date.now()), stale = iso(Date.now() - STALE);
  // cut off at the last try: given up, for a person to look at
  await sb.from('wa_originals').update({ status: 'failed', error: 'Processing was cut off every time' }).eq('status', 'working').lt('claimed_at', stale).gte('tries', MAX_TRIES);
  const [a, b] = await Promise.all([
    sb.from('wa_originals').select(COLS).in('status', ['new', 'failed']).lt('tries', MAX_TRIES).lte('next_try', now).order('sent_at').limit(100),
    sb.from('wa_originals').select(COLS).eq('status', 'working').lt('claimed_at', stale).lt('tries', MAX_TRIES).order('sent_at').limit(100),
  ]);
  if (a.error || b.error) throw new Error('wa_originals: ' + (a.error || b.error)!.message);
  // one at a time: a message that stops the server does not take others with it
  for (const r of ([...a.data, ...b.data] as unknown as Original[]).sort((x, y) => x.sent_at.localeCompare(y.sent_at))) {
    if (Date.now() > start + 25e3) break;
    if (pdfOf(r.payload) && Date.now() > start + PDF_START) continue;
    const first = r.tries === 0;
    if (!(await claim(sb, r))) continue;
    const res = await work(sb, [r], origin, { quiet: !first, careful: true, until: start + 30e3 });
    out.processed += res.processed; out.failed += res.failed.length;
  }
  const { data: w, error } = await sb.from('wa_originals').select(COLS).eq('file_status', 'waiting').lte('file_next', iso(Date.now())).order('sent_at').limit(150);
  if (error) throw new Error('wa_originals: ' + error.message);
  const rows = (w || []) as unknown as Original[];
  await keepFiles(sb, rows, start + 38e3);
  out.files = rows.filter((r) => r.file_status === 'saved').length;
  return out;
}

/* ---------------- process again ---------------- */

interface Stored { id: string; kind: string; status: string; records: unknown[] | null; note: string; reply: string }
/** Did the message already give something, or did a person settle it? Then it is left exactly as it is: also
    when what it gave was deleted since, so nothing staff removed comes back. */
export function settled(x: Stored | undefined, rc: { checked: boolean; total: number } | undefined): boolean {
  if (rc) return rc.checked || rc.total > 0;
  if (!x) return false;
  return x.status === 'dismissed' || x.status === 'updated' || x.status === 'linked' || !!x.records?.length || x.kind === 'report' || /^sent/.test(x.reply || '')
    || /Expense (?:approved|saved|waiting)|Money in saved|picked up, (?:waiting|needs)|was picked up before|kept on T |not saved again|(?:^| · )by \S/.test(x.note || '');
}
export const receiptId = (id: string) => 'RC-WA-' + id.replace(/[^A-Za-z0-9]/g, '').slice(-24).toUpperCase();

export interface AgainResult { looked: number; processed: number; made: number; failed: number; left: number; next: string | null }
/** Processes messages again: the ones given, or those of the last `days` (then call again with `next` until it
    is null). `left`: messages left alone because they already gave something. */
export async function processAgain(sb: SupabaseClient, q: { ids?: string[]; days?: number; after?: string }, origin?: string, budgetMs = 30e3): Promise<AgainResult> {
  const start = Date.now(), N = 100, out: AgainResult = { looked: 0, processed: 0, made: 0, failed: 0, left: 0, next: null };
  // the place in the list is the time and the id: many messages can share a second
  const [at, id] = (q.after || '').split('|');
  const since = iso(Date.now() - Math.min(90, Math.max(1, q.days || 1)) * DAY);
  let sel = sb.from('wa_originals').select(COLS).in('status', ['new', 'done', 'failed']).order('sent_at').order('id').limit(N);
  if (q.ids) sel = sel.in('id', q.ids.slice(0, N));
  else if (at && id && !isNaN(Date.parse(at)) && /^[\w.@-]+$/.test(id)) sel = sel.or(`sent_at.gt."${at}",and(sent_at.eq."${at}",id.gt."${id}")`);
  else sel = sel.gte('sent_at', since);
  const { data, error } = await sel;
  if (error) throw new Error('wa_originals: ' + error.message);
  const rows = (data || []) as unknown as Original[];
  if (q.ids && !rows.length) throw new Error('The original of this message is not kept yet, or it is being processed now');
  const ids = rows.map((r) => r.id);
  const [ms, rs] = ids.length ? await Promise.all([
    sb.from('wa_messages').select('id,kind,status,records,note,reply').in('id', ids),
    sb.from('receipts').select('id,checked,data').in('id', ids.map(receiptId)),
  ]) : [{ data: [], error: null }, { data: [], error: null }];
  if (ms.error || rs.error) throw new Error((ms.error || rs.error)!.message);
  const msg = new Map(((ms.data || []) as Stored[]).map((x) => [x.id, x]));
  const rcs = new Map((rs.data || []).map((x) => [x.id as string, { checked: !!x.checked, total: Number((x.data as { total?: number })?.total) || 0 }]));
  for (const r of rows) {
    if (Date.now() > start + (pdfOf(r.payload) && out.looked ? PDF_START : budgetMs)) { out.next = out.looked ? out.next : q.after || null; return out; }
    out.looked++; out.next = r.sent_at + '|' + r.id;
    // one that failed is unfinished whatever it gave; the agent adds only what is missing
    if (r.status === 'done' && settled(msg.get(r.id), rcs.get(receiptId(r.id)))) { out.left++; continue; }
    if (!(await claim(sb, r, 1))) continue;
    const res = await work(sb, [r], origin, { quiet: true, careful: true, until: Date.now() + 10e3 });
    out.processed += res.processed; out.failed += res.failed.length;
    if (res.recorded || res.money) out.made++;
  }
  if (q.ids || rows.length < N) out.next = null;
  return out;
}

/** A person settled the message on the page: the job leaves it alone. */
export async function settle(sb: SupabaseClient, id: string) {
  const { error } = await sb.from('wa_originals').update({ status: 'done', error: '' }).eq('id', id).neq('status', 'kept');
  if (error && !noTable(error)) console.error('wa_originals', id, error.message);
}
