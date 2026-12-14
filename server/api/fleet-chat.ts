/* POST /api/fleet-chat — the backend of the FCL WhatsApp assistant (n8n workflow in n8n/).
   Request:  header x-fleet-chat-key: <FLEET_CHAT_KEY>
             body { "intent": "fleet_status", "phone": "2557…", "params": { "vehicle_plate": "T 100 KLM", … } }
   Response: { "status": "ok" | "not_found" | "unauthorized" | "error", "type": "text" | "file",
               "message": "…", "file"?: { "url", "filename" },
               "image"?: { "url", "caption" } }   about one truck: its picture on the Live map, with the
                                                answer (without Maps links) as its caption; n8n sends that
                                                one image instead of the text
   Always answers 200 with a status, so n8n can word the WhatsApp reply; a wrong key gets 401. */
import { keyOk, roleOf } from '../fleet-chat/auth';
import { supabaseAdmin, workspace } from '../fleet-chat/data';
import { answer, type Params } from '../fleet-chat/intents';
import { signToken } from '../fleet-chat/auth';
import { withoutMapLinks } from '../fleet-chat/mapImage';

/** WhatsApp's longest image caption (Cloud API). */
const CAPTION = 1024;
/** The answer as a caption: cut at a line when it is too long (answers about one truck rarely are). */
const captionOf = (t: string) => (t.length <= CAPTION ? t : t.slice(0, CAPTION - 2).replace(/\n[^\n]*$/, '') + '\n…');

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
    const { map, ...r } = await answer({ w, role, phone, origin }, String(body.intent || 'unknown'), body.params || {});
    if (!map) return json(r);
    // one message: the picture (fetched by WhatsApp from a signed link that works for 15 minutes) with the
    // answer as its caption, without the Maps link (the picture shows where the truck is)
    const message = withoutMapLinks(r.message);
    return json({ ...r, message, image: { url: origin + '/api/fleet-chat-map?t=' + signToken(map), caption: captionOf(message) } });
  } catch (e) {
    console.error('fleet-chat', body.intent, e);
    return json({ status: 'error', type: 'text', message: 'The fleet system could not answer: ' + (e as Error).message });
  }
}

export function GET(): Response {
  return json({ ok: true, service: 'FCL Fleet WhatsApp assistant', usage: 'POST with x-fleet-chat-key' });
}
