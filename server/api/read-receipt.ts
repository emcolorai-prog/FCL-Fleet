/* POST /api/read-receipt — reads a receipt photo, PDF or pasted WhatsApp payment message with Claude
   and returns the expense lines it finds, for the person to check before saving.
   Request:  Supabase mode: header Authorization: Bearer <the signed-in user's access token>.
             Password mode: header x-site-key: sha256 hex of the site access password.
             body { files?: [{ mediaType, data (base64) }], text?: string, plates?: string[], today?: "YYYY-MM-DD" }
   Response: { status: "ok", receipt } | { status: "no_ai" | "unauthorized" | "error", message }
   Needs ANTHROPIC_API_KEY, plus FCL_SITE_PASSWORD (password mode) or the Supabase URL and a key (Supabase mode). Nothing is stored
   on the server: the image is sent to Claude, read, and the result returned to the browser. */
import crypto from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { createClient } from '@supabase/supabase-js';
import { staffUser } from '../whatsapp/staff';

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const sha = (s: string) => crypto.createHash('sha256').update(s).digest();

export const TYPES = ['Fuel', 'Police fine', 'Border & permits', 'Parking', 'Weighbridge', 'Loading & offloading', 'Repairs & parts', 'Tyres', 'Driver & allowances', 'Road toll', 'Other'] as const;

const Line = z.object({
  type: z.enum(TYPES).describe('Expense category'),
  plate: z.string().describe('Truck plate as written in the fleet list, e.g. "T 378 ERL"; empty if none is shown'),
  amount: z.number().describe('Amount for this line, a plain number without separators; 0 if unreadable'),
  currency: z.enum(['TZS', 'ZMW', 'USD', 'CDF', 'KES', 'MWK', '']).describe('Currency; empty if the document does not say and it cannot be told from the country'),
  litres: z.number().describe('Litres of fuel, 0 if not fuel'),
  description: z.string().describe('Short plain description, e.g. "Diesel 100 L", "No spare tyre fine", "Nakonde parking"'),
  payee: z.string().describe('Person or company to be paid or that issued the receipt, without phone numbers'),
});
const Receipt = z.object({
  kind: z.enum(['receipt', 'invoice', 'fine', 'payment_request', 'other']).describe('What the document is'),
  vendor: z.string().describe('Who issued it: fuel station, police unit, border agent, workshop. Empty if unknown'),
  docNo: z.string().describe('Invoice, receipt or form number; empty if none'),
  date: z.string().describe('Date on the document as YYYY-MM-DD; empty if not shown'),
  country: z.enum(['Tanzania', 'Zambia', 'DRC', 'Malawi', 'Kenya', 'Other', '']).describe('Country it was issued in'),
  place: z.string().describe('Town, border post or station location; empty if not shown'),
  driver: z.string().describe('Driver or accused person named on it; empty if none'),
  lines: z.array(Line).describe('One line per truck and cost. A message listing 5 trucks with 3 costs each gives 15 lines'),
  total: z.number().describe('Grand total printed on the document, 0 if none'),
  confidence: z.enum(['high', 'medium', 'low']).describe('How sure you are of the amounts and plates'),
  notes: z.string().describe('Anything the person should check, e.g. handwriting unclear, currency not stated. Empty if nothing'),
});

const SYSTEM = `You read expense documents for FCL (Fidahussein & Company), a Tanzanian trucking company running Dar es Salaam to the DRC copper mines through Zambia (Tunduma/Nakonde, Kasumbalesa).
Documents are phone photos of fuel invoices, police admission-of-guilt fines, border and parking receipts, workshop bills, or forwarded WhatsApp payment requests from operations.
Rules:
- Only report what is on the document. Never invent an amount, plate or date; leave it empty or 0 and say so in notes.
- Plates are Tanzanian, "T 123 ABC". Match them to the fleet list when one is close (e.g. "T378ERL" is "T 378 ERL").
- Zambian documents in Kwacha are ZMW ("K400" is 400 ZMW). Tanzanian shillings are TZS. If a WhatsApp request gives no currency, leave currency empty and mention it in notes.
- "Mzani" is a weighbridge. "Gatepass n docs" is Border & permits. Driver transport, passport or allowance is Driver & allowances.
- For a payment request that lists several trucks sharing the same costs, give each truck its own lines.
- Leave out phone numbers.`;

export async function POST(req: Request): Promise<Response> {
  /* Supabase mode: any signed-in staff member. A public (anon) key is enough to check a session token. */
  const sbUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (sbUrl && sbKey) {
    const sb = createClient(sbUrl, sbKey, { auth: { persistSession: false, autoRefreshToken: false } });
    if (!(await staffUser(req, sb))) return json({ status: 'unauthorized', message: 'Sign in to the app again, then retry.' }, 401);
  } else {
    /* Password mode: the browser sends sha256(password); compare it in constant time with sha256 of the server's copy */
    const site = process.env.FCL_SITE_PASSWORD;
    const given = req.headers.get('x-site-key') || '';
    if (!site) return json({ status: 'no_ai', message: 'Receipt reading is not switched on yet (FCL_SITE_PASSWORD is not set on the server).' });
    if (!/^[0-9a-f]{64}$/.test(given) || !crypto.timingSafeEqual(Buffer.from(given, 'hex'), sha(site))) {
      return json({ status: 'unauthorized', message: 'Sign in to the app again, then retry.' }, 401);
    }
  }
  if (!process.env.ANTHROPIC_API_KEY) return json({ status: 'no_ai', message: 'Receipt reading is not switched on yet (ANTHROPIC_API_KEY is not set on the server). Fill in the details by hand.' });

  let body: { files?: { mediaType: string; data: string }[]; text?: string; plates?: string[]; today?: string };
  try { body = (await req.json()) as typeof body; } catch { return json({ status: 'error', message: 'Body must be JSON' }, 400); }
  const files = (body.files || []).slice(0, 4);
  const text = String(body.text || '').slice(0, 8000);
  if (!files.length && !text.trim()) return json({ status: 'error', message: 'Nothing to read' }, 400);

  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  for (const f of files) {
    if (f.mediaType === 'application/pdf') content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: f.data } });
    else if (/^image\/(jpeg|png|webp|gif)$/.test(f.mediaType)) content.push({ type: 'image', source: { type: 'base64', media_type: f.mediaType as 'image/jpeg', data: f.data } });
  }
  const plates = (body.plates || []).slice(0, 400).join(', ');
  content.push({ type: 'text', text: `Today is ${body.today || new Date().toISOString().slice(0, 10)}.\nFCL fleet plates: ${plates || '(not given)'}\n\n${text ? 'Message to read:\n' + text + '\n\n' : ''}Read the expense${files.length ? ' document' + (files.length > 1 ? 's' : '') : ''} above and return the lines.` });

  try {
    const client = new Anthropic();
    const msg = await client.beta.messages.parse({
      model: 'claude-opus-5-5',
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: betaZodOutputFormat(Receipt) },
      system: SYSTEM,
      messages: [{ role: 'user', content }],
    });
    if (msg.stop_reason === 'refusal') return json({ status: 'error', message: 'The document could not be read. Fill in the details by hand.' });
    if (!msg.parsed_output) return json({ status: 'error', message: 'The reader returned nothing usable. Fill in the details by hand.' });
    return json({ status: 'ok', receipt: msg.parsed_output, model: msg.model });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return json({ status: 'error', message: 'Too many receipts at once. Wait a minute and try again.' });
    if (e instanceof Anthropic.AuthenticationError) return json({ status: 'no_ai', message: 'The AI key on the server is not valid. Fill in the details by hand.' });
    if (e instanceof Anthropic.BadRequestError) return json({ status: 'error', message: 'This file could not be read (' + e.message.slice(0, 120) + ').' });
    if (e instanceof Anthropic.APIError) return json({ status: 'error', message: 'The reader is busy (' + e.status + '). Try again shortly.' });
    console.error('read-receipt', e);
    return json({ status: 'error', message: 'Could not read it: ' + (e as Error).message });
  }
}

export function GET(): Response {
  return json({ ok: true, service: 'FCL receipt reader', ai: !!process.env.ANTHROPIC_API_KEY });
}
