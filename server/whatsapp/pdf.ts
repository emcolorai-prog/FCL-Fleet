/* PDFs posted in the marked WhatsApp groups (Hassan, 11 Dec: "sometimes comes like this, should pick up as
   well"). The file is downloaded from Whapi, its text pulled out (unpdf, no AI needed for printed PDFs) and
   read by src/lib/pdfReceipt.ts. The PDF is kept in the private "receipts" bucket and saved in the
   receipts table, one per message (same id scheme as the money messages, so a retry changes nothing):
   - read for sure (a TRA legal receipt whose items add up to the total, on an FCL truck): saved as
     posted, no approval (FCL rule). FCL's own receipt to a customer is saved as money IN for the truck.
   - anything unsure (a scan, another layout, no truck, a truck outside the fleet): saved unchecked, so it
     waits in Receipts & expenses › Needs checking with the PDF beside the form. Never guessed.
   - a PDF with no amount in it (a loading list, a permit): only noted on the message. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { extractText, getDocumentProxy } from 'unpdf';
import type { GroupMsg } from '../../src/lib/groupAgent';
import type { RLine, Receipt } from '../../src/lib/receiptTypes';
import { readPdf, type PdfRead } from '../../src/lib/pdfReceipt';
import { dayOf } from '../../src/lib/waExpenseRead';
import { downloadMedia } from './whapi';
import { expenseNote, expenseOf } from './expense';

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

/** The receipt for a PDF already read (no download, no storage): used by pdfExpense and by tests. */
export function pdfReceipt(m: GroupMsg, r: PdfRead, text: string, file: Receipt['files']): Receipt {
  const now = new Date().toISOString();
  const income = r.dir === 'income';
  const lines: RLine[] = r.lines.map((l) => ({ id: rid(), type: l.type, plate: l.plate, amount: l.amount, currency: r.currency, litres: 0, description: l.description, payee: income ? r.customer : r.vendor }));
  if (!lines.length) lines.push({ id: rid(), type: 'Other', plate: '', amount: 0, currency: r.currency, litres: 0, description: m.doc?.name.replace(/\.pdf$/i, '') || '', payee: '' });
  const sure = !r.doubt && r.dir !== 'none';
  const notes = !sure
    ? 'Picked up from a PDF in the WhatsApp group, not counted yet: ' + (r.doubt || 'it could not be read') + (/[.]$/.test(r.doubt) ? '' : '.') + ' Check it against the PDF, then save.'
    : income
      ? 'FCL’s own legal receipt' + (r.customer ? ' to ' + r.customer : '') + ', picked up from the WhatsApp group: money in for the truck, not counted as spent.'
      : 'Read from the PDF posted in the WhatsApp group (TRA legal receipt; the items add up to the printed total). Saved as posted (FCL rule: no approval).';
  return {
    id: 'RC-WA-' + tail(m.id), created: now, updated: now, source: 'pdf', files: file, text: text.slice(0, 6000),
    kind: income ? 'income' : r.form === 'tra' ? 'receipt' : r.dir === 'none' ? 'other' : 'invoice',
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
  if (!rc.checked) return 'PDF picked up, needs checking in Receipts & expenses' + on + ': ' + amt;
  if (rc.kind === 'income') return 'Money in saved' + on + ': ' + amt + ' (FCL receipt' + (rc.docNo ? ' ' + rc.docNo : '') + (rc.lines[0]?.payee ? ' to ' + rc.lines[0].payee : '') + ')';
  return 'Expense saved' + on + ': ' + amt + ' (from PDF' + (rc.docNo ? ' ' + rc.docNo : '') + ')';
}

/** Downloads, reads and keeps one PDF. Never throws: a failure comes back as a note for a person. */
export async function pdfExpense(sb: SupabaseClient, m: GroupMsg, fleet: Set<string>): Promise<{ rc: Receipt | null; note: string; failed: boolean }> {
  const d = m.doc!;
  let bytes: Uint8Array;
  try { bytes = await downloadMedia(d); } catch (e) {
    return { rc: null, note: 'PDF ' + d.name + ' not read: ' + (e as Error).message + '. Download it from WhatsApp and add it under Receipts & expenses.', failed: true };
  }
  const text = await pdfText(bytes);
  const r = readPdf(text, d.name + '\n' + d.caption, fleet);
  if (r.dir === 'none' && r.form !== 'scanned') return { rc: null, note: pdfNote(null, r, d.name), failed: false };
  // keep the file next to the receipt (private bucket, staff only)
  const key = 'wa-' + tail(m.id) + '.pdf';
  const { error } = await sb.storage.from('receipts').upload(key, bytes, { contentType: 'application/pdf', upsert: true });
  if (error) console.error('receipts bucket', key, error.message);
  const rc = pdfReceipt(m, r, text, error ? [] : [{ key, type: 'application/pdf', name: d.name }]);
  if (error) rc.notes += ' (The PDF itself could not be kept: ' + error.message + '.)';
  return { rc, note: pdfNote(rc, r, d.name), failed: false };
}

/** One PDF message: the file read for sure wins; otherwise money written in the caption counts, as in
    any message, with the PDF kept on it as proof (one expense per message, never both). */
export async function pdfMessage(sb: SupabaseClient, m: GroupMsg, fleet: Set<string>): Promise<{ rc: Receipt | null; note: string; failed: boolean }> {
  const p = await pdfExpense(sb, m, fleet);
  const cap = m.doc?.caption || '';
  const capRc = cap && !p.rc?.checked ? expenseOf({ ...m, text: cap }, fleet) : null;
  if (!capRc) return p;
  if (p.rc?.files.length) { capRc.files = p.rc.files; capRc.source = 'pdf'; capRc.notes += ' The PDF posted with it is attached.'; }
  return { rc: capRc, failed: false, note: expenseNote(capRc) + ' (from the caption' + (capRc.files.length ? '; PDF attached' : '') + ')' };
}
