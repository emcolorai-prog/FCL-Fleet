/* Expenses picked up automatically from FCL's WhatsApp groups.
   The ops team already writes every cost in the groups ("T939EQK, Return allowance : 450,000",
   "Mzan: 20,000", "$35 each", "6,000 kwacha for both trucks") and posts the M-Pesa confirmation when it
   is paid. This reads those messages into expense lines per truck, matches each request to its M-Pesa
   payment, and lets a person add them to Receipts & expenses (or mark them "not an expense").
   Runs in the browser over the copy of the groups in the data file; nothing is sent anywhere. */
import { useSyncExternalStore } from 'react';
import type { FclRaw } from '../data/types';
import { waMessages, type WaMsg } from './waAgents';
import { toast } from '../components/overlays/toast';
import { supabase } from './supabase';
import { blankReceipt, newLine, type RLine, type RType, type Receipt } from './receipts';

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
const PLATE = /\bT\s?(\d{3})\s?([A-Z]{3})\b/gi;
const plateOf = (a: string, b: string) => 'T ' + a + ' ' + b.toUpperCase();
/* amounts: "450,000", "Tsh 70,000", "70,000/=", "$50", "USD 100", "K3,000", "6,000kwacha", "100 kwacha", "20k" */
const AMT = /(\$|usd|tsh|tzs|zmw|\bk(?=\s?\d))?\s?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(\s?k\b)?\s?(\/=|\/-|tsh|tzs|usd|zmw|kwacha|\$)?/gi;
const NOT_MONEY_AFTER = /^\s*(l\b|lit|ltr|lts|pcs?\b|pics?\b|km|kg|days?\b|hrs?\b|tons?\b|mt\b|%)/i;
const SKIP_LINE = /\b(jumla|total|balance|less|deduct\w*|deni|rate|price|per litre|1\s?litre|out of)\b|\?\s*$/i;
/* "600 kwacha per day" in a sentence is a rate, not a cost (the cost is the line with "=") */
const RATE = /\bper\s+(day|truck|litre|trip)\b|@\s*1?\s*days?\b/i;

const TYPE_WORDS: [RType, RegExp][] = [
  ['Police fine', /\b(police|polisi|trafiki|traffic|fine|faini|penalty|penalt)/i],
  ['Weighbridge', /\b(mzani|mizani|overweight|mzan|weigh\s?bridge|gvm|axle)/i],
  ['Tyres', /\b(tyre|tire|puncture|tube|rim)/i],
  ['Parking', /\b(parking|park)\b/i],
  ['Border & permits', /\b(gate\s?pass|docs?|document|permit|carbon\s?tax|customs|zra|tra|t1|bond|clearance|kingamuzi|e-?seal|seal|sticker|border|whisky|wisky|visa|immigration)\b/i],
  ['Road toll', /\b(toll|peage|council|tanroads?|checkpoint|manisapa|bridge)\b/i],
  ['Loading & offloading', /\b(lashing|offload\w*|loading fee|forklift|rearrangement|turubai|tarpaulin|kamba|vigogo|jerk|tipping|discharge)/i],
  ['Repairs & parts', /\b(mechanic|fundi|ufundi|filter|bulb|light|welding|electric|relay|mirror|kioo|align|service|spare|oil|clutch|brake|repair|fix\w*|gear|battery|spring|hose|towing|garage|bolt|bearing|radiator|adjuster|bush|pin\b|axel|shoe|door|window|connector|pipe|airdry|separator|tank|grease|greasing|wiper|wipes|horn|machine|laba|starter|alternator|pump|cleaner|sensor|separator)/i],
  ['Fuel', /\b(fuel|diesel|mafuta|sheli|filling station|petrol|litre|liter|ltr)/i],
  ['Driver & allowances', /\b(allowance|posho|food|chakula|transport|medicine|hospital|handover|rescue|driver|salary|advance|accommodation|medic\w*|fare|lodging|guest)/i],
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
const hash = (s: string) => { H = 0; for (let k = 0; k < s.length; k++) H = (H * 31 + s.charCodeAt(k)) | 0; return (H >>> 0).toString(36); };

const title = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()).trim();
/** M-Pesa / Mixx confirmation (or an NMB bank transfer notice) posted in the group. */
function payment(m: WaMsg): WxPay | null {
  const b = m.text.match(/transfer of TZS\s?([\d,]+(?:\.\d+)?)\s+to\s+([A-Z][A-Z .'-]+?)\s+initiated/i);
  if (b) return { ref: 'NMB transfer', amount: +b[1].replace(/,/g, ''), to: title(b[2]), t: m.t, fee: 0 };
  const x = m.text.match(/^\s*([A-Z0-9]{8,12})\s+Confirmed\.?\s*Tsh\s?([\d,]+(?:\.\d+)?)\s+(sent to|paid to)\s+([\s\S]*?)\s+on\s+\d{1,2}\/\d{1,2}\/\d{2}/i);
  if (!x) return null;
  const fee = m.text.match(/(?:Total fee|charged)\s*Tsh\s?([\d,]+(?:\.\d+)?)/i);
  let to = x[4].replace(/\+?\d{2,3}\s?•+[\s•]*\d+\s*-?\s*/g, '').replace(/^LIPA\s+/i, '').replace(/^TIPS-([\w ]+?) for account.*$/i, '$1 wallet').replace(/\s{2,}/g, ' ').trim();
  to = to.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
  return { ref: x[1], amount: +x[2].replace(/,/g, ''), to, t: m.t, fee: fee ? +fee[1].replace(/,/g, '') : 0 };
}

function request(m: WaMsg, fleet: Set<string>): WxLine[] {
  const ok = (p: string) => fleet.size === 0 || fleet.has(p);
  if (/\bupdates?\s+on\b|\bpls update|\bstatus\b/i.test(m.text) && m.text.length > 300) return []; // weekly status reports, not payments
  const text = clean(m.text);
  const rows = text.split(/\n/);
  const msgPlates = m.plates.filter(ok);
  // FCL rule: one amount for several trucks is shared between them, unless the message says "each"
  const each = /\b(each|per truck|kila gari|kila moja)\b/i.test(text);
  const out: WxLine[] = [];
  let cur: string[] = [];
  let prevText = '';
  rows.forEach((row, ri) => {
    const lp = [...new Set([...row.matchAll(PLATE)].map((x) => plateOf(x[1], x[2])))]; // a section header (even a plate typed slightly wrong) starts a new truck
    if (lp.length) cur = lp;
    const body = row.replace(PLATE, ' ');
    if (SKIP_LINE.test(body)) { prevText = ''; return; }
    if (RATE.test(body) && !body.includes('=') && /=/.test(text)) return;
    const eq = body.lastIndexOf('=');
    const found: { n: number; c: string; at: number; len: number }[] = [];
    const left: number[] = [];
    for (const a of body.matchAll(AMT)) {
      const raw = a[2]; const pre = a[1]; const k = a[3]; const post = a[4];
      if (!raw) continue;
      const after = body.slice((a.index || 0) + a[0].length);
      if (!post && NOT_MONEY_AFTER.test(after)) continue;
      let n = +raw.replace(/,/g, '');
      const c = curOf(pre || post);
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
    let label = tidy((eq >= 0 ? '' : body).replace(/[×x]\s*\d*\s*(days?|trucks?)\b/gi, ' ').replace(AMT, (s) => (/\d/.test(s) ? ' ' : s)));
    if (label.replace(/[^a-z]/gi, '').length < 3 || /^(kiasi|ankara|amount|payment|paid|sum|cash|tsh|money)$/i.test(label)) label = prevText || rows.map((r) => tidy(r.replace(AMT, (s) => (/\d/.test(s) ? ' ' : s)))).find((r) => r.replace(/[^a-z]/gi, '').length > 2) || 'Payment';
    found.forEach((f, fi) => {
      out.push({
        key: m.i + ':' + ri + ':' + fi, type: guessType(label) === 'Other' ? guessType(prevText) : guessType(label), plates: cur.length ? cur : msgPlates, label,
        amount: f.n, currency: f.c || 'TZS', guessCur: false, each, // FCL rule: no currency written = TZS
      });
    });
  });
  // a closing line that only repeats the sum ("Tsh 110,000" after 40+20+20+30) is not another cost
  if (out.length >= 3 && out.slice(0, -1).filter((l) => l.currency === out[out.length - 1].currency).length >= 2) {
    const last = out[out.length - 1];
    const rest = out.slice(0, -1).filter((l) => l.currency === last.currency).reduce((a, l) => a + l.amount, 0);
    if (Math.abs(rest - last.amount) < 1) out.pop();
  }
  return out.length > 14 ? [] : out; // long status reports with many numbers are not payment requests
}

/* ---------- the whole log ---------- */
let cache: { F: FclRaw; items: WxItem[] } | null = null;
export function waExpenses(F: FclRaw): WxItem[] {
  if (cache && cache.F === F) return cache.items;
  const { msgs, fleet } = waMessages(F);
  const reqs: WxItem[] = [];
  const pays: { p: WxPay; m: WaMsg; used: boolean }[] = [];
  msgs.forEach((m) => {
    const p = payment(m);
    if (p) { pays.push({ p, m, used: false }); return; }
    if (!/\d/.test(m.text)) return;
    const lines = request(m, fleet);
    if (!lines.length) return;
    reqs.push(item(m, 'request', lines));
  });
  // match each request to the M-Pesa payment for its total, posted within three days after it (same group first)
  const byAmt = new Map<number, typeof pays>();
  pays.forEach((x) => { const a = byAmt.get(x.p.amount) || []; a.push(x); byAmt.set(x.p.amount, a); });
  [...reqs].sort((a, b) => a.msg.t - b.msg.t).forEach((r) => {
    if (r.currency !== 'TZS') return;
    const cands = (byAmt.get(r.total) || []).filter((x) => !x.used && x.p.t >= r.msg.t - 36e5 && x.p.t <= r.msg.t + 3 * 864e5);
    cands.sort((a, b) => (+(a.m.g !== r.msg.g) - +(b.m.g !== r.msg.g)) || (a.p.t - b.p.t));
    if (cands[0]) { cands[0].used = true; r.paid = cands[0].p; }
  });
  // FCL's way (Hassan): the M-Pesa confirmation is posted right after the request it pays, in the same
  // group, without naming the truck, often for another amount (K450 paid as Tsh61,000). So a payment
  // still unmatched pays the group's latest unpaid request from the 3 hours before it.
  const byGroup = new Map<string, WxItem[]>();
  reqs.forEach((r) => (byGroup.get(r.msg.g) || byGroup.set(r.msg.g, []).get(r.msg.g)!).push(r));
  byGroup.forEach((list) => list.sort((a, b) => a.msg.t - b.msg.t));
  pays.filter((x) => !x.used).sort((a, b) => a.p.t - b.p.t).forEach((x) => {
    const list = byGroup.get(x.m.g) || [];
    let prev: WxItem | undefined;
    for (const r of list) { if (r.msg.t > x.p.t) break; prev = r; }
    if (prev && !prev.paid && x.p.t - prev.msg.t <= 3 * 36e5) { prev.paid = x.p; x.used = true; }
  });
  // payments nobody asked for in the groups are still money spent
  const lone = pays.filter((x) => !x.used).map((x) => item(x.m, 'payment', [{ key: x.m.i + ':pay', type: guessType(x.p.to), plates: [], label: 'M-Pesa payment to ' + x.p.to, amount: x.p.amount, currency: 'TZS', guessCur: false, each: false }], x.p));
  const items = [...reqs, ...lone].sort((a, b) => b.msg.t - a.msg.t);
  cache = { F, items };
  return items;
}

function item(m: WaMsg, kind: WxItem['kind'], lines: WxLine[], paid: WxPay | null = null): WxItem {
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

/* ---------- "not an expense": shared table wa_expense_hidden with Supabase, else this browser ---------- */
const DKEY = 'fcl.waExpenses.dismissed.v1';
let dismissed: Set<string> = (() => { try { return new Set<string>(JSON.parse(localStorage.getItem(DKEY) || '[]')); } catch { return new Set<string>(); } })();
const subs = new Set<() => void>();
const emitD = () => subs.forEach((f) => f());
let fetched = false;
async function loadHidden() {
  if (!supabase || fetched) return;
  fetched = true;
  const ids: string[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('wa_expense_hidden').select('id').range(from, from + 999);
    if (error) { fetched = false; return; }
    ids.push(...(data || []).map((x) => x.id as string));
    if (!data || data.length < 1000) break;
  }
  const local = [...dismissed].filter((id) => !ids.includes(id)); // hidden in this browser before Supabase: share them
  if (local.length) await supabase.from('wa_expense_hidden').upsert(local.map((id) => ({ id })));
  dismissed = new Set([...ids, ...local]); emitD();
}
export function setDismissed(ids: string[], on: boolean) {
  const before = dismissed;
  const next = new Set(dismissed);
  ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
  dismissed = next;
  localStorage.setItem(DKEY, JSON.stringify([...next]));
  emitD();
  if (supabase) {
    const q = on ? supabase.from('wa_expense_hidden').upsert(ids.map((id) => ({ id }))) : supabase.from('wa_expense_hidden').delete().in('id', ids);
    void q.then(({ error }) => { if (error) { dismissed = before; emitD(); toast('Not saved', error.message, 'error'); } });
  }
}
export const useDismissed = () => useSyncExternalStore((f) => { subs.add(f); void loadHidden(); return () => { subs.delete(f); }; }, () => dismissed);
