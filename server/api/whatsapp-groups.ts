/* /api/whatsapp-groups — the app's WhatsApp groups page. Needs WHAPI_TOKEN.
   Who may call it:
     Supabase mode  signed-in staff (header Authorization: Bearer <Supabase access token>)
     demo mode      anyone who has the site password (header x-site-password = FCL_SITE_PASSWORD)
   Only the groups in WHAPI_GROUPS (default: FCL's test group) are listed, read or answered.
   GET                         the groups the Whapi channel is in. In Supabase mode it also keeps
                               wa_groups in step (new groups added, names updated).
   POST { action: 'messages', jid, since }  a group's messages after `since` (ms, at most 7 days
                               back), oldest first. Used in demo mode, where the agent runs in the browser.
   POST { action: 'reply', jid, quoted, body }  demo mode: sends the group agent's reply to a group
                               message. Only to groups, and only text that is one of the agent's replies.
   POST { action: 'report', jid, quoted, intent, plate }  answers a report request in the group
                               (summary + Excel, the WhatsApp assistant's reports; always the same period).
   POST { action: 'pull', jid, hours }      Supabase mode: reads the group's last `hours` (max 168)
                               and runs the group agent on the new messages. The group must be marked.
   POST { action: 'decide', id, as, plate } Supabase mode: records a stored message by hand
                               (as = breakdown | fixed | job | accident) or dismisses it (as = dismiss).
   POST { action: 'bot', groups, mode, number }  Supabase mode: saves the "WhatsApp bot replies" card:
                               the groups the bot answers in (only these; every other group is only read),
                               how much it answers and its number. Ticked groups are marked so they are read.
   POST { action: 'reread', days }         Supabase mode: reads again the PDFs of the last `days` (max 90) the
                               app could not read before (scans, documents; Gemini reads what the app
                               cannot). Works ~35 s a call and says how many are left: call again until 0.
   POST { action: 'again', ids | days, after }  Supabase mode: processes kept messages again (the ones given, or
                               those of the last `days`), ~30 s a call: call again with after = next until next is
                               null. Only messages nothing came of are processed (server/whatsapp/originals.ts).
   GET ?action=catchup         the 10-minute job (header x-wa-key = gps_private.wa_key, or signed-in staff): tries
                               again what failed, and hourly takes in messages that never arrived.
   Marking a group is done in the app (Supabase: a write to wa_groups; demo: saved in the browser). */
import crypto from 'node:crypto';
import { supabaseAdmin } from '../fleet-chat/data';
import { isOwnReply } from '../../src/lib/groupAgent';
import { REPORT_INTENTS, REPORTS } from '../../src/lib/groupAgentRules';
import { decideByHand, fromWhapi, rereadPdfs, sendGroupReport, type GroupMsg, type Kind } from '../whatsapp/agent';
import { catchUp, processAgain, receive, settle } from '../whatsapp/originals';
import { staffUser } from '../whatsapp/staff';
import { allowedGroups, groupAllowed, groupMessages, listGroups, sendText, whapiConfigured } from '../whatsapp/whapi';
import { BOT_KEY, readBotSettings } from '../../src/lib/waBot';

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

function same(a: string, b: string) {
  const x = crypto.createHash('sha256').update(a).digest();
  const y = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(x, y);
}

async function guard(req: Request) {
  const sb = supabaseAdmin();
  let user: { id: string; email: string } | null = null;
  if (sb) {
    user = await staffUser(req, sb);
    if (!user) return { fail: json({ error: 'Sign in to FCL Fleet first' }, 401) };
  } else {
    const pw = process.env.FCL_SITE_PASSWORD || '';
    if (!pw) return { fail: json({ error: 'FCL_SITE_PASSWORD is not set on the server' }, 503) };
    const given = req.headers.get('x-site-password') || '';
    if (!given || !same(given, pw)) return { fail: json({ error: 'Open FCL Fleet with the site password first' }, 401) };
    user = { id: 'demo', email: 'demo' };
  }
  if (!whapiConfigured()) return { fail: json({ error: 'WHAPI_TOKEN is not set on the server', whapi: false }, 503) };
  return { sb, user };
}

async function runCatchUp(req: Request, origin: string): Promise<Response> {
  const sb = supabaseAdmin();
  if (!sb) return json({ error: 'The database is not connected' }, 503);
  const given = req.headers.get('x-wa-key');
  const { data } = given ? await sb.from('gps_private').select('value').eq('key', 'wa_key').maybeSingle() : { data: null };
  if (!(given && data?.value && same(given, data.value as string)) && !(await staffUser(req, sb))) return json({ error: 'Sign in to FCL Fleet first' }, 401);
  try { return json({ ok: true, ...(await catchUp(sb, origin)) }); } catch (e) { console.error('whatsapp catch-up', e); return json({ error: (e as Error).message }, 500); }
}

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (url.searchParams.get('action') === 'catchup') return runCatchUp(req, url.origin);
  const g = await guard(req);
  if (g.fail) return g.fail;
  try {
    const only = allowedGroups();
    const groups = (await listGroups()).filter((x) => !only || only.includes(x.id));
    if (g.sb && groups.length) {
      const { error } = await g.sb.from('wa_groups').upsert(groups.map((x) => ({ jid: x.id, name: x.name, participants: x.participants })), { onConflict: 'jid' });
      if (error) throw new Error('wa_groups: ' + error.message);
    }
    return json({ whapi: true, mode: g.sb ? 'supabase' : 'demo', groups, only });
  } catch (e) {
    console.error('whatsapp-groups GET', e);
    return json({ error: (e as Error).message }, 502);
  }
}

export async function POST(req: Request): Promise<Response> {
  const g = await guard(req);
  if (g.fail) return g.fail;
  let body: { action?: string; jid?: string; hours?: number; days?: number; since?: number; id?: string; as?: string; plate?: string; quoted?: string; body?: string; intent?: string; groups?: string[]; mode?: string; number?: string; ids?: string[]; after?: string };
  try { body = (await req.json()) as typeof body; } catch { return json({ error: 'Body must be JSON' }, 400); }
  const origin = new URL(req.url).origin;
  try {
    if (body.jid && !groupAllowed(String(body.jid))) return json({ error: 'This group is not one the app may use (WHAPI_GROUPS)' }, 403);
    if (body.action === 'messages') {
      const jid = String(body.jid || '');
      if (!jid.endsWith('@g.us')) return json({ error: 'Not a group id' }, 400);
      const since = Math.max(Number(body.since) || 0, Date.now() - 7 * 864e5);
      const raw = await groupMessages(jid, since / 1000);
      const messages = raw.map(fromWhapi).filter((m): m is GroupMsg => !!m && m.t > since).map((m) => ({ ...m, jid }));
      return json({ ok: true, messages });
    }
    if (body.action === 'reply') {
      const jid = String(body.jid || ''), text = String(body.body || '');
      if (!jid.endsWith('@g.us')) return json({ error: 'Replies go to groups only' }, 400);
      if (!isOwnReply(text) || text.length > 600) return json({ error: 'Only replies of the group agent can be sent' }, 400);
      await sendText(jid, text, body.quoted ? String(body.quoted) : undefined);
      return json({ ok: true });
    }
    if (body.action === 'report') {
      const jid = String(body.jid || ''), intent = String(body.intent || '');
      if (!jid.endsWith('@g.us')) return json({ error: 'Reports go to groups only' }, 400);
      if (intent !== 'help' && !REPORT_INTENTS.includes(intent)) return json({ error: 'Unknown report' }, 400);
      const name = REPORTS.find((r) => r[1] === intent)?.[2] || 'Reports';
      const plate = /^T \d{3} [A-Z]{3}$/.test(String(body.plate || '')) ? String(body.plate) : '';
      const reply = await sendGroupReport(jid, String(body.quoted || ''), { intent, name, plate }, origin);
      return json({ ok: !reply.startsWith('failed'), reply });
    }
    if (!g.sb) return json({ error: 'This needs the Supabase database; in demo mode the browser reads the groups itself' }, 409);
    if (body.action === 'pull') {
      const jid = String(body.jid || '');
      const { data: grp } = await g.sb.from('wa_groups').select('jid,name,marked').eq('jid', jid).maybeSingle();
      if (!grp) return json({ error: 'Unknown group' }, 404);
      if (!grp.marked) return json({ error: 'Mark the group first: only marked groups are read' }, 409);
      const hours = Math.min(168, Math.max(1, Number(body.hours) || 24));
      const raw = await groupMessages(jid, Date.now() / 1000 - hours * 3600);
      const res = await receive(g.sb, raw.map((m) => ({ ...m, chat_id: jid })), 'read', origin);
      await g.sb.from('wa_groups').update({ last_synced_at: new Date().toISOString() }).eq('jid', jid);
      return json({ ok: true, hours, ...res });
    }
    if (body.action === 'bot') {
      const who = g.user.email || 'staff';
      const s = readBotSettings({ groups: body.groups, mode: body.mode, number: body.number });
      const bad = s.groups.filter((j) => !groupAllowed(j));
      if (bad.length) return json({ error: 'Not a group the app may use (WHAPI_GROUPS): ' + bad.join(', ') }, 403);
      const saved = { ...s, by: who, at: new Date().toISOString() };
      const { error } = await g.sb.from('workspace_settings').upsert({ key: BOT_KEY, value: saved });
      if (error) throw new Error('workspace_settings: ' + error.message);
      // the bot can only answer messages it reads: a ticked group is marked (read) as well
      if (s.groups.length) {
        const { error: e2 } = await g.sb.from('wa_groups').update({ marked: true, marked_by: who, marked_at: saved.at }).in('jid', s.groups).eq('marked', false);
        if (e2) throw new Error('wa_groups: ' + e2.message);
      }
      return json({ ok: true, bot: saved });
    }
    if (body.action === 'reread') {
      const r = await rereadPdfs(Number(body.days) || 30, 35_000, origin);
      return json({ ok: true, ...r });
    }
    if (body.action === 'again') {
      const ids = Array.isArray(body.ids) ? body.ids.map(String).filter(Boolean) : undefined;
      if (!ids?.length && !body.days) return json({ error: 'Which messages?' }, 400);
      return json({ ok: true, ...(await processAgain(g.sb, { ids: ids?.length ? ids : undefined, days: Number(body.days) || undefined, after: body.after ? String(body.after) : undefined }, origin)) });
    }
    if (body.action === 'decide') {
      const out = await decideByHand(String(body.id || ''), String(body.as || '') as Kind | 'dismiss', String(body.plate || ''), g.user.email || 'staff', origin);
      await settle(g.sb, String(body.id || ''));
      return json({ ok: true, outcome: out });
    }
    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    console.error('whatsapp-groups POST', body.action, e);
    return json({ error: (e as Error).message }, 500);
  }
}
