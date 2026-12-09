/* POST /api/whapi-webhook?key=<WHAPI_WEBHOOK_KEY> — Whapi sends every new WhatsApp message here
   (Whapi dashboard → channel → Settings → Webhooks: this URL, event "messages", mode "body").
   Messages from groups marked on the app's WhatsApp groups page are stored and read by the group
   agent (server/whatsapp/agent.ts); everything else is dropped without being stored.
   Answers 200 once the messages are handled; a retry of the same message is skipped. */
import crypto from 'node:crypto';
import { fromWhapi, ingest, type GroupMsg } from '../whatsapp/agent';
import type { WhapiMessage } from '../whatsapp/whapi';

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

function keyOk(given: string | null) {
  const want = process.env.WHAPI_WEBHOOK_KEY || '';
  if (!want || !given) return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(want).digest();
  return crypto.timingSafeEqual(a, b);
}

export async function POST(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (!keyOk(url.searchParams.get('key') || req.headers.get('x-webhook-key'))) return json({ error: 'Bad or missing key' }, 401);
  let body: { messages?: WhapiMessage[]; event?: { type?: string; event?: string } };
  try { body = (await req.json()) as typeof body; } catch { return json({ error: 'Body must be JSON' }, 400); }
  // only new messages ("post"); edits, deletions and statuses are ignored
  if (body.event?.event && body.event.event !== 'post') return json({ ok: true, ignored: body.event.event });
  const msgs = (body.messages || []).map(fromWhapi).filter((m): m is GroupMsg => !!m);
  try {
    return json({ ok: true, ...(await ingest(msgs, url.origin)) });
  } catch (e) {
    console.error('whapi-webhook', e);
    return json({ error: (e as Error).message }, 500);
  }
}

export function GET(): Response {
  return json({ ok: true, service: 'FCL Fleet WhatsApp group agent', usage: 'Whapi posts new messages here' });
}
