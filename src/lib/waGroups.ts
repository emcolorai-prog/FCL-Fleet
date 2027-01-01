/* WhatsApp groups page data, in both modes.
   Supabase mode: groups (wa_groups) and what the agent did with each message (wa_messages) are read
     from the tables; the server's webhook runs the group agent, and "Read recent" / by-hand decisions
     go through /api/whatsapp-groups.
   Demo mode (no database): marks and the agent's message log are saved in this browser. The server
     only relays Whapi (it holds the token; the site password lets the browser in). The group agent
     runs here, on the demo workspace, and while the app is open it checks marked groups every minute.
     Each browser therefore keeps its own marks and records. */
import type { Db } from '../data/types';
import { savedPassword } from '../data/sources/demo';
import { toast } from '../components/overlays/toast';
import { update } from '../store/store';
import { REPLY_WINDOW, apply, decide as decideMsg, findTruck, replyText, truckUpdate, type GroupMsg, type Outcome } from './groupAgent';
import { RECORDING, classify, reportCommand, type Kind, type RecRef, type ReportCmd, type Status } from './groupAgentRules';
import { isSupabase, supabase } from './supabase';
import { BOT_KEY, NO_BOT, readBotSettings, type BotSettings } from './waBot';

export interface WaGroup {
  jid: string; name: string; marked: boolean; reply: boolean; marked_by: string | null; marked_at: string | null;
  participants: number | null; last_message_at: string | null; last_synced_at: string | null;
}
export interface WaMessage {
  id: string; group_jid: string; group_name: string; sender: string; sender_name: string; text: string; sent_at: string;
  kind: Kind; status: Status; plates: string[]; records: RecRef[]; note: string; processed_at: string | null;
  /** What happened to the agent's answer in the group: sent | failed: … | older than 30 min | replies off | '' (none due). */
  reply?: string;
}
export interface PullResult { received: number; processed: number; recorded: number; review: number }
interface WhapiGroup { id: string; name: string; participants: number | null; lastAt: string | null }

/** Fired when the demo log changes (a poll or a decision), so the page can reload. */
export const WA_EVENT = 'fcl-wa-groups';
const changed = () => window.dispatchEvent(new Event(WA_EVENT));

/* ---------------- server ---------------- */

async function api<T>(method: 'GET' | 'POST', body?: object): Promise<T> {
  const headers: Record<string, string> = body ? { 'content-type': 'application/json' } : {};
  if (supabase) headers.authorization = 'Bearer ' + ((await supabase.auth.getSession()).data.session?.access_token || '');
  else headers['x-site-password'] = savedPassword() || '';
  const r = await fetch('./api/whatsapp-groups', { method, headers, body: body ? JSON.stringify(body) : undefined });
  let j: { error?: string } & Record<string, unknown> = {};
  try { j = await r.json(); } catch { /* not JSON: the API is not deployed here (e.g. vite dev) */ }
  if (!r.ok || j.error) throw new Error(j.error || (r.status === 404 ? 'The server API is not available here (run on Vercel or with `vercel dev`)' : 'Server error ' + r.status));
  return j as T;
}

/* ---------------- demo storage ---------------- */

const K = { list: 'fcl.waGroups.list.v1', marks: 'fcl.waGroups.marks.v1', msgs: 'fcl.waGroups.msgs.v1', read: 'fcl.waGroups.read.v1' };
const MAX_MSGS = 1500;
const ls = {
  get<T>(k: string, d: T): T { try { return (JSON.parse(localStorage.getItem(k) || 'null') as T) ?? d; } catch { return d; } },
  set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full */ } },
};
type Mark = { name: string; at: string; by: string; reply?: boolean };
const marks = () => ls.get<Record<string, Mark>>(K.marks, {});
/** Per group: time of the newest message read (ms) and when it was last read. */
const reads = () => ls.get<Record<string, { t: number; at: string }>>(K.read, {});
const demoMsgs = () => ls.get<WaMessage[]>(K.msgs, []);

const row = (m: GroupMsg, o: Outcome): WaMessage => ({
  id: m.id, group_jid: m.jid, group_name: m.group, sender: m.sender, sender_name: m.senderName, text: m.text.slice(0, 2000), sent_at: new Date(m.t).toISOString(),
  kind: o.kind, status: o.status, plates: o.plates, records: o.records, note: o.note, processed_at: new Date().toISOString(),
});

/** A stored message's outcome, as the reply wording needs it. */
export function outcomeOf(x: WaMessage): Outcome {
  const why = x.note.startsWith('Names ') ? 'multi' : /not in the FCL fleet/.test(x.note) ? 'unknown' : undefined;
  return { kind: x.kind, status: x.status as Outcome['status'], plates: x.plates, records: x.records, note: x.note, why };
}

/** Sends the agent's reply to a message through the server (which holds the Whapi token) and says
    what happened. `force`: also for old messages and where replies are off (Send reply now). */
async function replyHere(m: GroupMsg, o: Outcome, force = false): Promise<string> {
  const body = replyText(o);
  if (!body) return '';
  return 'not sent: read only'; // demo mode: the bot posts nowhere (its reply groups need the database)
  if (!force && marks()[m.jid]?.reply === false) return 'replies off';
  if (!force && Date.now() - m.t > REPLY_WINDOW) return 'not sent: older than 30 min when read';
  try {
    await api('POST', { action: 'reply', jid: m.jid, quoted: m.id, body });
    return 'sent';
  } catch (e) {
    console.warn('WhatsApp reply', e);
    return 'failed: ' + (e as Error).message;
  }
}

/** Asks the server to answer a report request in the group (summary + Excel file). */
async function reportHere(m: GroupMsg, cmd: ReportCmd, force = false): Promise<string> {
  if (!force && marks()[m.jid]?.reply === false) return 'replies off';
  if (!force && Date.now() - m.t > REPLY_WINDOW) return 'not sent: older than 30 min when read';
  try {
    const r = await api<{ reply: string }>('POST', { action: 'report', jid: m.jid, quoted: m.id, intent: cmd.intent, plate: cmd.plate });
    return r.reply || 'sent';
  } catch (e) { return 'failed: ' + (e as Error).message; }
}

/** Sends (again) the reply a stored message calls for, whatever its age. */
export async function sendReplyNow(id: string): Promise<string> {
  const log = isSupabase ? await loadMessages() : demoMsgs();
  const x = log.find((r) => r.id === id);
  if (!x) throw new Error('Message not found');
  const m: GroupMsg = { id: x.id, jid: x.group_jid, group: x.group_name, sender: x.sender, senderName: x.sender_name, text: x.text, t: Date.parse(x.sent_at) };
  const cmd = reportCommand(x.text);
  const rep = cmd ? await reportHere(m, cmd, true) : await replyHere(m, outcomeOf(x), true);
  if (!isSupabase) { x.reply = rep; ls.set(K.msgs, log); changed(); }
  return rep;
}

/** Runs the group agent here on messages not read before; records go into the demo workspace,
    and the group gets a reply where one is due. */
async function processHere(msgs: GroupMsg[]): Promise<PullResult> {
  const res: PullResult = { received: msgs.length, processed: 0, recorded: 0, review: 0 };
  const log = demoMsgs();
  const seen = new Set(log.map((x) => x.id));
  const todo = msgs.filter((m) => !seen.has(m.id)).sort((a, b) => a.t - b.t);
  if (!todo.length) return res;
  const rows: WaMessage[] = [];
  const done: [GroupMsg, Outcome][] = [];
  update((d) => {
    for (const m of todo) {
      let o: Outcome;
      const cmd = reportCommand(m.text);
      if (cmd) o = { kind: 'report', status: 'noted', plates: cmd.plate ? [cmd.plate] : [], records: [], note: cmd.name + (cmd.intent === 'help' ? '' : ' report') + ' asked' };
      else try { o = decideMsg(d as unknown as Db, m, []); } catch (e) {
        o = { kind: classify(m.text)?.kind || 'other', status: 'review', plates: [], records: [], note: 'Not recorded: ' + (e as Error).message };
      }
      rows.push(row(m, o));
      done.push([m, o]);
      res.processed++;
      if (o.records.length) res.recorded++;
      if (o.status === 'review') res.review++;
    }
  });
  ls.set(K.msgs, [...rows, ...log].sort((a, b) => (a.sent_at < b.sent_at ? 1 : -1)).slice(0, MAX_MSGS));
  changed();
  // answer in the group, then keep what happened to each answer
  const sent: Record<string, string> = {};
  for (const [m, o] of done) { const cmd = reportCommand(m.text); sent[m.id] = cmd ? await reportHere(m, cmd) : await replyHere(m, o); }
  const fails = Object.values(sent).filter((x) => x.startsWith('failed'));
  if (Object.values(sent).some(Boolean)) {
    const now = demoMsgs();
    now.forEach((x) => { if (sent[x.id] !== undefined) x.reply = sent[x.id]; });
    ls.set(K.msgs, now);
    changed();
  }
  if (fails.length) toast('WhatsApp reply not sent', fails[0].replace(/^failed: /, ''), 'error');
  return res;
}

async function readHere(jid: string, since: number): Promise<PullResult> {
  const mk = marks()[jid];
  if (!mk) throw new Error('Mark the group first: only marked groups are read');
  const { messages } = await api<{ messages: GroupMsg[] }>('POST', { action: 'messages', jid, since });
  const res = await processHere(messages.map((m) => ({ ...m, group: mk.name })));
  const r = reads();
  const newest = Math.max(r[jid]?.t || 0, ...messages.map((m) => m.t));
  r[jid] = { t: newest || since, at: new Date().toISOString() };
  ls.set(K.read, r);
  return res;
}

/* ---------------- what the page uses ---------------- */

/** Asks Whapi for the channel's groups (Supabase mode: the server also adds them to wa_groups). */
export async function syncGroupsFromWhapi(): Promise<{ groups: WhapiGroup[] }> {
  const r = await api<{ groups: WhapiGroup[]; only: string[] | null }>('GET');
  if (!isSupabase) {
    ls.set(K.list, r.groups);
    // groups the server no longer allows are unmarked here too
    if (r.only) { const mk = marks(); Object.keys(mk).forEach((j) => { if (!r.only!.includes(j)) delete mk[j]; }); ls.set(K.marks, mk); }
  }
  return r;
}

export async function loadGroups(): Promise<WaGroup[]> {
  if (supabase) {
    const { data, error } = await supabase.from('wa_groups').select('*').order('name');
    if (error) throw new Error('wa_groups: ' + error.message);
    return (data || []) as WaGroup[];
  }
  const list = ls.get<WhapiGroup[]>(K.list, []);
  const mk = marks(), rd = reads();
  const out: WaGroup[] = list.map((g) => ({ jid: g.id, name: g.name, marked: !!mk[g.id], reply: mk[g.id]?.reply !== false, marked_by: mk[g.id]?.by || null, marked_at: mk[g.id]?.at || null, participants: g.participants, last_message_at: g.lastAt, last_synced_at: rd[g.id]?.at || null }));
  // marked groups Whapi did not list this time stay visible
  Object.entries(mk).forEach(([jid, m]) => { if (!out.some((g) => g.jid === jid)) out.push({ jid, name: m.name, marked: true, reply: m.reply !== false, marked_by: m.by, marked_at: m.at, participants: null, last_message_at: null, last_synced_at: rd[jid]?.at || null }); });
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export async function setMarked(g: { jid: string; name: string }, marked: boolean, by: string) {
  if (supabase) {
    const { error } = await supabase.from('wa_groups').update({ marked, marked_by: by, marked_at: new Date().toISOString() }).eq('jid', g.jid);
    if (error) throw new Error('wa_groups: ' + error.message);
    return;
  }
  const mk = marks();
  if (marked) {
    mk[g.jid] = { name: g.name, at: new Date().toISOString(), by };
    // from now on: new messages only ("Read recent" reads further back)
    const r = reads();
    if (!r[g.jid]) { r[g.jid] = { t: Date.now(), at: new Date().toISOString() }; ls.set(K.read, r); }
  } else delete mk[g.jid];
  ls.set(K.marks, mk);
}

/** Where the bot answers ("WhatsApp bot replies" card). Demo mode: nowhere. */
export async function loadBot(): Promise<BotSettings> {
  if (!supabase) return NO_BOT;
  const { data, error } = await supabase.from('workspace_settings').select('value').eq('key', BOT_KEY).maybeSingle();
  if (error) throw new Error('workspace_settings: ' + error.message);
  return readBotSettings(data?.value);
}

/** Saves the groups the bot answers in (only these), its reply mode and number. The server checks
    the groups and marks the ticked ones so they are read. */
export async function saveBot(s: Pick<BotSettings, 'groups' | 'mode' | 'number'>): Promise<BotSettings> {
  if (!isSupabase) throw new Error('The bot needs the Supabase database: in demo mode it posts nowhere');
  const r = await api<{ bot: BotSettings }>('POST', { action: 'bot', groups: s.groups, mode: s.mode, number: s.number });
  return readBotSettings(r.bot);
}

/** Whether the agent answers in this group. */
export async function setReply(g: { jid: string }, reply: boolean) {
  if (supabase) {
    const { error } = await supabase.from('wa_groups').update({ reply }).eq('jid', g.jid);
    if (error) throw new Error('wa_groups: ' + error.message);
    return;
  }
  const mk = marks();
  if (mk[g.jid]) { mk[g.jid].reply = reply; ls.set(K.marks, mk); }
}

/** Messages stored before the agent named truck updates and costs: read the same way now, for the
    page only (nothing is saved). A cost it saved is "Money"; a message saying where a truck is or what
    is going on with it is a "Truck update" with its trucks. */
export function readAgain(rows: WaMessage[], fleetPlates: string[]): WaMessage[] {
  return rows.map((m) => {
    if (m.status !== 'skipped' || m.kind !== 'other') return m;
    if (/^Expense saved/.test(m.note || '')) return { ...m, kind: 'money', status: 'noted' };
    const u = truckUpdate(m.text, fleetPlates);
    return u ? { ...m, kind: 'update', status: 'noted', plates: [...new Set([...(m.plates || []), ...u.plates])], note: u.note } : m;
  });
}

/** The newest messages the agent read (all statuses), newest first. */
export async function loadMessages(limit = 500): Promise<WaMessage[]> {
  if (supabase) {
    const { data, error } = await supabase.from('wa_messages').select('*').order('sent_at', { ascending: false }).limit(limit);
    if (error) throw new Error('wa_messages: ' + error.message);
    return (data || []) as WaMessage[];
  }
  return demoMsgs().slice(0, limit);
}

/** Reads a marked group's last `hours` and runs the agent on what it has not read yet. */
export async function pullGroup(jid: string, hours: number): Promise<PullResult> {
  if (isSupabase) return api<PullResult>('POST', { action: 'pull', jid, hours });
  return readHere(jid, Date.now() - hours * 36e5);
}

/** Reads again the PDFs of the last `days` the app could not read before (server, Supabase mode only).
    One call works ~35 s: call again while `left` is above 0. */
export async function rereadPdfs(days: number): Promise<{ done: number; left: number; notes: string[] }> {
  if (!isSupabase) throw new Error('This needs the database (Supabase mode)');
  return api('POST', { action: 'reread', days });
}

/* ---------------- the originals (wa_originals, server/whatsapp/originals.ts) ---------------- */

export interface Original { status: 'new' | 'working' | 'done' | 'failed' | 'kept'; error: string; type: string; file_status: 'none' | 'waiting' | 'saved' | 'too_big' | 'failed'; file_key: string | null; file_name: string; file_error: string }
export interface OriginalsState { kept: number; files: number; unread: number; waiting: number; failed: number; lost: number; checkedAt: string | null; found: number; foundAt: string | null; error: string }

/** How the kept messages stand; null when the table is not there yet (migration 0008). */
export async function loadOriginals(): Promise<OriginalsState | null> {
  if (!supabase) return null;
  const sb = supabase;
  const count = async (f: (q: ReturnType<typeof base>) => ReturnType<typeof base>) => { const { count: n, error } = await f(base()); if (error) throw error; return n || 0; };
  const base = () => sb.from('wa_originals').select('id', { count: 'exact', head: true });
  try {
    const [kept, files, unread, waiting, failed, lost, st] = await Promise.all([
      count((q) => q), count((q) => q.eq('file_status', 'saved')), count((q) => q.eq('status', 'kept').neq('file_status', 'none')),
      count((q) => q.or('status.in.(new,working),file_status.eq.waiting')), count((q) => q.eq('status', 'failed')), count((q) => q.in('file_status', ['failed', 'too_big'])),
      sb.from('workspace_settings').select('value').eq('key', 'wa_check').maybeSingle(),
    ]);
    const v = (st.data?.value || {}) as { at?: string; found?: number; foundAt?: string; error?: string };
    return { kept, files, unread, waiting, failed, lost, checkedAt: v.at || null, found: v.found || 0, foundAt: v.foundAt || null, error: v.error || '' };
  } catch (e) { console.warn('wa_originals', e); return null; }
}

/** One message's original: how processing went and its file. */
export async function loadOriginal(id: string): Promise<Original | null> {
  if (!supabase) return null;
  const { data } = await supabase.from('wa_originals').select('status,error,type,file_status,file_key,file_name,file_error').eq('id', id).maybeSingle();
  return (data as Original) || null;
}

/** A link to a kept file, good for 5 minutes. */
export async function originalUrl(key: string): Promise<string> {
  const { data, error } = await supabase!.storage.from('whatsapp').createSignedUrl(key, 300);
  if (error) throw new Error(error.message);
  return data.signedUrl;
}

export interface AgainResult { looked: number; processed: number; made: number; failed: number; left: number; next: string | null }
/** Processes kept messages again: one by its id, or those of the last days (call on with `next` until null). */
export const processAgain = (q: { ids?: string[]; days?: number; after?: string }) => api<AgainResult>('POST', { action: 'again', ...q });

/** Records a message by hand as a kind for one truck, or dismisses it. */
export async function decide(id: string, as: Kind | 'dismiss', plate = '', who = 'staff'): Promise<{ outcome: Pick<Outcome, 'status' | 'note' | 'records'> }> {
  if (isSupabase) return api('POST', { action: 'decide', id, as, plate });
  const log = demoMsgs();
  const x = log.find((r) => r.id === id);
  if (!x) throw new Error('Message not found');
  let o: Outcome;
  if (as === 'dismiss') o = { kind: x.kind, status: 'dismissed', plates: x.plates, records: x.records, note: 'Dismissed by ' + who };
  else {
    if (!RECORDING.includes(as)) throw new Error('Cannot record a message as "' + as + '"');
    const m: GroupMsg = { id: x.id, jid: x.group_jid, group: x.group_name, sender: x.sender, senderName: x.sender_name, text: x.text, t: Date.parse(x.sent_at) };
    let got: Outcome | null = null;
    let err: Error | null = null;
    update((d) => {
      const v = findTruck(d as unknown as Db, plate);
      if (!v) { err = new Error('Truck ' + plate + ' is not in the fleet'); return; }
      got = apply(d as unknown as Db, m, as, v, []);
    });
    if (err) throw err;
    o = got!;
    x.reply = await replyHere(m, o, true);
    if (x.reply.startsWith('failed')) toast('WhatsApp reply not sent', x.reply.replace(/^failed: /, ''), 'error');
    o.note = (o.note ? o.note + ' · ' : '') + 'by ' + who;
  }
  Object.assign(x, { kind: o.kind, status: o.status, plates: o.plates, records: o.records, note: o.note, processed_at: new Date().toISOString() });
  ls.set(K.msgs, log);
  changed();
  return { outcome: o };
}

/** Demo mode: checks every marked group for new messages once a minute while the app is open.
    Returns a function that stops it. */
export function startPolling(): () => void {
  if (isSupabase) return () => undefined;
  let busy = false;
  const tick = async () => {
    const mk = marks();
    if (busy || !Object.keys(mk).length || !savedPassword()) return;
    busy = true;
    try {
      for (const [jid, m] of Object.entries(mk)) {
        const since = reads()[jid]?.t || Date.parse(m.at) || Date.now();
        try {
          const r = await readHere(jid, since);
          if (r.recorded) toast('WhatsApp · ' + m.name, r.recorded + (r.recorded === 1 ? ' message' : ' messages') + ' recorded by the group agent' + (r.review ? ' · ' + r.review + ' need a look' : ''), 'success');
        } catch (e) { console.warn('WhatsApp groups poll', m.name, e); }
      }
    } finally { busy = false; }
  };
  const first = setTimeout(() => void tick(), 5000);
  const every = setInterval(() => void tick(), 60e3);
  return () => { clearTimeout(first); clearInterval(every); };
}
