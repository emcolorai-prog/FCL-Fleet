/* Reading FCL WhatsApp group messages into expense lines per truck (no browser or database code,
   so the server uses it too: server/whatsapp/agent.ts stores each new money message as an expense).
   Moved out of waExpenses.ts unchanged, plus pure stand-ins for newLine / blankReceipt. */
import type { WaMsg } from './waAgents';
import type { RLine, RType, Receipt } from './receiptTypes';

const rid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
const newLine = (p: Partial<RLine> = {}): RLine => ({ id: rid(), type: 'Other', plate: '', amount: 0, currency: '', litres: 0, description: '', payee: '', ...p });
const blankReceipt = (p: Partial<Receipt> = {}): Receipt => {
  const now = new Date().toISOString();
  const r: Receipt = { id: 'RC-' + rid().toUpperCase(), created: now, updated: now, source: 'photo', files: [], text: '', kind: '', vendor: '', docNo: '', date: '', country: '', place: '', driver: '', lines: [], total: 0, notes: '', ai: 'manual', aiMsg: '', confidence: '', checked: false, ...p };
  return r;
};

export interface WxLine { key: string; type: RType; plates: string[]; label: string; amount: number; currency: string; guessCur: boolean; each: boolean }
export interface WxPay { ref: string; amount: number; to: string; t: number; fee: number }
export interface WxItem {
  id: string; msg: WaMsg; kind: 'request' | 'payment';
  lines: WxLine[];
  /** The M-Pesa confirmation that paid this request, when one was posted. */
  paid: WxPay | null;
  plates: string[]; total: number; currency: string;
}

/* ---------- reading one message ---------- */
const PLATE = /\bT\s?(\d{3})\s{0,2}([A-Z]{3})\b/gi;
const plateOf = (a: string, b: string) => 'T ' + a + ' ' + b.toUpperCase();
/* amounts: "450,000", "Tsh 70,000", "70,000/=", "$50", "USD 100", "K3,000", "6,000kwacha", "100 kwacha", "20k" */
const AMT = /(\$|usd|tsh|tzs|zmw|\bk(?=\s?\d))?\s?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(\s?k\b)?\s?(\/=|\/-|tsh|tzs|usd|zmw|kwacha|\$)?/gi;
const EQ = /(?<!\/)=/;
const lastEq = (s: string) => { let i = -1; for (const m of s.matchAll(/(?<!\/)=/g)) i = m.index ?? i; return i; };
/* guards and security are their own cost: the line above ("we asked the police…") does not name it */
const OWN_OTHER = /\b(security|guard\w*|ulinzi|walinzi|watchm\w*|remaining|recovered)\b/i;
const NOT_MONEY_AFTER = /^\s*(l\b|lit|ltr|lts|pcs?\b|pics?\b|km|kg|days?\b|hrs?\b|tons?\b|mt\b|%)/i;
const SKIP_LINE = /\b(remaining|recovered|jumla|total|balance|less|deduct\w*|decuct\w*|dedact\w*|deni|rate|price|per litre|1\s?litre|out of)\b|\?\s*$/i;
/* "600 kwacha per day" in a sentence is a rate, not a cost (the cost is the line with "=") */
const RATE = /\bper\s+(day|truck|litre|trip|person)\b|@\s*1?\s*days?\b/i;
/* right after an amount: "per day", "@1 day", "/day", or " day" when "@1" was cleaned away with the @mentions */
const rateAfter = (s: string) => RATE.test(s) || /^\s*(@\s*\d?\s*|\/\s*|a\s+)?(day|siku)\b/i.test(s);
/* "T384", "t795", "truck 413": the number alone names a fleet truck when only one truck has it */
const SHORT = /\b(?:[Tt]\s?|truck\s+|gari\s+|lori\s+)(\d{3})\b(?![,.]\d)(?!\s{0,2}[A-Za-z]{3}\b)/gi;
/* "T205,221, 701" or "T 709, 708, 707 ,705 EPB": several trucks, not an amount */
const MONEYISH = /\d{1,3}(?:,\d{3})+|\b(?:tsh|tzs|usd|zmw|kwacha)\b|\$|\/=|\/-/i;
const LIST = /\b[Tt]\s?(\d{3})((?:\s*,\s*\d{3}(?!\d))+)(?:\s*([A-Za-z]{3})\b)?/g;
/* "Turubai 10000", "Fine 517": a plain number straight after a cost word is an amount */
const COST_WORD = /\b(tra|turubai|fine|faini|mzani|mizani|kupanga|parking|machine|fundi|toll|council|police|polisi|allowance|posho|chakula|food|boda|tyre|repair|docs?)\s*[:=-]?\s*$/i;
/* "Dizeli liter 50 … 4,101/=": litres and a price per litre (the cost is litres × price) */
const LITRES = /(?:\b(?:lit(?:er|re|a)s?|ltrs?|lts)\s*[:=]?\s*(\d{2,4})\b)|(?:\b(\d{2,4})\s*(?:l\b|lit(?:er|re|a)?s?\b|ltrs?\b|lts\b))/i;
const PRICE_BAND: Record<string, [number, number]> = { TZS: [1500, 7000], ZMW: [15, 60], USD: [0.8, 3] };

const TYPE_WORDS: [RType, RegExp][] = [
  ['Fuel', /\b(service station|filling station|petrol station|puma|oryx|lake oil|zebra oil|gapco|engen)\b/i],
  ['Police fine', /\b(police|polisi|trafiki|traffic|fine|faini|penalty|penalt)/i],
  ['Weighbridge', /\b(mzani|mizani|overweight|mzan|weigh\s?bridge|gvm|axle)/i],
  ['Tyres', /\b(tyre|tire|puncture|tube|rim)/i],
  ['Parking', /\b(parking|park)\b/i],
  ['Border & permits', /\b(gate\s?pass|docs?|document|certificate|cheti|paper\s?work|inspector|permit|carbon\s?tax|customs|zra|tra|t1|bond|clearance|kingamuzi|e-?seal|seal|sticker|border|whisky|wisky|visa|immigration)\b/i],
  ['Road toll', /\b(toll|peage|council|tanroads?|checkpoint|manisapa|bridge)\b/i],
  ['Loading & offloading', /\b(mzigo|kupanga|kupakia|kupakua|kupakuwa|kushusha|lashing|offload\w*|loading fee|forklift|rearrangement|turubai|tarpaulin|kamba|ratchet|lashing straps?|belts?\s*\(?\d+\s?t\d|vigogo|jerk|tipping|discharge)/i],
  ['Repairs & parts', /\b(mechanic|fundi|ufundi|paint|rangi|kunyosha|body\s?work|filter|bulb|light|welding|electric|relay|mirror|kioo|align|service|spare|oil|clutch|brake|repair|fix\w*|gear|battery|spring|hose|towing|garage|bolt|bearing|radiator|adjuster|bush|pin\b|axel|shoe|door|window|connector|pipe|airdry|separator|tank|grease|greasing|wiper|wipes|horn|machine|laba|starter|alternator|pump|cleaner|sensor|separator)/i],
  ['Fuel', /\b(fuel|diesel|mafuta|sheli|filling station|petrol|litre|liter|ltr)/i],
  ['Driver & allowances', /\b(allowance|posho|food|chakula|transport|boda|bodaboda|bajaji|nauli|usafiri|medicine|hospital|handover|rescue|driver|salary|advance|accommodation|medic\w*|fare|lodging|guest)/i],
];
export const guessType = (s: string): RType => TYPE_WORDS.find(([, re]) => re.test(s))?.[0] || 'Other';

function curOf(s: string | undefined): string {
  const c = (s || '').toLowerCase().trim();
  if (!c) return '';
  if (c === '$' || c === 'usd') return 'USD';
  if (c === 'k' || c === 'kwacha' || c === 'zmw') return 'ZMW';
  return 'TZS'; // tsh, tzs, /=, /-
}

/* "Tsh 20,+000 ••• ••• 065": the export's phone masking ate the zeros of "20,000 0712…" */
const clean = (t: string) => t
  .replace(/(\d{1,3}),\+(000)\s?•+[\s•]*\d+[A-Z]*/g, '$1,$2 ')
  .replace(/\+\d{2,3}\s?•+[\s•]*\d+[A-Z]*/g, ' ').replace(/•+[\s•]*\d*/g, ' ')
  .replace(/@member|@\w+/g, ' ')
  .replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, ' ')
  .replace(/\b\d{1,2}[:.]\d{2}\s?(am|pm)?\b/gi, ' ')
  .replace(/\*/g, '');

const tidy = (s: string) => {
  const x = s.replace(PLATE, ' ').replace(/\b(tsh|tzs|usd|zmw|kwacha)\b|\/=|\/-|\$/gi, ' ').replace(/^[\s.,:;&\-•*>)(\d]+(?=[A-Za-z])/, '').replace(/[\s:=\->,.;(]+$/g, '').replace(/\s+[:,]?\s*[a-z]$/i, '').replace(/[()]\s*[()]/g, '').replace(/\s{2,}/g, ' ').trim();
  return x ? x[0].toUpperCase() + x.slice(1, 70) : '';
};

let H = 0;
export const hash = (s: string) => { H = 0; for (let k = 0; k < s.length; k++) H = (H * 31 + s.charCodeAt(k)) | 0; return (H >>> 0).toString(36); };

const title = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).trim();
/** M-Pesa / Mixx confirmation (or an NMB bank transfer notice) posted in the group. */
export function payment(m: WaMsg): WxPay | null {
  const b = m.text.match(/transfer of TZS\s?([\d,]+(?:\.\d+)?)\s+to\s+([A-Z][A-Z .'-]+?)\s+initiated/i);
  if (b) return { ref: 'NMB transfer', amount: +b[1].replace(/,/g, ''), to: title(b[2]), t: m.t, fee: 0 };
  const x = m.text.match(/^\s*([A-Z0-9]{8,12})\s+Confirmed\.?\s*Tsh\s?([\d,]+(?:\.\d+)?)\s+(sent to|paid to)\s+([\s\S]*?)\s+on\s+\d{1,2}\/\d{1,2}\/\d{2}/i);
  if (!x) return null;
  const fee = m.text.match(/(?:Total fee|charged)\s*Tsh\s?([\d,]+(?:\.\d+)?)/i);
  let to = x[4].replace(/\+?\d{2,3}\s?•+[\s•]*\d+\s*-?\s*/g, '').replace(/^LIPA\s+/i, '').replace(/^TIPS-([\w ]+?) for account.*$/i, '$1 wallet').replace(/\s{2,}/g, ' ').trim();
  to = to.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  return { ref: x[1], amount: +x[2].replace(/,/g, ''), to, t: m.t, fee: fee ? +fee[1].replace(/,/g, '') : 0 };
}

export function request(m: WaMsg, fleet: Set<string>): WxLine[] {
  const ok = (p: string) => fleet.size === 0 || fleet.has(p);
  if (/\bupdates?\s+on\b|\bpls update|\bstatus\b/i.test(m.text) && m.text.length > 300) return []; // weekly status reports, not payments
  const text = clean(m.text);
  let rows = text.split(/\n/);
  // "T384" → the one fleet truck numbered 384 (none when two trucks share the number)
  const byNum = new Map<string, string | null>();
  fleet.forEach((p) => { const d = p.slice(2, 5); byNum.set(d, byNum.has(d) ? null : p); });
  const listOf = (x: RegExpMatchArray) => [x[1], ...x[2].split(',').map((d) => d.trim()).filter(Boolean)]
    .map((d) => (x[3] && fleet.has(plateOf(d, x[3])) ? plateOf(d, x[3]) : byNum.get(d))).filter((p): p is string => !!p);
  // every number must be a fleet truck: "T300,000" is money, not trucks 300 and 000
  const lists = (s: string) => [...s.matchAll(LIST)].filter((x) => listOf(x).length === 1 + x[2].split(',').filter((d) => d.trim()).length);
  const shortOf = (s: string) => [...lists(s).flatMap(listOf), ...[...s.replace(LIST, (t) => ' '.repeat(t.length)).matchAll(SHORT)].map((x) => byNum.get(x[1])).filter((p): p is string => !!p)];
  // "Kisarawe - 50,000\nT702EPB\nT383ERL\n\nAficd - 30,000\nT793ECE…": two or more amounts, each written right above
  // its own list of trucks: each amount belongs to the list under it, so it is read after that list.
  // (One amount above several lists is for all of them, as before.)
  const hasPlate = (r: string) => r.search(PLATE) >= 0 || shortOf(r).length > 0;
  const plateOnly = (r: string) => hasPlate(r) && !tidy(r.replace(LIST, ' ').replace(PLATE, ' ').replace(SHORT, ' ')).replace(/[^a-z0-9]/gi, '');
  const moneyRow = (r: string) => !hasPlate(r) && MONEYISH.test(r.replace(PLATE, ' '));
  const firstMoney = rows.findIndex(moneyRow), firstPlate = rows.findIndex(hasPlate);
  const filled = rows.filter((r) => r.trim());
  const heads = filled.filter(moneyRow);
  const ownList = heads.length >= 2 && filled.every((r, i) => !moneyRow(r) || (i + 1 < filled.length && plateOnly(filled[i + 1])));
  if (ownList && firstMoney >= 0 && firstPlate > firstMoney) {
    const re: string[] = []; let held: string[] = []; let inList = false;
    for (const r of rows) {
      if (moneyRow(r)) { if (inList) { re.push(...held); held = []; inList = false; } held.push(r); continue; }
      if (plateOnly(r)) { inList = true; re.push(r); continue; }
      if (!r.trim()) { re.push(r); continue; }
      if (inList) { re.push(...held); held = []; inList = false; }
      if (held.length) held.push(r); else re.push(r);
    }
    re.push(...held);
    rows = re;
  }
  const msgPlates = [...new Set([...m.plates.filter(ok), ...shortOf(text)])];
  const msgCur = curOf(text.match(/\$|\b(usd|tsh|tzs|zmw|kwacha)\b|\/=|\/-/i)?.[0]);
  // FCL rule: one amount for several trucks is shared between them, unless the message says "each"
  const each = /\b(each|per truck|kila gari|kila moja)\b/i.test(text);
  const out: WxLine[] = [];
  let cur: string[] = [];
  let named = false;
  let bare = false; // the row before was only truck numbers: a list of trucks ("NAKONDE BORDER:\nT204ERQ\nT207ERQ…")
  let prevText = '';
  const rates = new Set<string>(); // lines that are only a day rate ("parking 5$ per day")
  rows.forEach((row, ri) => {
    const lp = [...new Set([...[...row.matchAll(PLATE)].map((x) => plateOf(x[1], x[2])), ...shortOf(row)])];
    const onlyPlates = lp.length > 0 && !tidy(row.replace(LIST, ' ').replace(PLATE, ' ').replace(SHORT, ' ')).replace(/[^a-z0-9]/gi, '');
    if (lp.length) { cur = bare && onlyPlates ? [...new Set([...cur, ...lp])] : lp; named = true; }
    // a truck number we cannot place ("T384" when two trucks share 384): its amounts get no truck, never another one
    else if ([...row.matchAll(SHORT)].length) { cur = []; named = true; }
    if (row.trim()) bare = onlyPlates;
    const body = row.replace(LIST, (t) => (lists(t).length ? ' ' : t)).replace(PLATE, ' ').replace(SHORT, (s, d) => (byNum.get(d) ? ' ' : s));
    if (SKIP_LINE.test(body)) {
      // "8days parking 5$ per day\n120$ total": the total is the cost, not the rate above it
      if (/\b(jumla|total)\b/i.test(body) && out.length && out.every((o) => rates.has(o.key))) {
        const a = [...body.matchAll(AMT)].find((x) => x[2] && (x[1] || x[4] || x[2].includes(',')));
        if (a) out.splice(0, out.length, { ...out[0], amount: +a[2].replace(/,/g, ''), currency: curOf(a[1] || a[4]) || out[0].currency, label: out[0].label + ' (total)', each: false });
      }
      prevText = ''; return;
    }
    // "20,000/=" is how shillings are written, not an equals sign
    if (RATE.test(body) && !EQ.test(body) && EQ.test(text)) return;
    const eq = lastEq(body);
    const found: { n: number; c: string; at: number; len: number }[] = [];
    const left: number[] = [];
    for (const a of body.matchAll(AMT)) {
      const raw = a[2]; const pre = a[1]; const k = a[3]; const post = a[4];
      if (!raw) continue;
      const after = body.slice((a.index || 0) + a[0].length);
      if (!post && NOT_MONEY_AFTER.test(after)) continue;
      let n = +raw.replace(/,/g, '');
      let c = curOf(pre || post);
      // "Turubai 10000", "Fine 517" (in a kwacha message): a plain number right after a cost word
      if (!c && !raw.includes(',') && !a[3] && /^[1-9]\d{2,6}$/.test(raw) && msgCur && COST_WORD.test(body.slice(0, a.index || 0))) c = msgCur === 'TZS' && n < 1000 ? '' : msgCur;
      if (k) n *= 1000;
      const comma = raw.includes(',');
      if (!c && !comma && !k) continue; // "2 pics", "day 19", "T 32"
      if (c === 'TZS' && n < 500) continue;
      if (!c && n < 1000) continue;
      if (!n || n > 5e8) continue;
      if (eq >= 0 && (a.index || 0) < eq) { left.push(n); continue; } // "K600 × 5 days = K3,000": only the result counts
      found.push({ n, c, at: a.index || 0, len: a[0].length });
    }
    // "K3,000 × 2 trucks = 6,000" builds on the line above: the earlier step is not a separate cost
    if (found.length && left.length) for (let k = out.length - 1; k >= 0; k--) if (left.includes(out[k].amount)) out.splice(k, 1);
    if (!found.length) { const t = tidy(body); if (t.length > 2) prevText = t; return; }
    // "50,000 per day … 100,000/=", "30,000 parking 2 days 15,000": a day rate next to its total is not a second cost
    if (found.length > 1) {
      const counts = [...body.matchAll(/\b(\d{1,2})\s*(?:days?|siku|people|watu|trucks?|x)\b|\bx\s*(\d{1,2})\b/gi)].map((x) => +(x[1] || x[2]));
      for (let k = found.length - 1; k >= 0 && found.length > 1; k--) {
        const f = found[k];
        const perDay = rateAfter(body.slice(f.at + f.len, f.at + f.len + 14));
        const times = counts.some((c) => c > 1 && found.some((g) => g !== f && Math.abs(g.n - f.n * c) < 1));
        if (perDay || times) found.splice(k, 1);
      }
      // "700 kwacha @1 day … or 1,200 kwacha per day": only rates offered, nothing paid
      const f0 = found[0];
      if (found.length === 1 && rateAfter(body.slice(f0.at + f0.len, f0.at + f0.len + 14)) && /\b(options?|or)\b/i.test(body)) found.length = 0;
    }
    let label = tidy((eq >= 0 ? body.slice(0, eq) : body).replace(SHORT, " ").replace(/[×x]\s*\d*\s*(days?|trucks?)\b/gi, ' ').replace(/\b\d+\s*(days?|trucks?|siku)\b/gi, ' ').replace(AMT, (s) => (/\d/.test(s) ? ' ' : s)));
    if (label.replace(/[^a-z]/gi, '').length < 3 || /^(kiasi|ankara|amount|payment|paid|sum|cash|tsh|money)$/i.test(label)) label = prevText || rows.map((r) => tidy(r.replace(PLATE, ' ').replace(AMT, (s) => (/\d/.test(s) ? ' ' : s)))).find((r) => r.replace(/[^a-z]/gi, '').length > 2) || 'Payment';
    // the line's own words decide the type; a short line ("20,000") takes the words above it, then the whole message
    let type = guessType(label);
    if (type === 'Other' && !OWN_OTHER.test(body) && !/\b(security|guard\w*|ulinzi|walinzi)\b/i.test(text)) type = guessType(prevText);
    if (found.length === 1 && rateAfter(body.slice(found[0].at + found[0].len, found[0].at + found[0].len + 14))) rates.add(m.i + ':' + ri + ':0');
    found.forEach((f, fi) => {
      out.push({
        key: m.i + ':' + ri + ':' + fi, type, plates: named ? cur : msgPlates, label,
        amount: f.n, currency: f.c || 'TZS', guessCur: false, each, // FCL rule: no currency written = TZS
      });
    });
  });
  // a closing line that only repeats the sum ("Tsh 110,000" after 40+20+20+30) is not another cost
  const times = (l: WxLine) => (l.each && l.plates.length > 1 ? l.plates.length : 1);
  if (out.length >= 2) {
    const last = out[out.length - 1];
    const before = out.slice(0, -1).filter((l) => l.currency === last.currency);
    const rest = before.reduce((a, l) => a + l.amount * times(l), 0);
    // "Sorted - 10,000 each" for 8 trucks, then "80,000": the total again
    if ((before.length >= 2 || before.some((l) => times(l) > 1)) && Math.abs(rest - last.amount) < 1) out.pop();
  }
  // a one-amount message ("Boda … 8,000/="): its other words say what it was for
  if (out.length && new Set(out.map((o) => o.key.split(':')[1])).size === 1 && out.every((o) => o.type === 'Other') && text.length < 200 && !OWN_OTHER.test(text)) { const t = guessType(text.replace(PLATE, ' ')); out.forEach((o) => (o.type = t)); }
  // litres and a price per litre ("liter 50 … 4,101/="): the cost is litres × price
  const L = text.match(LITRES); const lit = L ? +(L[1] || L[2]) : 0;
  if (lit && out.length === 1) {
    const o = out[0]; const band = PRICE_BAND[o.currency];
    if (band && o.amount >= band[0] && o.amount <= band[1]) { o.label = (o.label === 'Payment' ? 'Fuel' : o.label) + ` (${lit} L × ${o.amount.toLocaleString('en-US')})`; o.amount = Math.round(lit * o.amount * 100) / 100; o.type = 'Fuel'; }
  }
  return out.length > 14 ? [] : out; // long status reports with many numbers are not payment requests
}

export function item(m: WaMsg, kind: WxItem['kind'], lines: WxLine[], paid: WxPay | null = null): WxItem {
  const tot: Record<string, number> = {};
  lines.forEach((l) => { tot[l.currency] = (tot[l.currency] || 0) + l.amount * (l.each && l.plates.length > 1 ? l.plates.length : 1); });
  const [currency, total] = Object.entries(tot).sort((a, b) => b[1] - a[1])[0] || ['', 0];
  return { id: 'wa-' + Math.round(m.t / 6e4).toString(36) + '-' + hash(m.g + m.text), msg: m, kind, lines, paid, plates: [...new Set(lines.flatMap((l) => l.plates))], total, currency };
}

/* ---------- into Receipts & expenses ---------- */
export const shortGroup = (g: string) => g.replace(/^FCL\s*-\s*/i, '').replace(/\s*\/\s*/g, ' / ').replace(/\bAGENTBORDER\b/i, 'border').replace(/\s{2,}/g, ' ').replace(/\b([A-Z])([A-Z]+)\b/g, (_, a, b) => a + b.toLowerCase()).replace(/\bDrc\b/, 'DRC').replace(/\bKhl\b/, 'KHL').replace(/\bFcl\b/, 'FCL').trim();
export const dayOf = (t: number) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Africa/Dar_es_Salaam' });

export function toReceipt(x: WxItem, checked: boolean): Receipt {
  const lines: RLine[] = [];
  x.lines.forEach((l) => {
    const ps = l.plates.length ? l.plates : [''];
    const split = ps.length > 1 && !l.each; // FCL rule: one amount for several trucks is shared equally
    ps.forEach((p) => lines.push(newLine({
      type: l.type, plate: p, currency: l.currency, amount: split ? Math.round(l.amount / ps.length) : l.amount,
      description: l.label + (split ? ` (share of ${l.amount.toLocaleString('en-US')} for ${ps.length} trucks)` : ''), payee: x.paid?.to || '',
    })));
  });
  return blankReceipt({
    source: 'text', text: x.msg.text, kind: 'whatsapp', vendor: shortGroup(x.msg.g), driver: '', date: dayOf(x.msg.t), docNo: x.paid?.ref || '',
    country: /zambia|tunduma|nakonde/i.test(x.msg.g) && x.currency === 'ZMW' ? 'Zambia' : /drc/i.test(x.msg.g) && x.currency === 'USD' ? 'DRC' : x.currency === 'TZS' ? 'Tanzania' : '',
    lines, notes: '', ai: 'read', confidence: '', checked,
    wa: { id: x.id, g: x.msg.g, who: x.msg.who, t: x.msg.t, paid: x.paid ? x.paid.ref + ' · ' + x.paid.to : '' },
  });
}

