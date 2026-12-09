/* /api/whatsapp-groups — the app's WhatsApp groups page. Signed-in staff only
   (header Authorization: Bearer <Supabase access token>); needs Supabase and WHAPI_TOKEN.
   GET                      the groups the Whapi channel is in, with which are marked. Also keeps
                            wa_groups in step with Whapi (new groups added, names updated).
   POST { action: 'pull', jid, hours }   reads the group's messages of the last `hours` (max 168)
                            from Whapi and runs the group agent on the new ones. The group must be marked.
   POST { action: 'decide', id, as, plate }  records a stored message by hand (as = breakdown |
                            fixed | job | accident, for truck `plate`) or dismisses it (as = dismiss).
   Marking a group is a plain write to wa_groups from the app (row-level security: staff). */
import { supabaseAdmin } from '../fleet-chat/data';
import { decideByHand, fromWhapi, ingest, type GroupMsg, type Kind } from '../whatsapp/agent';
import { staffUser } from '../whatsapp/staff';
import { groupMessages, listGroups, whapiConfigured } from '../whatsapp/whapi';

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

async function guard(req: Request) {
  const sb = supabaseAdmin();
  if (!sb) return { fail: json({ error: 'Supabase is not connected on the server (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)' }, 503) };
  const user = await staffUser(req, sb);
  if (!user) return { fail: json({ error: 'Sign in to FCL Fleet first' }, 401) };
  if (!whapiConfigured()) return { fail: json({ error: 'WHAPI_TOKEN is not set on the server', whapi: false }, 503) };
  return { sb, user };
}

export async function GET(req: Request): Promise<Response> {
  const g = await guard(req);
  if (g.fail) return g.fail;
  try {
    const groups = await listGroups();
    if (groups.length) {
      const { error } = await g.sb.from('wa_groups').upsert(groups.map((x) => ({ jid: x.id, name: x.name, participants: x.participants })), { onConflict: 'jid' });
      if (error) throw new Error('wa_groups: ' + error.message);
    }
    return json({ whapi: true, groups });
  } catch (e) {
    console.error('whatsapp-groups GET', e);
    return json({ error: (e as Error).message }, 502);
  }
}

export async function POST(req: Request): Promise<Response> {
  const g = await guard(req);
  if (g.fail) return g.fail;
  let body: { action?: string; jid?: string; hours?: number; id?: string; as?: string; plate?: string };
  try { body = (await req.json()) as typeof body; } catch { return json({ error: 'Body must be JSON' }, 400); }
  const origin = new URL(req.url).origin;
  try {
    if (body.action === 'pull') {
      const jid = String(body.jid || '');
      const { data: grp } = await g.sb.from('wa_groups').select('jid,name,marked').eq('jid', jid).maybeSingle();
      if (!grp) return json({ error: 'Unknown group' }, 404);
      if (!grp.marked) return json({ error: 'Mark the group first: only marked groups are read' }, 409);
      const hours = Math.min(168, Math.max(1, Number(body.hours) || 24));
      const raw = await groupMessages(jid, Date.now() / 1000 - hours * 3600);
      const msgs = raw.map(fromWhapi).filter((m): m is GroupMsg => !!m).map((m) => ({ ...m, jid, group: grp.name }));
      const res = await ingest(msgs, origin);
      await g.sb.from('wa_groups').update({ last_synced_at: new Date().toISOString() }).eq('jid', jid);
      return json({ ok: true, hours, ...res });
    }
    if (body.action === 'decide') {
      const who = g.user.email || 'staff';
      const out = await decideByHand(String(body.id || ''), String(body.as || '') as Kind | 'dismiss', String(body.plate || ''), who, origin);
      return json({ ok: true, outcome: out });
    }
    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    console.error('whatsapp-groups POST', body.action, e);
    return json({ error: (e as Error).message }, 500);
  }
}
