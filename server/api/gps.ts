/* /api/gps — FCL's live GPS from Trakzee (see server/trakzee/client.ts).
   Who may call it: signed-in staff (header Authorization: Bearer <Supabase access token>).
   GET ?action=test   tries each way Uffizio offers to read live data with FCL's login, stops at the
                      first that works, and says what came back: how many trucks, how many match FCL's
                      fleet, the fields Trakzee sends and three sample positions. Stores nothing. */
import { supabaseAdmin } from '../fleet-chat/data';
import { staffUser } from '../whatsapp/staff';
import { readLive, trakzeeConfigured, type Method } from '../trakzee/client';

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const key = (s: string) => { const m = String(s || '').toUpperCase().match(/T\s*(\d{3})\s*([A-Z]{3})/); return m ? 'T' + m[1] + m[2] : String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); };

export async function GET(req: Request): Promise<Response> {
  const sb = supabaseAdmin();
  if (!sb) return json({ error: 'Supabase is not set up on the server' }, 503);
  if (!(await staffUser(req, sb))) return json({ error: 'Sign in to FCL Fleet first' }, 401);
  if (!trakzeeConfigured()) return json({ error: 'Set TRAKZEE_URL, TRAKZEE_USER and TRAKZEE_PASS in Vercel, then redeploy' }, 503);
  const action = new URL(req.url).searchParams.get('action');
  if (action !== 'test') return json({ error: 'Unknown action' }, 400);

  const tried: { method: Method; ok: boolean; message: string }[] = [];
  for (const method of ['live', 'token', 'user'] as Method[]) {
    try {
      const r = await readLive(method);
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
  return json({ ok: false, tried });
}
