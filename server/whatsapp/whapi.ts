/* Whapi.Cloud (https://whapi.cloud): the WhatsApp channel FCL's ops groups are read through.
   WHAPI_TOKEN  the channel's API token (Whapi dashboard → channel → Token). Server only.
   WHAPI_URL    optional, defaults to https://gate.whapi.cloud
   Reads the group list and group messages, and sends the group agent's replies and answers
   (sendText / sendDocument; only to the groups ticked in the app, see below). */
import { botSettings } from './botSettings';

export interface WhapiGroup { id: string; name: string; participants: number | null; lastAt: string | null }

/** A message as Whapi returns it (GET /messages/list and webhooks). Only the fields used here. */
export interface WhapiMessage {
  id: string; chat_id?: string; from_me?: boolean; type?: string; timestamp?: number;
  from?: string; from_name?: string; chat_name?: string;
  text?: { body?: string };
  image?: { caption?: string }; video?: { caption?: string };
  document?: { id?: string; link?: string; mime_type?: string; file_name?: string; filename?: string; file_size?: number; caption?: string };
  link_preview?: { body?: string };
  /** A reply: the message it answers (its id, and its text or caption when Whapi gives it). */
  context?: { quoted_id?: string; quoted_content?: { body?: string; caption?: string } };
}

/* The groups the app may use. WHAPI_GROUPS: comma-separated group ids, or "all" for every group the
   channel is in. Unset: FCL's ops test group only. Other groups are not listed, read or answered. */
const DEFAULT_GROUPS = '120363434494968205@g.us';
export function allowedGroups(): string[] | null {
  const v = (process.env.WHAPI_GROUPS || DEFAULT_GROUPS).trim();
  return v.toLowerCase() === 'all' ? null : v.split(/[\s,]+/).filter(Boolean);
}
export const groupAllowed = (jid: string) => { const a = allowedGroups(); return !a || a.includes(jid); };

const base = () => (process.env.WHAPI_URL || 'https://gate.whapi.cloud').replace(/\/+$/, '');
export const whapiConfigured = () => !!process.env.WHAPI_TOKEN;

async function call<T>(path: string, body?: object): Promise<T> {
  const token = process.env.WHAPI_TOKEN;
  if (!token) throw new Error('WHAPI_TOKEN is not set on the server');
  const r = await fetch(base() + path, {
    method: body ? 'POST' : 'GET',
    signal: AbortSignal.timeout(25000),
    headers: { authorization: 'Bearer ' + token, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error('Whapi answered ' + r.status + ': ' + (await r.text()).slice(0, 200));
  return (await r.json()) as T;
}

const iso = (sec: unknown) => (typeof sec === 'number' && sec > 0 ? new Date(sec * 1000).toISOString() : null);

/** Every group the channel is in (Whapi pages the list; up to 2,500 groups are read). */
export async function listGroups(): Promise<WhapiGroup[]> {
  const out: WhapiGroup[] = [];
  const COUNT = 500;
  for (let offset = 0; offset < 2500; offset += COUNT) {
    const r = await call<{ groups?: Record<string, unknown>[]; total?: number }>(`/groups?count=${COUNT}&offset=${offset}`);
    const page = r.groups || [];
    for (const g of page) {
      const lm = g.last_message as { timestamp?: number } | undefined;
      out.push({
        id: String(g.id),
        name: String(g.name || g.subject || '') || 'Unnamed group',
        participants: typeof g.participants_count === 'number' ? (g.participants_count as number) : Array.isArray(g.participants) ? g.participants.length : null,
        lastAt: iso(lm?.timestamp ?? g.timestamp),
      });
    }
    if (page.length < COUNT || (r.total != null && out.length >= r.total)) break;
  }
  return out;
}

/** Messages of one group sent after `since` (unix seconds), oldest first. At most `max`. */
export async function groupMessages(jid: string, since: number, max = 400): Promise<WhapiMessage[]> {
  const out: WhapiMessage[] = [];
  const COUNT = 100;
  for (let offset = 0; offset < max; offset += COUNT) {
    const r = await call<{ messages?: WhapiMessage[] }>(`/messages/list/${encodeURIComponent(jid)}?count=${COUNT}&offset=${offset}&time_from=${Math.floor(since)}&sort=desc`);
    const page = r.messages || [];
    out.push(...page);
    if (page.length < COUNT) break;
  }
  return out.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
}

/** One page (100) of a group's messages from `since` (unix seconds), oldest first. */
export async function messagePage(jid: string, since: number, offset: number): Promise<WhapiMessage[]> {
  const r = await call<{ messages?: WhapiMessage[] }>(`/messages/list/${encodeURIComponent(jid)}?count=100&offset=${offset}&time_from=${Math.floor(since)}&sort=asc`);
  return (r.messages || []).map((m) => ({ ...m, chat_id: m.chat_id || jid }));
}

/** The readable text of a message: text, link preview, or a photo/video/document caption. */
export const messageText = (m: WhapiMessage) =>
  String(m.text?.body || m.link_preview?.body || m.image?.caption || m.video?.caption || m.document?.caption || '').trim();

/** A PDF posted in the group (receipts, invoices), or null. */
export function pdfOf(m: WhapiMessage): { id: string; link: string; name: string; size: number } | null {
  const d = m.document;
  if (!d) return null;
  const name = String(d.file_name || d.filename || 'document.pdf');
  if (!/pdf/i.test(d.mime_type || '') && !/\.pdf$/i.test(name)) return null;
  return { id: String(d.id || ''), link: String(d.link || ''), name, size: Number(d.file_size) || 0 };
}

/** One message by its id (GET /messages/{id}): an older PDF is fetched again to re-read it. */
export const getMessage = (id: string) => call<WhapiMessage>('/messages/' + encodeURIComponent(id));

/** Downloads a file posted in a group: from the link Whapi gives (auto download), else GET /media/{id}. */
export async function downloadMedia(doc: { id: string; link: string }, max = 10 * 1024 * 1024, wait = 20000): Promise<Uint8Array> {
  const get = async (url: string, auth: boolean) => {
    const token = process.env.WHAPI_TOKEN;
    if (auth && !token) throw new Error('WHAPI_TOKEN is not set on the server');
    const r = await fetch(url, { headers: auth ? { authorization: 'Bearer ' + token } : {}, signal: AbortSignal.timeout(wait) });
    if (!r.ok) throw new Error('answered ' + r.status);
    // a large file is not downloaded at all
    if (Number(r.headers.get('content-length')) > max) { void r.body?.cancel(); throw new Error('the file is over ' + Math.round(max / 1048576) + ' MB'); }
    const b = new Uint8Array(await r.arrayBuffer());
    if (b.length > max) throw new Error('the file is over ' + Math.round(max / 1048576) + ' MB');
    return b;
  };
  let first: Error | null = null;
  if (doc.link) { try { return await get(doc.link, false); } catch (e) { first = e as Error; } }
  if (doc.id) { try { return await get(base() + '/media/' + encodeURIComponent(doc.id), true); } catch (e) { first = e as Error; } }
  throw new Error('Could not download the file from WhatsApp' + (first ? ' (' + first.message + ')' : ' (no link or id)'));
}

/* FCL rule (Hassan, 10 Dec 2026): the app reads the WhatsApp groups and does not post in them.
   The one exception is the groups ticked in the app (WhatsApp groups → "WhatsApp bot replies", saved in
   workspace_settings "wa_bot"): there the bot answers the way the WhatsApp assistant does
   (server/whatsapp/agent.ts). Every send below checks that list first, fresh from the database. */
const READ_ONLY_MSG = 'read only: the bot posts only in the groups ticked under "WhatsApp bot replies"';

/** May the bot post in this group? Only when it is ticked in the app (and one the app may use). */
export async function canPost(jid: string): Promise<boolean> {
  if (!jid.endsWith('@g.us') || !groupAllowed(jid)) return false;
  return (await botSettings()).groups.includes(jid);
}

/** Sends a file to a group (POST /messages/document; the file goes inline as base64). */
export async function sendDocument(to: string, data: Uint8Array, filename: string, mime: string, quoted?: string): Promise<void> {
  if (!to.endsWith('@g.us') || !groupAllowed(to)) throw new Error('Files go to the allowed groups only');
  if (!(await canPost(to))) throw new Error(READ_ONLY_MSG);
  const media = 'data:' + mime + ';name=' + encodeURIComponent(filename) + ';base64,' + Buffer.from(data).toString('base64');
  await call('/messages/document', { to, media, filename, ...(quoted ? { quoted } : {}) });
}

/** Sends an image (PNG/JPEG) to a group with a caption (POST /messages/image; the file goes inline as base64). */
export async function sendImage(to: string, data: Uint8Array, mime: string, caption: string, quoted?: string): Promise<void> {
  if (!to.endsWith('@g.us') || !groupAllowed(to)) throw new Error('Images go to the allowed groups only');
  if (!(await canPost(to))) throw new Error(READ_ONLY_MSG);
  const media = 'data:' + mime + ';base64,' + Buffer.from(data).toString('base64');
  await call('/messages/image', { to, media, caption, ...(quoted ? { quoted } : {}) });
}

/** Sends a location to a group (POST /messages/location): tapping it opens the map. `preview` is the picture
    shown in the chat (base64 JPEG) and `comment` the text that goes with it. */
export async function sendLocation(to: string, loc: { latitude: number; longitude: number; name: string; address: string; comment: string; preview: string }, quoted?: string): Promise<void> {
  if (!to.endsWith('@g.us') || !groupAllowed(to)) throw new Error('Locations go to the allowed groups only');
  if (!(await canPost(to))) throw new Error(READ_ONLY_MSG);
  await call('/messages/location', { to, ...loc, ...(quoted ? { quoted } : {}) });
}

/** Sends a text message to a group, as a reply to message `quoted` when given (POST /messages/text). */
export async function sendText(to: string, body: string, quoted?: string): Promise<void> {
  if (!to.endsWith('@g.us')) throw new Error('Replies go to groups only');
  if (!groupAllowed(to)) throw new Error('This group is not one the app may use (WHAPI_GROUPS)');
  if (!(await canPost(to))) throw new Error(READ_ONLY_MSG);
  await call('/messages/text', { to, body, ...(quoted ? { quoted } : {}) });
}
