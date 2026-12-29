/* Gemini reads a PDF the app cannot read itself: a phone scan (no text in it), or a printed PDF whose
   total the app could not find. User, 16 Dec 2026: "let gemini read if something app can't".
   Money it reads goes through the same check as any other (src/lib/moneyCheck.ts): approved when nothing is
   flagged, else waiting for Finance or ops. Its notes and the backup model's readings are always flagged.
   Papers wait in Insurance & fines › From WhatsApp, pre-filled, with the PDF beside them.
   GEMINI_API_KEY must be set (the same key the WhatsApp bot uses); GEMINI_MODEL / GEMINI_FALLBACK_MODEL
   as in server/fleet-chat/ask.ts. Without a key, or when Gemini fails, null: the app's own reading stands. */
import { TYPES, type RType } from '../../src/lib/receiptTypes';

const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models/';
const MODEL = () => (process.env.GEMINI_MODEL || 'gemini-3.6-flash').trim();
const FALLBACK = () => (process.env.GEMINI_FALLBACK_MODEL || 'gemini-flash-lite-latest').trim();
/** Seconds each model gets: a PDF arrives in a webhook call that may run 60 s (vercel.json). */
const WAIT = { first: 25_000, fallback: 15_000 };

export const PAPER_TYPES = ['Vehicle registration card', 'Road licence', 'Insurance', 'Transit goods licence', 'Inspection certificate', 'COMESA yellow card', 'Driving licence', 'Passport', 'National ID', 'Medical certificate', 'Permit', 'Other'] as const;

export interface AiLine { plate: string; amount: number; description: string; type: RType }
export interface AiPaper { type: string; plate: string; person: string; number: string; expiry: string }
export interface AiPdf {
  /** money: a receipt, invoice, order or fine. papers: registration cards, licences, passports… other: neither. */
  is: 'money' | 'papers' | 'other';
  what: string; vendor: string; docNo: string; date: string; currency: string; total: number;
  lines: AiLine[]; papers: AiPaper[]; notes: string; model: string;
  /** Read by the backup model, which gets names and figures wrong more often. */
  fallback?: boolean;
}

const S = (description: string, extra: object = {}) => ({ type: 'STRING', description, ...extra });
const N = (description: string) => ({ type: 'NUMBER', description });
const SCHEMA = {
  type: 'OBJECT',
  properties: {
    is: S('money: a receipt, invoice, purchase order (LPO), quotation or fine. papers: vehicle or driver papers (registration card, licence, passport, permit, insurance). other: anything else', { enum: ['money', 'papers', 'other'] }),
    what: S('For money: receipt, invoice, order, quotation, fine or other. Empty for papers'),
    vendor: S('For money: who issued it or, for FCL\'s own order (LPO), the supplier it is addressed to. Empty if none'),
    docNo: S('For money: the receipt, invoice or order number. Empty if none'),
    date: S('For money: the date on it as YYYY-MM-DD. Empty if none'),
    currency: S('For money: TZS, ZMW, USD, CDF, KES or MWK; empty if it does not say'),
    total: N('For money: the grand total printed on it, a plain number; 0 if none or unreadable'),
    lines: {
      type: 'ARRAY', description: 'For money: one line per truck and cost, adding up to the total. Empty for papers',
      items: {
        type: 'OBJECT',
        properties: {
          plate: S('Tanzanian plate as "T 123 ABC" when the line names one; empty if none'),
          amount: N('Amount of this line with tax, a plain number'),
          description: S('Short plain description, e.g. "Diesel 100 L", "Oil filter x2"'),
          type: S('Expense category', { enum: [...TYPES] }),
        },
        required: ['plate', 'amount', 'description', 'type'],
      },
    },
    papers: {
      type: 'ARRAY', description: 'For papers: one entry per document in the file (a file may hold several pages, each a different document). Empty for money',
      items: {
        type: 'OBJECT',
        properties: {
          type: S('What the document is', { enum: [...PAPER_TYPES] }),
          plate: S('The vehicle plate it is for, as "T 123 ABC"; empty for a person\'s document'),
          person: S('The person it belongs to (driver), full name as printed; empty for a vehicle document'),
          number: S('Its number (registration S/N, licence number, passport number, permit number); empty if none'),
          expiry: S('Expiry or "valid until" date as YYYY-MM-DD; empty if it has none'),
        },
        required: ['type', 'plate', 'person', 'number', 'expiry'],
      },
    },
    notes: S('Anything a person should check: unreadable parts, handwriting, a total that does not add up. Empty if nothing'),
  },
  required: ['is', 'what', 'vendor', 'docNo', 'date', 'currency', 'total', 'lines', 'papers', 'notes'],
};

const PROMPT = `You read a PDF posted in a WhatsApp group of FCL (Fidahussein & Company Ltd), a Tanzanian trucking company running Dar es Salaam to the DRC copper mines through Zambia. It is often a phone scan.
Rules:
- Report only what is printed on it. Never invent an amount, plate, name or date: leave it empty or 0 and say so in notes.
- Plates are Tanzanian, "T 123 ABC" (trailers too). Write them with spaces even when printed "T123ABC".
- An LPO (Local Purchase Order) is FCL's order to a supplier: is = money, what = order, vendor = the supplier it is addressed to.
- FCL's own name on a document (as owner or payer) is not the vendor.
- Kwacha (K) is ZMW, Tanzanian shillings are TZS.`;

interface Reply { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[]; error?: { message?: string } }

async function call(model: string, body: string, ms: number): Promise<AiPdf> {
  const r = await fetch(GEMINI + encodeURIComponent(model) + ':generateContent', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY! }, body, signal: AbortSignal.timeout(ms),
  });
  const j = (await r.json().catch(() => ({}))) as Reply;
  if (!r.ok) throw new Error(model + ' ' + r.status + ': ' + (j.error?.message || '').slice(0, 160));
  const text = (j.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('').trim();
  if (!text) throw new Error(model + ': empty answer (' + (j.candidates?.[0]?.finishReason || 'no candidate') + ')');
  return { ...(JSON.parse(text) as AiPdf), model };
}

const PLATE = /^T\s?(\d{3})\s?([A-Z]{3})$/i;
const plate = (s: string) => { const m = String(s || '').trim().match(PLATE); return m ? 'T ' + m[1] + ' ' + m[2].toUpperCase() : ''; };
const day = (s: string) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(s)) ? s : '');

/** Gemini's reading of the PDF, tidied (plates as "T 123 ABC", dates checked), or null when no key is set
    or neither model answered (the reason is logged). */
export async function aiReadPdf(bytes: Uint8Array, name: string, caption: string): Promise<AiPdf | null> {
  if (!process.env.GEMINI_API_KEY) return null;
  const body = JSON.stringify({
    contents: [{ role: 'user', parts: [
      { inline_data: { mime_type: 'application/pdf', data: Buffer.from(bytes).toString('base64') } },
      { text: PROMPT + '\n\nFile name: ' + name + (caption ? '\nCaption posted with it: ' + caption : '') + '\n\nRead the PDF above.' },
    ] }],
    generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: SCHEMA },
  });
  let a: AiPdf | null = null;
  for (const [model, ms] of [[MODEL(), WAIT.first], [FALLBACK(), WAIT.fallback]] as const) {
    try { a = { ...(await call(model, body, ms)), fallback: model !== MODEL() }; break; } catch (e) { console.error('pdf ai', name, (e as Error).message); }
  }
  if (!a) return null;
  return {
    ...a,
    is: ['money', 'papers', 'other'].includes(a.is) ? a.is : 'other',
    date: day(a.date), total: Number(a.total) || 0, currency: /^(TZS|ZMW|USD|CDF|KES|MWK)$/.test(String(a.currency).toUpperCase()) ? String(a.currency).toUpperCase() : '',
    lines: (a.lines || []).map((l) => ({ ...l, plate: plate(l.plate), amount: Number(l.amount) || 0, type: (TYPES as readonly string[]).includes(l.type) ? l.type : 'Other' })),
    papers: (a.papers || []).map((p) => ({ ...p, plate: plate(p.plate), expiry: day(p.expiry), person: String(p.person || '').trim(), number: String(p.number || '').trim() })),
  };
}
