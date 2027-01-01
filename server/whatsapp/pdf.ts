/* PDFs posted in the marked WhatsApp groups (Hassan, 11 Dec: "sometimes comes like this, should pick up as
   well"). The file is downloaded from Whapi, its text pulled out (unpdf, no AI needed for printed PDFs) and
   read by src/lib/pdfReceipt.ts. The PDF is kept in the private "receipts" bucket and saved in the
   receipts table, one per message (same id scheme as the money messages, so a retry changes nothing):
   - nothing flagged (src/lib/moneyCheck.ts: the total is proven, a known truck, a normal amount, not a
     repeat…): approved automatically. FCL's own receipt to a customer is saved as money IN for the truck.
   - anything flagged: saved unchecked, so it waits for Finance or ops in Receipts & expenses › Needs
     checking with the PDF beside the form and the reasons. Never guessed.
   - an LPO (FCL's own order to a supplier): pre-filled, always for checking (an order is not a payment).
   - a PDF with no amount in it that names trucks (registration cards, licences, permits, a driver's
     papers; often a phone scan): kept in the documents register on each truck or trailer it names,
     marked "Needs checking" (Insurance & fines › From WhatsApp) for a person to name it and set expiry.
   - a PDF with no amount and no truck: only noted on the message.
   What the app cannot read itself (a scan, or no total found) Gemini reads (server/whatsapp/pdfAi.ts):
   money it finds goes through the same check; papers are named one by one (type, plate, person,
   number, expiry), still marked "Needs checking". The same file posted twice, or an LPO number already
   picked up from the same supplier, is kept once. */
import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { extractText, getDocumentProxy } from 'unpdf';
import type { GroupMsg } from '../../src/lib/groupAgent';
import type { RLine, Receipt } from '../../src/lib/receiptTypes';
import type { DocumentRec } from '../../src/data/types';
import { toRow } from '../../src/data/schema';
import { platesIn, plateList, readPdf, type PdfRead } from '../../src/lib/pdfReceipt';
import { dayOf } from '../../src/lib/waExpenseRead';
import { downloadMedia } from './whapi';
import { aiReadPdf, type AiPdf } from './pdfAi';
import { expenseNote, expenseOf, review } from './expense';

const rid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const tail = (id: string) => id.replace(/[^A-Za-z0-9]/g, '').slice(-24).toUpperCase();

/** The text inside a PDF ('' for a scan, or when it cannot be opened). */
export async function pdfText(bytes: Uint8Array): Promise<string> {
  try {
    const pdf = await getDocumentProxy(bytes.slice());
    const { text } = await extractText(pdf, { mergePages: true });
    return String(text || '');
  } catch (e) {
    console.error('pdf text', (e as Error).message);
    return '';
  }
}

/** The receipt for a PDF already read, before the money check (no download, no storage). */
export function pdfReceipt(m: GroupMsg, r: PdfRead, text: string, file: Receipt['files']): Receipt {
  const now = new Date().toISOString();
  const income = r.dir === 'income';
  const lines: RLine[] = r.lines.map((l) => ({ id: rid(), type: l.type, plate: l.plate, amount: l.amount, currency: r.currency, litres: 0, description: l.description, payee: income ? r.customer : r.vendor }));
  if (!lines.length) lines.push({ id: rid(), type: 'Other', plate: '', amount: 0, currency: r.currency, litres: 0, description: m.doc?.name.replace(/\.pdf$/i, '') || '', payee: '' });
  const sure = !r.doubt && r.dir !== 'none' && r.form !== 'lpo';
  const notes = !sure
    ? 'Picked up from a PDF in the WhatsApp group.'
    : income
      ? 'FCL’s own legal receipt' + (r.customer ? ' to ' + r.customer : '') + ', picked up from the WhatsApp group: money in for the truck, not counted as spent.'
      : 'Read from the PDF posted in the WhatsApp group' + (r.form === 'tra' ? ' (TRA legal receipt; the items add up to the printed total).' : '.');
  return {
    id: 'RC-WA-' + tail(m.id), created: now, updated: now, source: 'pdf', files: file, text: text.slice(0, 6000),
    kind: income ? 'income' : r.form === 'tra' ? 'receipt' : r.form === 'lpo' ? 'order' : r.dir === 'none' ? 'other' : 'invoice',
    vendor: r.vendor, docNo: r.docNo, date: r.date || dayOf(m.t), country: r.form === 'tra' ? 'Tanzania' : '', place: '', driver: '',
    lines, total: r.total, notes, ai: 'read', aiMsg: '', confidence: sure ? 'high' : 'low', checked: sure,
    wa: { id: 'live-' + m.id, g: m.group, who: m.senderName || m.sender, t: m.t, paid: '' },
  };
}

/** What the WhatsApp page says about it. */
export function pdfNote(rc: Receipt | null, r: PdfRead | null, name: string): string {
  if (!rc) return 'PDF ' + name + ' read: no amount in it' + (r?.doubt && r.form !== 'other' ? ' (' + r.doubt + ')' : '');
  const cur: Record<string, number> = {};
  rc.lines.forEach((l) => { cur[l.currency || '?'] = (cur[l.currency || '?'] || 0) + l.amount; });
  const amt = Object.entries(cur).filter(([, n]) => n > 0).map(([c, n]) => (c === '?' ? '' : c + ' ') + fmt(n)).join(' + ') || 'amount not read';
  const plates = [...new Set(rc.lines.map((l) => l.plate).filter(Boolean))];
  const on = plates.length ? ' on ' + plates.join(', ') : '';
  if (!rc.checked) return (rc.kind === 'order' ? 'LPO' + (rc.docNo ? ' ' + rc.docNo : '') + ' (an order, not a payment)' : 'PDF') + ' picked up, waiting for Finance or ops in Receipts & expenses' + on + ': ' + amt + (rc.flags?.length ? ' (' + rc.flags.join('; ') + ')' : '');
  if (rc.kind === 'income') return 'Money in saved' + on + ': ' + amt + ' (FCL receipt' + (rc.docNo ? ' ' + rc.docNo : '') + (rc.lines[0]?.payee ? ' to ' + rc.lines[0].payee : '') + ')';
  return 'Expense approved' + on + ': ' + amt + ' (from PDF' + (rc.docNo ? ' ' + rc.docNo : '') + ')';
}

/* words in a file name or caption that say the PDF is about money (a scan has no text to tell) */
const MONEY_NAME = /\b(receipts?|risiti|invoices?|bills?|lpo|payments?|paid|malipo|fuel|diesel|mafuta|fines?|faini|toll|parking|expenses?|cash|tsh|tzs|usd|zmw|kwacha)\b|\d{1,3}(?:,\d{3})+|\d{4,}/i;

/** The trucks and trailers a document PDF belongs to: every plate in its file name or caption (a trailer
    is not in the fleet list, so any plate written there counts), else the fleet trucks in its text. At most 8. */
export function docPlates(name: string, text: string, fleet: Set<string>): string[] {
  const own = name.replace(/_+/g, ' ');
  const named = [...new Set([...platesIn(own), ...plateList(own, fleet).plates])];
  return (named.length ? named : platesIn(text).filter((p) => fleet.has(p))).slice(0, 8);
}

/** What a document is, from its text ('' for a scan: a person names it). */
export function docKind(text: string): string {
  const t = text.replace(/\s+/g, ' ');
  return [
    [/vehicle registration card|certificate of registration/i, 'Vehicle registration card'],
    [/conveying transit goods|transit licen[cs]e/i, 'Transit goods licence'],
    [/driving licen[cs]e/i, 'Driving licence'],
    [/\bpassport\b/i, 'Passport'],
    [/insurance|cover note/i, 'Insurance'],
    [/road licen[cs]e/i, 'Road licence'],
    [/inspection/i, 'Inspection certificate'],
    [/comesa|yellow card/i, 'COMESA yellow card'],
  ].filter(([re]) => (re as RegExp).test(t)).map(([, n]) => n as string).join(', ');
}

/** The register rows for one document PDF the app could not name, one per plate (same ids on a retry). */
export function docRecords(m: GroupMsg, plates: string[], kind: string, file: DocFile | null, fleet: Set<string>, hash = ''): DocumentRec[] {
  const now = new Date().toISOString();
  return plates.map((p) => ({
    id: 'DOC-WA-' + tail(m.id) + '-' + p.replace(/\s/g, ''),
    kind: fleet.has(p) ? 'truck' : 'trailer', assetType: fleet.has(p) ? 'truck' : 'trailer',
    name: kind || 'Document from WhatsApp', owner: p, expiry: '', resp: 'Fleet admin', renewal: 'Needs checking',
    note: m.doc?.name || '', source: 'whatsapp', file, also: plates.filter((x) => x !== p), received: now, hash,
    wa: { id: 'live-' + m.id, g: m.group, who: m.senderName || m.sender, t: m.t },
  }));
}

type DocFile = { key: string; type: string; name: string };
const title = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

/** The register rows for the papers Gemini found in one PDF: a vehicle paper on its own plate, a person's
    paper (licence, passport) on the trucks the file names (the fleet ones; else every plate named). */
export function aiDocRecords(m: GroupMsg, ai: AiPdf, named: string[], file: DocFile | null, fleet: Set<string>, hash = ''): DocumentRec[] {
  const now = new Date().toISOString();
  const vehicles = [...new Set(ai.papers.map((p) => p.plate).filter(Boolean))];
  const trucks = named.filter((p) => fleet.has(p));
  const forPeople = trucks.length ? trucks : named.length ? named : vehicles.filter((p) => fleet.has(p));
  const all = [...new Set([...named, ...vehicles])];
  const out: DocumentRec[] = [];
  ai.papers.forEach((p, i) => {
    for (const owner of p.plate ? [p.plate] : forPeople) {
      out.push({
        id: 'DOC-WA-' + tail(m.id) + '-' + (i + 1) + '-' + owner.replace(/\s/g, ''),
        kind: p.person ? 'driver' : fleet.has(owner) ? 'truck' : 'trailer', assetType: p.person ? 'driver' : fleet.has(owner) ? 'truck' : 'trailer',
        name: p.type + (p.person ? ' · ' + title(p.person) : ''), owner, expiry: p.expiry ? new Date(p.expiry + 'T23:59:00+03:00').toISOString() : '',
        resp: p.person ? 'HR' : 'Fleet admin', renewal: 'Needs checking', number: p.number, person: p.person,
        note: [p.number, m.doc?.name || ''].filter(Boolean).join(' · '), source: 'whatsapp', file, also: all.filter((x) => x !== owner),
        received: now, hash, ai: ai.model, wa: { id: 'live-' + m.id, g: m.group, who: m.senderName || m.sender, t: m.t },
      });
    }
  });
  return out;
}

/** What Gemini read as money, in the app's own shape, so it is checked like any PDF: the doubt lists what
    does not look right (empty when nothing does). A line with no plate goes on the one fleet truck the file names, if there is one. */
export function aiRead(ai: AiPdf, r: PdfRead, named: string[], fleet: Set<string>): PdfRead {
  const one = named.filter((p) => fleet.has(p));
  const odd = [...new Set(ai.lines.map((l) => l.plate).filter((p) => p && !fleet.has(p)))];
  const lines = (ai.lines.length ? ai.lines : [{ plate: '', amount: ai.total, description: [ai.vendor, ai.docNo].filter(Boolean).join(' ') || 'PDF document', type: 'Other' as const }])
    .map((l) => ({ ...l, plate: l.plate && fleet.has(l.plate) ? l.plate : !l.plate && one.length === 1 ? one[0] : '' }));
  const order = ai.what === 'order' || r.form === 'lpo';
  const why = [
    /quotation/i.test(ai.what) ? 'it is a quotation, not a payment' : '',
    odd.length ? odd.join(', ') + (odd.length > 1 ? ' are' : ' is') + ' not a known FCL truck' : '',
    ai.notes,
    ai.total ? '' : 'no total could be read',
    ai.date ? '' : 'no date could be read',
    ai.fallback ? 'it was read by the less accurate backup reader' : '',
  ].filter(Boolean);
  return {
    dir: 'expense', form: order ? 'lpo' : 'other', vendor: ai.vendor || r.vendor, customer: '', docNo: ai.docNo || r.docNo, date: ai.date || r.date,
    currency: ai.currency || r.currency, lines, total: ai.total || lines.reduce((a, l) => a + l.amount, 0),
    doubt: why.join('; '),
  };
}

/** The receipt or document this same file was already kept as (posted twice, or forwarded), or ''. */
async function seenBefore(sb: SupabaseClient, m: GroupMsg, hash: string): Promise<string> {
  const own = tail(m.id);
  const { data: r } = await sb.from('receipts').select('id').eq('data->>hash', hash).neq('id', 'RC-WA-' + own).limit(1);
  if (r?.length) return r[0].id as string;
  const { data: d } = await sb.from('documents').select('id').eq('extra->>hash', hash).not('id', 'like', 'DOC-WA-' + own + '%').limit(1);
  return (d?.[0]?.id as string) || '';
}

/** An LPO already picked up under the same number from the same supplier (re-sent as a new file), or ''. */
async function sameOrder(sb: SupabaseClient, rc: Receipt): Promise<string> {
  if (rc.kind !== 'order' || !rc.docNo || !rc.vendor) return '';
  const { data } = await sb.from('receipts').select('id').eq('kind', 'order').eq('doc_no', rc.docNo).eq('vendor', rc.vendor).neq('id', rc.id).limit(1);
  return (data?.[0]?.id as string) || '';
}

export interface PdfResult { rc: Receipt | null; docs: DocumentRec[]; note: string; failed: boolean; dup?: string; /** Gemini should have read it and did not answer: worth another try. */ unread?: boolean }

/** Downloads, reads and keeps one PDF. Never throws: a failure comes back as a note for a person. */
export async function pdfExpense(sb: SupabaseClient, m: GroupMsg, fleet: Set<string>, bytesGiven?: Uint8Array): Promise<PdfResult> {
  const ask = { unread: false };
  const p = await readOne(sb, m, fleet, ask, bytesGiven);
  return ask.unread ? { ...p, unread: true } : p;
}

async function readOne(sb: SupabaseClient, m: GroupMsg, fleet: Set<string>, ask: { unread: boolean }, bytesGiven?: Uint8Array): Promise<PdfResult> {
  const d = m.doc!;
  let bytes: Uint8Array;
  if (bytesGiven) bytes = bytesGiven;
  else try { bytes = await downloadMedia(d); } catch (e) {
    return { rc: null, docs: [], note: 'PDF ' + d.name + ' not read: ' + (e as Error).message + '. Download it from WhatsApp and add it under Receipts & expenses.', failed: true };
  }
  // the same file posted again (or forwarded to another group) is kept once
  const hash = crypto.createHash('sha256').update(bytes).digest('hex');
  const dup = await seenBefore(sb, m, hash);
  if (dup) return { rc: null, docs: [], failed: false, dup, note: 'PDF ' + d.name + ': the same file was posted before (' + dup + '), not saved again' };

  const text = await pdfText(bytes);
  const label = d.name.replace(/_+/g, ' ') + '\n' + d.caption;
  const r = readPdf(text, label, fleet);
  const named = docPlates(label, '', fleet);
  // what the app cannot read itself (a scan, or no total found), Gemini reads
  const scanned = r.form === 'scanned';
  const needsAi = scanned || (r.dir !== 'none' && !r.total);
  const ai = needsAi ? await aiReadPdf(bytes, d.name, d.caption) : null;
  ask.unread = needsAi && !ai && !!process.env.GEMINI_API_KEY;
  const keep = async (key: string) => {
    const { error } = await sb.storage.from('receipts').upload(key, bytes, { contentType: 'application/pdf', upsert: true });
    if (error) console.error('receipts bucket', key, error.message);
    return error ? null : { key, type: 'application/pdf', name: d.name };
  };
  const saveDocs = async (docs: DocumentRec[], what: string): Promise<PdfResult> => {
    const owners = [...new Set(docs.map((x) => x.owner))];
    const { error } = await sb.from('documents').upsert(docs.map((x) => toRow('documents', x)), { onConflict: 'id', ignoreDuplicates: true });
    if (error) return { rc: null, docs: [], note: 'PDF ' + d.name + ' is ' + what + ' for ' + owners.join(', ') + ' but could not be kept: ' + error.message, failed: true };
    return { rc: null, docs, failed: false, note: what.charAt(0).toUpperCase() + what.slice(1) + ' kept on ' + owners.join(', ') + (docs[0].file ? '' : ' (the file itself could not be stored)') + ': needs checking in Insurance & fines › From WhatsApp' };
  };

  // papers (registration cards, licences, a driver's passport): Gemini names each one
  if (ai?.is === 'papers' && ai.papers.length) {
    const docs = aiDocRecords(m, ai, named, await keep('wa-doc-' + tail(m.id) + '.pdf'), fleet, hash);
    if (docs.length) return saveDocs(docs, docs.length > 1 ? ai.papers.length + ' documents read by Gemini (' + [...new Set(ai.papers.map((p) => p.type))].join(', ') + ')' : ai.papers[0].type + ' read by Gemini');
  }
  // no money in it (or a scan that is not money) and it names trucks: kept as a document for a person to name
  const notMoney = ai ? ai.is !== 'money' : r.dir === 'none' && (!scanned || !MONEY_NAME.test(label));
  const plates = notMoney ? docPlates(label, text, fleet) : [];
  if (plates.length) {
    const kind = docKind(text);
    return saveDocs(docRecords(m, plates, kind, await keep('wa-doc-' + tail(m.id) + '.pdf'), fleet, hash), kind || 'Document');
  }
  if (!ai && r.dir === 'none' && !scanned) return { rc: null, docs: [], note: pdfNote(null, r, d.name), failed: false };
  if (ai && ai.is !== 'money') return { rc: null, docs: [], note: 'PDF ' + d.name + ' read by Gemini: no amount in it and no truck named', failed: false };

  // money: kept next to the receipt (private bucket, staff only)
  const read = ai?.is === 'money' ? aiRead(ai, r, named, fleet) : r;
  const file = await keep('wa-' + tail(m.id) + '.pdf');
  let rc = pdfReceipt(m, read, text, file ? [file] : []);
  rc.hash = hash;
  if (ai?.is === 'money') { rc.aiMsg = 'Read by Gemini (' + ai.model + ')'; rc.confidence = 'medium'; }
  if (!file) rc.notes += ' (The PDF itself could not be kept.)';
  const again = await sameOrder(sb, rc);
  if (again) return { rc: null, docs: [], failed: false, dup: again, note: 'LPO ' + rc.docNo + ' from ' + rc.vendor + ' was picked up before (' + again + '), not saved again' };
  rc = await review(sb, rc, fleet, [read.doubt]);
  return { rc, docs: [], note: pdfNote(rc, read, d.name) + (ai?.is === 'money' ? ' (read by Gemini)' : ''), failed: false };
}

/** One PDF message: a file that looks right wins; otherwise money written in the caption counts, as in
    any message, with the PDF kept on it as proof (one expense per message, never both). */
export async function pdfMessage(sb: SupabaseClient, m: GroupMsg, fleet: Set<string>, bytes?: Uint8Array): Promise<PdfResult> {
  const p = await pdfExpense(sb, m, fleet, bytes);
  const cap = m.doc?.caption || '';
  let capRc = cap && !p.dup && !p.rc?.checked && !p.docs.length ? expenseOf({ ...m, text: cap }, fleet) : null;
  if (!capRc) return p;
  if (p.rc?.files.length) { capRc.files = p.rc.files; capRc.source = 'pdf'; capRc.notes += ' The PDF posted with it is attached.'; capRc.hash = p.rc.hash; }
  // an amount in the caption of an LPO is still the order, not a payment
  capRc = await review(sb, capRc, fleet, p.rc?.kind === 'order' ? ['the PDF is an LPO, an order and not a payment: approve it only if no invoice for it is on file'] : []);
  return { rc: capRc, docs: [], failed: false, ...(p.failed || p.unread ? { unread: true } : {}), note: expenseNote(capRc) + ' (from the caption' + (capRc.files.length ? '; PDF attached' : '') + ')' };
}
