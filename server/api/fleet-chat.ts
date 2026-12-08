/* POST /api/fleet-chat — the backend of the FCL WhatsApp assistant (n8n workflow in n8n/).
   Request:  header x-fleet-chat-key: <FLEET_CHAT_KEY>
             body { "intent": "fleet_status", "phone": "2557…", "params": { "vehicle_plate": "T 100 KLM", … } }
   Response: { "status": "ok" | "not_found" | "unauthorized" | "error", "type": "text" | "file",
               "message": "…", "file"?: { "url", "filename" } }
   Always answers 200 with a status, so n8n can word the WhatsApp reply; a wrong key gets 401. */
import { keyOk, roleOf } from '../fleet-chat/auth';
import { supabaseAdmin, workspace } from '../fleet-chat/data';
import { answer, type Params } from '../fleet-chat/intents';

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function POST(req: Request): Promise<Response> {
  if (!keyOk(req.headers.get('x-fleet-chat-key'))) return json({ status: 'unauthorized', type: 'text', message: 'Bad or missing x-fleet-chat-key' }, 401);
  let body: { intent?: string; phone?: string; params?: Params };
  try { body = (await req.json()) as typeof body; } catch { return json({ status: 'error', type: 'text', message: 'Body must be JSON' }, 400); }
  const phone = String(body.phone || '');
  const role = await roleOf(phone, supabaseAdmin());
  if (!role) return json({ status: 'unauthorized', type: 'text', message: 'This number is not allowed to use the FCL assistant. Ask an FCL Fleet admin to add it under Users & access → WhatsApp access' });
  try {
    const origin = new URL(req.url).origin;
    const w = await workspace(origin);
    return json(await answer({ w, role, phone, origin }, String(body.intent || 'unknown'), body.params || {}));
  } catch (e) {
    console.error('fleet-chat', body.intent, e);
    return json({ status: 'error', type: 'text', message: 'The fleet system could not answer: ' + (e as Error).message });
  }
}

export function GET(): Response {
  return json({ ok: true, service: 'FCL Fleet WhatsApp assistant', usage: 'POST with x-fleet-chat-key' });
}
