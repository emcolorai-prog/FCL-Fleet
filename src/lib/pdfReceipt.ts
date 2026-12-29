/* A PDF posted in an FCL WhatsApp group, read from the text inside the file (the server pulls the text
   out; server/whatsapp/pdf.ts). Strict on purpose ("no mispicking"): a value is taken only when the
   document states it plainly, and when anything is unsure the PDF goes to Receipts & expenses ›
   Needs checking for a person, with the file attached, instead of being guessed.
   - TRA legal receipts (EFD/VFD: "*** START OF LEGAL RECEIPT ***", "TOTAL INCLUSIVE OF TAX") have a fixed
     layout and are read field by field; the item amounts must add up to the printed total.
   - A legal receipt FCL itself issued (Fidahussein & Company, to a customer) is money IN for the truck,
     never an expense. Anything else FCL was given is an expense.
   - Other PDFs (supplier invoices) are taken when the printed amounts prove the total (items, or subtotal +
     tax); a statement, a quotation or an unproven total is pre-filled for checking.
   - FCL's own LPOs (Local Purchase Orders to a supplier) are orders, not payments: pre-filled with the
     supplier, items and total, always for checking, so the supplier's invoice is not counted twice.
   No browser or database code: the server uses it. */
import type { RType } from './receiptTypes';
import { guessType } from './waExpenseRead';

export interface PdfLine { plate: string; amount: number; description: string; type: RType }
export interface PdfRead {
  /** expense: FCL paid it. income: FCL issued it (its own receipt to a customer). none: not a money document. */
  dir: 'expense' | 'income' | 'none';
  form: 'tra' | 'other' | 'lpo' | 'scanned';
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

/* trucks written by number only, as on FCL's LPOs: "T709,705,209,219" (the letters left out) */
const PLATE_LIST = /\bT\s?(\d{3})((?:\s?[,/&]\s?\d{3})+)\b(?!\s?[A-Z]{3}\b)/gi;
/** The plates in a number-only list, each matched to the one fleet truck with those digits; a number
    with no truck, or with two, is returned in `unsure` ("T 209"), never guessed. */
export function plateList(s: string, fleet: Set<string>): { plates: string[]; unsure: string[] } {
  const plates: string[] = [], unsure: string[] = [];
  for (const m of s.matchAll(PLATE_LIST)) {
    for (const n of [m[1], ...m[2].split(/[,/&]/).map((x) => x.trim()).filter(Boolean)]) {
      const hit = [...fleet].filter((p) => p.slice(2, 5) === n);
      if (hit.length === 1) { if (!plates.includes(hit[0])) plates.push(hit[0]); } else if (!unsure.includes('T ' + n)) unsure.push('T ' + n);
    }
  }
  return { plates, unsure };
}

/* the words scanner apps print on every page ("AnyScanner"): not text of the document */
const SCANNER = /\b(any\s?scanner|cam\s?scanner|tap\s?scanner|genius scan|adobe scan|microsoft lens|scanned (?:with|by) [\w ]{2,20}|scan)\b/gi;

/** "TRANSIT GOODS (COPPER) - T 217 ERQ" → "Transit goods (copper)". */
export function tidyItem(s: string) {
  const t = s.replace(PLATE, ' ').replace(PLATE_LIST, ' ').replace(/([-–])\s*[-–]/g, '$1').replace(/\s*[-–:,/]\s*$/, '').replace(/^\s*[-–:,/]\s*/, '').replace(/\s{2,}/g, ' ').trim();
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
    const list = plateList(it.desc, fleet);
    const own = [...new Set([...platesIn(it.desc), ...list.plates])];
    own.filter((p) => !fleet.has(p)).forEach((p) => unknown.add(p));
    list.unsure.forEach((p) => unknown.add(p));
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
  if (L.join(' ').replace(SCANNER, ' ').replace(/\W/g, '').length < 20) return { ...blank, form: 'scanned', doubt: 'The PDF has no text the app can read (a scan or photo, or a damaged file). Fill in the amount and truck from the file' };

  const all = L.join('\n');
  const known = (ps: string[]) => ps.filter((p) => fleet.has(p));
  const docPlates = known([...new Set([...platesIn(all + '\n' + extra), ...plateList(all + '\n' + extra, fleet).plates])]);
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
  // item rows "description qty unit-price line-total" (the line total must be qty × price)
  const items: { desc: string; amount: number }[] = [];
  for (const l of L) {
    const m = l.match(/^(.*?[A-Za-z].*?)\s+(\d+(?:\.\d+)?)\s+([\d,]+\.\d{2})\s+([\d,]+\.\d{2})$/);
    if (m && Math.abs(+m[2] * num(m[3]) - num(m[4])) < 1) items.push({ desc: m[1], amount: num(m[4]) });
  }
  const itemSum = r2(items.reduce((a, x) => a + x.amount, 0));
  // a totals block printed apart from its labels ("678,305.00 / 122,094.90 / 800,399.90" … "TAS VAT TOTAL"):
  // three amounts in a row where the first two add up to the third are subtotal, tax and total
  const alone = L.filter((l) => /^[\d,]+\.\d{2}$/.test(l)).map(num);
  let net = 0;
  for (let i = 0; i + 2 < alone.length; i++) {
    const [a, b, c] = alone.slice(i, i + 3);
    if (a > 0 && b > 0 && Math.abs(a + b - c) < 0.5 && (!total || Math.abs(c - total) < 0.5)) { net = a; total = c; break; }
  }
  if (!total && itemSum > 0 && alone.some((x) => Math.abs(x - itemSum) < 0.5)) total = itemSum;
  if (!net) net = total;

  const lpo = /\blocal purchase order\b|\bL\.?P\.?O\.?\s*(?:no|number|#)\b/i.test(all);
  const money = total > 0 || /\b(invoice|receipt|risiti|amount|total|paid|payment|bill)\b/i.test(all);
  if (!money) return { ...blank, doubt: 'No amount in this PDF.' };
  // an LPO is FCL's own order: the supplier is the one it is addressed to ("Dr/Cr To" + the next line)
  const to = lpo ? L.findIndex((l) => /^(dr\s?\/\s?cr\s+to|supplier|to)\b\s*:?/i.test(l)) : -1;
  const vendor = (to >= 0 ? L[to + 1]?.replace(/\s+(date|lpo\s*no|tin\s*no|vat\s*no|currency|p\.?\s?o\.?\s*box)\b.*$/i, '').trim() : '')
    || L.find((l) => /[A-Za-z]{3}/.test(l) && !/^(tax\s+)?(invoice|receipt|cash sale|bill|quotation|proforma|statement|dr\s?\/\s?cr)\b/i.test(l) && l.length <= 60) || '';
  const customer = lpo ? '' : (all.match(/\b(?:bill(?:ed)? to|customer(?: name)?|client)\s*:?\s*(.+)/i)?.[1] || '').trim().slice(0, 80);
  const docNo = all.match(/\b(?:invoice|receipt|bill|voucher|document|lpo|p\.?o\.?)\s*(?:no\.?|number|#)\s*:?\s*([A-Z0-9][A-Z0-9/-]*)/i)?.[1] || '';
  const date = dateOf(all);
  const dir: PdfRead['dir'] = !lpo && FCL_NAME.test(vendor) && !FCL_NAME.test(customer) ? 'income' : 'expense';
  const byItem = items.length > 0 && Math.abs(itemSum - net) < 0.5 && total > 0;
  let its: { desc: string; amount: number }[];
  if (byItem) {
    // the items add up: one line each, with the tax spread over them so the lines add up to the total
    const k = net > 0 ? total / net : 1;
    const amounts = items.map((x) => r2(x.amount * k));
    amounts[amounts.length - 1] = r2(amounts[amounts.length - 1] + total - amounts.reduce((a, b) => a + b, 0));
    its = items.map((x, i) => ({ desc: x.desc, amount: amounts[i] }));
  } else its = [{ desc: (vendor || 'PDF document') + (lpo ? ' LPO' : '') + (docNo ? ' ' + docNo : ''), amount: total }];
  // the type from each item (else from the lines naming a truck, else the vendor)
  const fallback = typeOf(vendor)(L.filter((l) => platesIn(l).length).join(' ') || vendor);
  const { out, unknown } = placeLines(its, docPlates, fleet, (d) => { const t = guessType(d); return t !== 'Other' ? t : fallback; });
  if (byItem && (lpo || docNo)) out.forEach((l) => { l.description += ' (' + [lpo ? 'LPO' : '', docNo].filter(Boolean).join(' ') + ')'; });
  // proof that the total is the total: the items add up to it, or subtotal + tax does
  const proven = byItem || (net > 0 && total - net > 0.5);
  const why = [
    /\b(quotation|proforma|pro-forma|statement)\b/i.test(all) ? 'it looks like a quotation or statement, not a payment' : '',
    total ? '' : 'no total found', currency ? '' : 'no currency printed', date ? '' : 'no date found',
    dir === 'income' ? 'it is FCL’s own invoice to a customer, not a receipt for money received' : '',
    total && !proven && !items.length ? 'the total could not be checked against the items' : '',
    items.length && total && !byItem ? 'the item amounts (' + itemSum.toLocaleString('en-US') + ') do not match the printed totals, so only the printed total is used' : '',
    unknown.length ? unknown.join(', ') + (unknown.length > 1 ? ' are' : ' is') + ' not a known FCL truck' : '',
  ].filter(Boolean);
  return { dir, form: lpo ? 'lpo' : 'other', vendor, customer, docNo, date, currency, lines: out, total, doubt: why.join('; ') };
}
