/* A PDF posted in an FCL WhatsApp group, read from the text inside the file (the server pulls the text
   out; server/whatsapp/pdf.ts). Strict on purpose ("no mispicking"): a value is taken only when the
   document states it plainly, and when anything is unsure the PDF goes to Receipts & expenses ›
   Needs checking for a person, with the file attached, instead of being guessed.
   - TRA legal receipts (EFD/VFD: "*** START OF LEGAL RECEIPT ***", "TOTAL INCLUSIVE OF TAX") have a fixed
     layout and are read field by field; the item amounts must add up to the printed total.
   - A legal receipt FCL itself issued (Fidahussein & Company, to a customer) is money IN for the truck,
     never an expense. Anything else FCL was given is an expense.
   - Other PDFs (supplier invoices, statements) are pre-filled where the text is clear, always for checking.
   No browser or database code: the server uses it. */
import type { RType } from './receiptTypes';
import { guessType } from './waExpenseRead';

export interface PdfLine { plate: string; amount: number; description: string; type: RType }
export interface PdfRead {
  /** expense: FCL paid it. income: FCL issued it (its own receipt to a customer). none: not a money document. */
  dir: 'expense' | 'income' | 'none';
  form: 'tra' | 'other' | 'scanned';
  vendor: string; customer: string; docNo: string; date: string; currency: string;
  lines: PdfLine[]; total: number;
  /** Empty when everything was read for sure; otherwise why a person has to check it. */
  doubt: string;
}

/** FCL's own name on a document: Fidahussein & Company Ltd / FIDAHUSSEIN & CO. LTD. */
export const FCL_NAME = /\bfida\s?hussein\b/i;
const PLATE = /\bT\s?(\d{3})\s?([A-Z]{3})\b/gi;
const plateOf = (d: string, l: string) => 'T ' + d + ' ' + l.toUpperCase();
const num = (s: string) => +s.replace(/,/g, '');
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Every plate written in the text, in order, without repeats ("T 217 ERQ", "T217ERQ"). */
export const platesIn = (s: string) => [...new Set([...s.matchAll(PLATE)].map((m) => plateOf(m[1], m[2])))];

/** "TRANSIT GOODS (COPPER) - T 217 ERQ" → "Transit goods (copper)". */
export function tidyItem(s: string) {
  const t = s.replace(PLATE, ' ').replace(/([-–])\s*[-–]/g, '$1').replace(/\s*[-–:,/]\s*$/, '').replace(/^\s*[-–:,/]\s*/, '').replace(/\s{2,}/g, ' ').trim();
  const low = t === t.toUpperCase() ? t.toLowerCase() : t;
  return low.charAt(0).toUpperCase() + low.slice(1);
}

/** dd-mm-yyyy (TRA) or yyyy-mm-dd → yyyy-mm-dd; '' when it is not a real date. */
function dateOf(s: string): string {
  let m = s.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/);
  let y: number, mo: number, d: number;
  if (m) { d = +m[1]; mo = +m[2]; y = +m[3]; } else if ((m = s.match(/\b(\d{4})-(\d{2})-(\d{2})\b/))) { y = +m[1]; mo = +m[2]; d = +m[3]; } else return '';
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return '';
  return y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
}

/* the trucks for one amount: those written on it, else those on the whole document; never a truck outside the fleet */
function placeLines(items: { desc: string; amount: number }[], docPlates: string[], fleet: Set<string>, typeOf: (d: string) => RType) {
  const out: PdfLine[] = [];
  const unknown = new Set<string>();
  for (const it of items) {
    const own = platesIn(it.desc);
    own.filter((p) => !fleet.has(p)).forEach((p) => unknown.add(p));
    const mine = own.filter((p) => fleet.has(p));
    const ps = mine.length ? mine : own.length ? [] : docPlates;
    const description = tidyItem(it.desc);
    if (!ps.length) { out.push({ plate: '', amount: it.amount, description, type: typeOf(it.desc) }); continue; }
    // FCL rule: one amount for several trucks is shared equally (the last share takes the rounding)
    const share = r2(it.amount / ps.length);
    ps.forEach((p, i) => out.push({
      plate: p, amount: i === ps.length - 1 ? r2(it.amount - share * (ps.length - 1)) : share, type: typeOf(it.desc),
      description: description + (ps.length > 1 ? ` (share of ${it.amount.toLocaleString('en-US')} for ${ps.length} trucks)` : ''),
    }));
  }
  return { out, unknown: [...unknown] };
}

/** Reads the text of a PDF. `extra` is the file name and caption (plates there count for the whole document). */
export function readPdf(text: string, extra: string, fleet: Set<string>): PdfRead {
  const body = String(text || '').replace(/ /g, ' ');
  const L = body.split(/\r?\n/).map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const blank: PdfRead = { dir: 'none', form: 'other', vendor: '', customer: '', docNo: '', date: '', currency: '', lines: [], total: 0, doubt: '' };
  if (L.join('').replace(/\W/g, '').length < 20) return { ...blank, form: 'scanned', doubt: 'The PDF has no text the app can read (a scan or photo, or a damaged file). Fill in the amount and truck from the file' };

  const all = L.join('\n');
  const known = (ps: string[]) => ps.filter((p) => fleet.has(p));
  const docPlates = known(platesIn(all + '\n' + extra));
  const currency = /\b(USD|US\$)\b|\$\s?\d/i.test(all) ? 'USD' : /\b(ZMW|kwacha)\b/i.test(all) ? 'ZMW' : /\b(TZS|TSH|shillings?)\b/i.test(all) ? 'TZS' : '';
  const typeOf = (vendor: string) => (d: string) => { const t = guessType(d); return t !== 'Other' ? t : guessType(vendor); };

  /* ---------- TRA legal receipt ---------- */
  if (/LEGAL RECEIPT/i.test(all) && /TOTAL INCL(USIVE)?\.? OF TAX/i.test(all)) {
    const start = L.findIndex((l) => /START OF LEGAL RECEIPT/i.test(l));
    const vendor = (start >= 0 ? L[start + 1] : L[0]) || '';
    const customer = (all.match(/^CUSTOMER NAME\s*:?\s*(.*)$/im)?.[1] || '').trim().replace(/^N\/?A$/i, '');
    const docNo = all.match(/^RECEIPT NO\.?\s*:?\s*(\S+)/im)?.[1] || '';
    const date = dateOf(all.match(/^DATE\s*:?\s*([\d/.-]+)/im)?.[1] || '');
    const incl = all.match(/TOTAL INCL(?:USIVE)?\.? OF TAX\s*:?\s*([\d,]+(?:\.\d+)?)/i);
    const excl = all.match(/TOTAL EXCL(?:USIVE)?\.? OF TAX\s*:?\s*([\d,]+(?:\.\d+)?)/i);
    const total = incl ? num(incl[1]) : 0;
    const net = excl ? num(excl[1]) : total;
    // FCL issued it to a customer: money in. FCL is the customer, or someone else issued it: an expense.
    const dir: PdfRead['dir'] = FCL_NAME.test(vendor) && !FCL_NAME.test(customer) ? 'income' : 'expense';
    const doubts: string[] = [];

    // the items: description lines, then "qty amount [tax code]" (sometimes on the same line)
    const h = L.findIndex((l) => /^DESCRIPTION\b/i.test(l));
    const e = L.findIndex((l, i) => i > h && /^TOTAL EXCL/i.test(l));
    const items: { desc: string; qty: number; amt: number }[] = [];
    let desc: string[] = [];
    if (h >= 0 && e > h) {
      for (const l of L.slice(h + 1, e)) {
        const m = l.match(/^(.*?)(?:^|\s)(\d+(?:\.\d+)?)\s+([\d,]+\.\d{2})(?:\s+[A-Z])?$/);
        if (m) { items.push({ desc: [...desc, m[1]].join(' ').trim(), qty: +m[2], amt: num(m[3]) }); desc = []; } else desc.push(l);
      }
      if (desc.join('').trim()) doubts.push('part of the item list could not be read');
    } else doubts.push('the item list could not be found');

    // the amounts must add up to the printed total: as line totals, or as unit prices × quantity
    let amounts: number[] = [];
    const sumA = items.reduce((a, x) => a + x.amt, 0), sumQ = items.reduce((a, x) => a + x.amt * x.qty, 0);
    if (items.length && Math.abs(sumA - net) < 0.5) amounts = items.map((x) => x.amt);
    else if (items.length && Math.abs(sumQ - net) < 0.5) amounts = items.map((x) => r2(x.amt * x.qty));
    else if (items.length) doubts.push('the item amounts do not add up to the total');
    // tax is part of what was paid: spread it over the items so the lines add up to the total with tax
    if (amounts.length && net > 0 && Math.abs(total - net) >= 0.01) {
      const k = total / net;
      amounts = amounts.map((a) => r2(a * k));
      amounts[amounts.length - 1] = r2(amounts[amounts.length - 1] + total - amounts.reduce((a, b) => a + b, 0));
    }
    const its = amounts.length ? items.map((x, i) => ({ desc: x.desc, amount: amounts[i] })) : [{ desc: items.map((x) => x.desc).join(', ') || 'Legal receipt ' + docNo, amount: total }];
    const { out, unknown } = placeLines(its, docPlates, fleet, typeOf(vendor));

    if (!total) doubts.push('no total printed');
    if (!date) doubts.push('no date printed');
    if (unknown.length) doubts.push(unknown.join(', ') + (unknown.length > 1 ? ' are' : ' is') + ' not in the FCL fleet');
    if (out.some((l) => !l.plate)) doubts.push('no FCL truck named on ' + (out.length > 1 ? 'every item' : 'it'));
    if (currency && currency !== 'TZS') doubts.push('the amount is in ' + currency);
    return { dir, form: 'tra', vendor, customer, docNo, date, currency: currency || 'TZS', lines: out, total, doubt: doubts.join('; ') };
  }

  /* ---------- any other PDF: pre-filled for a person to check ---------- */
  const LABELS = [/\b(grand total|total amount due|amount due|total due|total payable|balance due|total amount|total incl\w*(?: of)?(?: tax| vat)?)\b/i, /\btotal\b/i];
  let total = 0;
  for (const re of LABELS) {
    for (const l of L) {
      if (!re.test(l) || (re === LABELS[1] && /\b(sub\s?-?total|vat|tax|discount|qty|quantity)\b/i.test(l))) continue;
      const m = l.slice(l.search(re)).match(/([\d,]{1,15}\.\d{1,2}|\d{1,3}(?:,\d{3})+|\d{3,12})(?!.*\d)/);
      if (m && num(m[1]) > 0) total = num(m[1]); // the last one written under the label
    }
    if (total) break;
  }
  const money = total > 0 || /\b(invoice|receipt|risiti|amount|total|paid|payment|bill)\b/i.test(all);
  if (!money) return { ...blank, doubt: 'No amount in this PDF.' };
  const vendor = L.find((l) => /[A-Za-z]{3}/.test(l) && !/^(tax\s+)?(invoice|receipt|cash sale|bill|quotation|proforma|statement)\b/i.test(l) && l.length <= 60) || '';
  const customer = (all.match(/\b(?:bill(?:ed)? to|customer(?: name)?|client)\s*:?\s*(.+)/i)?.[1] || '').trim().slice(0, 80);
  const docNo = all.match(/\b(?:invoice|receipt|bill|voucher|document)\s*(?:no\.?|number|#)\s*:?\s*([A-Z0-9][A-Z0-9/-]*)/i)?.[1] || '';
  const date = dateOf(all);
  const dir: PdfRead['dir'] = FCL_NAME.test(vendor) && !FCL_NAME.test(customer) ? 'income' : 'expense';
  // the type from the lines naming a truck (else the vendor), the description from vendor and number
  const typ = typeOf(vendor)(L.filter((l) => platesIn(l).length).join(' ') || vendor);
  const { out } = placeLines([{ desc: (vendor || 'PDF document') + (docNo ? ' ' + docNo : ''), amount: total }], docPlates, fleet, () => typ);
  const why = [/\b(quotation|proforma|pro-forma|statement)\b/i.test(all) ? 'it looks like a quotation or statement, not a payment' : '', total ? '' : 'no total found', currency ? '' : 'no currency printed'].filter(Boolean);
  return { dir, form: 'other', vendor, customer, docNo, date, currency, lines: out, total, doubt: 'Not a TRA legal receipt, so the app filled in what it could' + (why.length ? ' (' + why.join('; ') + ')' : '') + '. Check it against the PDF.' };
}
