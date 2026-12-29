/* What was spent today, this week and this month (Hassan, 11 Dec: "total spent daily, weekly, monthly").
   Counted from Receipts & expenses: every saved expense, with those picked up from the WhatsApp groups
   counted on their own too. Days are East Africa Time; the week starts on Monday. Amounts stay in their
   own currency (no exchange rate is applied). Money in (FCL's own receipts to customers) is never spent. */
import { TYPES, type RLine, type RType, type Receipt } from './receiptTypes';
import type { FuelRec } from './fuel';

export const isIncome = (r: Receipt) => r.kind === 'income';
export const fromGroups = (r: Receipt) => !!r.wa;
/** The day a receipt counts on: its date, else the day it was added (East Africa Time). */
export const dayOfReceipt = (r: Receipt) => r.date || eatDay(Date.parse(r.created));
export const eatDay = (t = Date.now()) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Africa/Dar_es_Salaam' });

/** Fuel requests (Fuel page: from the fuel groups or the app) counted as spending: each is the truck's
    fuel cost on the day it was asked for. Left out: cancelled ones, ones with no rate (no amount), and
    ones whose supplier invoice is already in the receipts (that receipt counts instead): linked to it,
    or an invoice posted in the groups for the same truck and amount (within 2 %) within 3 days. */
export function fuelSpend(recs: FuelRec[], receipts: Receipt[] = []): Receipt[] {
  const fuelLines = receipts.filter((r) => r.checked && !isIncome(r)).flatMap((r) => r.lines.filter((l) => l.type === 'Fuel' && l.plate && +l.amount > 0).map((l) => ({ l, day: Date.parse(dayOfReceipt(r) + 'T12:00:00Z') })));
  const invoiced = (r: FuelRec) => {
    const at = Date.parse(r.requested);
    return fuelLines.some(({ l, day }) => l.plate === r.plate && (l.currency || 'TZS') === (r.currency || 'TZS') && Math.abs(+l.amount - r.amount) <= r.amount * 0.02 && day >= at - 864e5 && day <= at + 3 * 864e5);
  };
  return recs.filter((r) => r.status !== 'Cancelled' && r.amount > 0 && !r.invoice?.receiptId && !invoiced(r)).map((r) => {
    const t = Date.parse(r.requested) || Date.now();
    const wa = (r as FuelRec & { wa?: { group?: string } }).wa;
    return {
      id: r.id, created: r.requested, updated: r.requested, source: 'text', files: [], text: r.waText || '', kind: 'fuel', vendor: r.supplier || '', docNo: r.lpoNo || '',
      date: eatDay(t), country: '', place: '', driver: r.driver || '', total: r.amount, notes: r.note || '', ai: 'manual', aiMsg: '', confidence: '', checked: true,
      lines: [{ id: r.id, type: 'Fuel', plate: r.plate, amount: r.amount, currency: r.currency || 'TZS', litres: r.litres, description: 'Fuel ' + r.id + ' · ' + r.litres + ' L', payee: r.supplier || '' }],
      ...(r.source === 'whatsapp' ? { wa: { id: r.id, g: wa?.group || '', who: r.requestedBy || '', t, paid: '' } } : {}),
    } satisfies Receipt;
  });
}

export type Period = 'day' | 'week' | 'month';
export const PERIOD_LABEL: Record<Period, string> = { day: 'Today', week: 'This week', month: 'This month' };

/** First and last day (inclusive, YYYY-MM-DD) of today, this week (Monday on) and this month. */
export function periodRange(p: Period, today = eatDay()): [string, string] {
  if (p === 'day') return [today, today];
  if (p === 'month') return [today.slice(0, 8) + '01', today];
  const d = new Date(today + 'T00:00:00Z');
  const back = (d.getUTCDay() + 6) % 7; // days since Monday
  return [new Date(d.getTime() - back * 864e5).toISOString().slice(0, 10), today];
}

export type CurTotals = [string, number][];
/** Totals per currency, the main one first (TZS first when present: FCL's books are in shillings). */
export function byCurrency(lines: RLine[]): CurTotals {
  const t: Record<string, number> = {};
  lines.filter((l) => +l.amount > 0).forEach((l) => { const k = l.currency || '?'; t[k] = (t[k] || 0) + (+l.amount || 0); });
  return Object.entries(t).sort((a, b) => +(b[0] === 'TZS') - +(a[0] === 'TZS') || b[1] - a[1]);
}

export interface Spend {
  from: string; to: string;
  /** Saved expenses in the period. */
  n: number; total: CurTotals;
  /** Of those, picked up from the WhatsApp groups. */
  groupsN: number; groups: CurTotals;
  byType: { type: RType; total: CurTotals }[];
  byTruck: { plate: string; total: CurTotals }[];
  /** Money in (FCL's own receipts to customers) in the period: shown, never added to spent. */
  incomeN: number; income: CurTotals;
  /** Flagged and waiting in Needs checking: not counted until Finance or ops approve them. */
  waiting: number;
}

/** The spending in [from, to]. `only` limits it to the expenses picked up from the groups. */
export function spendIn(all: Receipt[], from: string, to: string, only?: 'groups'): Spend {
  const inside = all.filter((r) => { const d = dayOfReceipt(r); return d >= from && d <= to && (!only || fromGroups(r)); });
  const saved = inside.filter((r) => r.checked && !isIncome(r));
  const lines = saved.flatMap((r) => r.lines);
  const income = inside.filter((r) => r.checked && isIncome(r));
  const byType = TYPES.map((type) => ({ type, total: byCurrency(lines.filter((l) => l.type === type)) })).filter((x) => x.total.length);
  const plates = [...new Set(lines.map((l) => l.plate).filter(Boolean))];
  const byTruck = plates.map((plate) => ({ plate, total: byCurrency(lines.filter((l) => l.plate === plate)) }));
  const main = byCurrency(lines)[0]?.[0];
  const mainOf = (t: CurTotals) => t.find(([c]) => c === main)?.[1] || 0;
  byType.sort((a, b) => mainOf(b.total) - mainOf(a.total));
  byTruck.sort((a, b) => mainOf(b.total) - mainOf(a.total));
  const g = saved.filter(fromGroups);
  return {
    from, to, n: saved.length, total: byCurrency(lines), groupsN: g.length, groups: byCurrency(g.flatMap((r) => r.lines)),
    byType, byTruck, incomeN: income.length, income: byCurrency(income.flatMap((r) => r.lines)), waiting: inside.filter((r) => !r.checked).length,
  };
}

export interface TruckSpent { total: CurTotals; n: number }
/** Spent per truck in [from, to]: saved expense lines only (money in and unchecked ones left out). */
export function spentByTruck(all: Receipt[], from: string, to: string): Map<string, TruckSpent> {
  const by = new Map<string, RLine[]>();
  all.forEach((r) => {
    if (!r.checked || isIncome(r)) return;
    const d = dayOfReceipt(r);
    if (d < from || d > to) return;
    r.lines.forEach((l) => { if (l.plate && +l.amount > 0) by.set(l.plate, [...(by.get(l.plate) || []), l]); });
  });
  return new Map([...by].map(([p, ls]) => [p, { total: byCurrency(ls), n: ls.length }]));
}
/** The TZS amount of a total (0 when none), for sorting. */
export const tzsOf = (t: CurTotals) => t.find(([c]) => c === 'TZS')?.[1] || 0;

export const fmtCur =(t: CurTotals, none = '—') => t.map(([c, v]) => (c === '?' ? 'no currency ' : c + ' ') + Math.round(v).toLocaleString('en-US')).join(' · ') || none;
