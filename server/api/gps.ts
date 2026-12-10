/* /api/gps — FCL's live GPS from Trakzee (see server/trakzee/client.ts).
   Who may call it: signed-in staff (header Authorization: Bearer <Supabase access token>).
   GET ?action=test   logs in once with FCL's Trakzee login, then tries each live-data service and
                      says what came back: how many trucks, how many match FCL's fleet, the fields
                      Trakzee sends and three sample positions. Stores nothing but the lock below.
   Trakzee blocks the account for 24 h after a few wrong logins, so after a wrong-password answer
   the test refuses to run for 30 minutes (workspace_settings key trakzee_login_failed_at).
   GET ?action=poll   one live-GPS poll (server/trakzee/poll.ts). Also allowed with header
                      x-gps-key = gps_private.poll_key: that is how Supabase's 2-minute job calls it. */
import { supabaseAdmin } from '../fleet-chat/data';
import { staffUser } from '../whatsapp/staff';
import { METHODS, isBadLogin, login, readLive, trakzeeConfigured, type Method } from '../trakzee/client';
import { LOCK, LOCK_MIN, plateKey as key, poll } from '../trakzee/poll';

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function GET(req: Request): Promise<Response> {
  const sb = supabaseAdmin();
  if (!sb) return json({ error: 'Supabase is not set up on the server' }, 503);
  const action = new URL(req.url).searchParams.get('action');
  let allowed = false;
  const given = req.headers.get('x-gps-key');
  if (action === 'poll' && given) {
    const { data } = await sb.from('gps_private').select('value').eq('key', 'poll_key').maybeSingle();
    allowed = !!data?.value && data.value === given;
  }
  if (!allowed && !(await staffUser(req, sb))) return json({ error: 'Sign in to FCL Fleet first' }, 401);
  if (!trakzeeConfigured()) return json({ error: 'Set TRAKZEE_URL, TRAKZEE_USER and TRAKZEE_PASS in Vercel, then redeploy' }, 503);
  if (action === 'poll') {
    try { return json(await poll(sb)); } catch (e) { return json({ ok: false, error: (e as Error).message.slice(0, 200) }, 500); }
  }
  if (action !== 'test') return json({ error: 'Unknown action' }, 400);

  const { data: lock } = await sb.from('workspace_settings').select('value').eq('key', LOCK).maybeSingle();
  const failedAt = lock?.value ? Date.parse(String(lock.value)) : 0;
  if (failedAt && Date.now() - failedAt < LOCK_MIN * 60e3) {
    const wait = Math.ceil((LOCK_MIN * 60e3 - (Date.now() - failedAt)) / 60e3);
    return json({ ok: false, locked: true, error: `Trakzee said the username or password is wrong. Testing is paused for ${wait} more min so the account is not blocked: check the login on the Trakzee website and in Vercel first.` });
  }

  let token: string, how: string;
  try {
    ({ token, how } = await login(true));
  } catch (e) {
    const msg = (e as Error).message.slice(0, 240);
    if (isBadLogin(msg)) await sb.from('workspace_settings').upsert({ key: LOCK, value: new Date().toISOString() });
    return json({ ok: false, error: 'Trakzee login failed', tried: [{ method: 'login', ok: false, message: msg }] });
  }
  if (failedAt) await sb.from('workspace_settings').delete().eq('key', LOCK);

  const tried: { method: string; ok: boolean; message: string }[] = [{ method: 'login', ok: true, message: how }];
  for (const method of METHODS as Method[]) {
    try {
      const r = await readLive(method, token);
      if (!r.raw) { tried.push({ method, ok: false, message: 'answered, but with no trucks' }); continue; }
      tried.push({ method, ok: true, message: r.raw + ' trucks' });
      const { data } = await sb.from('vehicles').select('plate');
      const fleet = new Set((data || []).map((v) => key(v.plate as string)));
      const matched = r.fixes.filter((f) => fleet.has(key(f.plate)) || fleet.has(key(f.name)));
      const newest = r.fixes.map((f) => f.at).filter(Boolean).sort().pop() || null;
      return json({
        ok: true, method: r.method, tried, trucks: r.raw, withPosition: r.fixes.length, matched: matched.length, fleet: fleet.size,
        unmatched: r.fixes.filter((f) => !matched.includes(f)).slice(0, 15).map((f) => f.plate || f.name),
        newest, fields: r.fields,
        sample: r.fixes.slice(0, 3).map((f) => ({ plate: f.plate, time: f.rawTime, at: f.at, speed: f.speed, ign: f.ign, location: f.location, driver: f.driver ? 'yes' : 'no', odometer: f.odometer })),
      });
    } catch (e) {
      tried.push({ method, ok: false, message: (e as Error).message.slice(0, 200) });
    }
  }
  return json({ ok: false, error: 'Logged in to Trakzee, but no live-data service gave trucks', tried });
}
