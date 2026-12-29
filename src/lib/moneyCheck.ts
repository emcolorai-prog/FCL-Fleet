/* The one rule for money (user, 29 Dec 2026): an amount that looks right is approved automatically; one that
   is flagged or does not look right waits for Finance or ops (Receipts & expenses › Needs checking).
   Everything that brings money in goes through here: group messages, PDFs, photos, pasted messages and
   vouchers. No browser or database code: the server uses it too.
   Always flagged: an LPO (FCL's order to a supplier), as its invoice comes later and would count twice. */
import type { RType, Receipt } from './receiptTypes';

/** TZS for one unit, only to compare an amount with the limits below (never to convert a cost). Rough
    rates from FCL's own group messages ($800 = 2,120,000 · 6,000 kwacha = 789,000); CDF, KES, MWK approximate. */
const TZS_FOR: Record<string, number> = { TZS: 1, USD: 2650, ZMW: 131, CDF: 1.1, KES: 20, MWK: 1.5 };

/** The most one truck normally costs per line, in TZS: well above what the groups showed 11–18 Dec 2026
    (for example return allowance 450,000, repairs 360,000, fine K976). Above it, a person looks. */
export const LIMIT_TZS: Record<RType, number> = {
  Fuel: 4_000_000, 'Police fine': 500_000, 'Border & permits': 500_000, Parking: 200_000, Weighbridge: 500_000,
  'Loading & offloading': 500_000, 'Repairs & parts': 1_000_000, Tyres: 1_500_000, 'Driver & allowances': 600_000, 'Road toll': 500_000, Other: 500_000,
};
export const overLimit = (type: RType, amount: number, currency: string) => amount * (TZS_FOR[currency] || 1) > LIMIT_TZS[type];

const DAY = 864e5;
/** Words that say the message is about money, but not money FCL spent on a truck. */
const NOT_SPENT = /\b(overdue|outstanding|reminder|quotation|pro-?forma|will be (?:shared|paid)|refund(?:ed)?|dear customer|chance to win)\b/i;

const fmt = (n: number) => (Math.round(n * 100) / 100).toLocaleString('en-US');
const platesOf = (r: Receipt) => [...new Set(r.lines.map((l) => l.plate).filter(Boolean))].sort();
const dayOf = (r: Receipt) => Date.parse((r.date || r.created.slice(0, 10)) + 'T12:00:00Z');
const totals = (r: Receipt) => {
  const t: Record<string, number> = {};
  r.lines.forEach((l) => { if (+l.amount > 0) t[l.currency] = (t[l.currency] || 0) + +l.amount; });
  return t;
};
const typesOf = (r: Receipt) => [...new Set(r.lines.filter((l) => +l.amount > 0).map((l) => l.type))].sort().join();
const norm = (s: string) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** The receipt this one repeats: the same document number from the same issuer, or the same trucks for the
    same money. A repost of a message is looked for within 3 days, a paper for a cost already written within 14. */
export function repeats(r: Receipt, others: Receipt[]): Receipt | undefined {
  const mine = totals(r), plates = platesOf(r).join();
  return others.find((x) => {
    if (x.id === r.id || (x.kind === 'income') !== (r.kind === 'income') || x.kind === 'order') return false;
    if (norm(r.docNo).length >= 3 && norm(x.docNo) === norm(r.docNo) && norm(x.vendor) === norm(r.vendor)) return true;
    if (!plates || platesOf(x).join() !== plates) return false;
    const texts = r.source === 'text' && x.source === 'text';
    if (texts && typesOf(x) !== typesOf(r)) return false; // parking 20,000 and council 20,000 are two costs
    if (!(Math.abs(dayOf(x) - dayOf(r)) <= (texts ? 3 : 14) * DAY)) return false;
    const theirs = totals(x), cur = Object.keys(mine);
    return cur.length > 0 && cur.length === Object.keys(theirs).length && cur.every((c) => Math.abs((theirs[c] || 0) - mine[c]) < 1);
  });
}

/** Why Finance or ops should look at this receipt; empty when it looks right. `fleet` holds the plates as
    "T 123 ABC"; `others` are the receipts already there, to spot a repeat. */
export function moneyFlags(r: Receipt, fleet: Set<string>, others: Receipt[], now = Date.now()): string[] {
  const out: string[] = [];
  const lines = r.lines.filter((l) => +l.amount > 0);
  const income = r.kind === 'income';
  if (!lines.length) return ['no amount could be read'];
  if (r.kind === 'order') out.push('it is an LPO, an order and not a payment: approve it only if no invoice for it is on file');
  if (r.lines.some((l) => !(+l.amount > 0) && (l.plate || l.description))) out.push('a line has no amount');
  if (lines.some((l) => !l.currency)) out.push('the currency is not written');
  if (lines.some((l) => !l.plate)) out.push(lines.every((l) => !l.plate) ? 'no truck is named' : 'some lines name no truck');
  const odd = platesOf(r).filter((p) => !fleet.has(p));
  if (odd.length) out.push(odd.join(', ') + (odd.length > 1 ? ' are' : ' is') + ' not an FCL truck');
  // what FCL's own customers pay is freight: no limit on money in
  if (!income) {
    const big = lines.find((l) => l.currency && overLimit(l.type, +l.amount, l.currency));
    if (big) out.push(big.currency + ' ' + fmt(+big.amount) + ' is unusually high for ' + big.type.toLowerCase());
  }
  if (r.source === 'text' && NOT_SPENT.test(r.text)) out.push('the message may not be about money spent');
  const sum = lines.reduce((a, l) => a + +l.amount, 0);
  if (r.total > 0 && Math.abs(sum - r.total) > Math.max(1, r.total * 0.01)) out.push('the lines add up to ' + fmt(sum) + ', the printed total is ' + fmt(r.total));
  const age = now - dayOf(r);
  if (age < -1.5 * DAY) out.push('the date is in the future');
  // an old date on a document may be misread; a group message's own date never is
  else if (age > 90 * DAY && !(r.source === 'text' && r.wa)) out.push('the date is more than 90 days ago');
  const dup = repeats(r, others);
  if (dup) out.push('it looks like one already there (' + [dup.vendor, dup.date].filter(Boolean).join(', ') + ')');
  return out;
}

/** The receipt with its flags set: approved when there are none, waiting for Finance or ops otherwise.
    `known` are reasons found while reading it (a scan with unreadable parts, an unclear layout). */
export function reviewed(r: Receipt, fleet: Set<string>, others: Receipt[], known: string[] = []): Receipt {
  const flags = [...new Set([...known.filter(Boolean), ...moneyFlags(r, fleet, others)])];
  return { ...r, flags, checked: !flags.length, approvedBy: flags.length ? '' : 'auto' };
}

/* ---------- vouchers ---------- */
export interface VoucherIn { trip: string; desc: string; amount: number; currency: string; proof: boolean }
/** Voucher expenses as the types above, for the limit. */
const VOUCHER_TYPE: [RegExp, RType][] = [
  [/weighbridge/i, 'Weighbridge'], [/tyre/i, 'Tyres'], [/parking/i, 'Parking'], [/border/i, 'Border & permits'], [/toll/i, 'Road toll'],
  [/offloading/i, 'Loading & offloading'], [/mechanic/i, 'Repairs & parts'], [/driver/i, 'Driver & allowances'],
];
export function voucherFlags(v: VoucherIn, others: { id: string; trip?: string; desc?: string; amount?: number; currency?: string; stage?: string }[]): string[] {
  const out: string[] = [];
  const type = VOUCHER_TYPE.find(([re]) => re.test(v.desc))?.[1] || 'Other';
  if (overLimit(type, v.amount, v.currency)) out.push(v.currency + ' ' + fmt(v.amount) + ' is unusually high for ' + v.desc.toLowerCase());
  if (!v.proof) out.push('no receipt attached');
  const dup = others.find((x) => x.stage !== 'Rejected' && x.trip === v.trip && x.desc === v.desc && x.amount === v.amount && x.currency === v.currency);
  if (dup) out.push('same trip, expense and amount as ' + dup.id);
  return out;
}
