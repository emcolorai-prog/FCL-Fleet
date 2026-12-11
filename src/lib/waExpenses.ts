/* Expenses picked up automatically from FCL's WhatsApp groups.
   The ops team already writes every cost in the groups ("T939EQK, Return allowance : 450,000",
   "Mzan: 20,000", "$35 each", "6,000 kwacha for both trucks") and posts the M-Pesa confirmation when it
   is paid. This reads those messages into expense lines per truck (lib/waExpenseRead.ts), matches each
   request to its M-Pesa payment, and lets a person add them to Receipts & expenses (or mark them
   "not an expense"). New messages are stored as expenses by the server as they arrive. */
import { useSyncExternalStore } from 'react';
import type { FclRaw } from '../data/types';
import { waMessages, type WaMsg } from './waAgents';
import { toast } from '../components/overlays/toast';
import { supabase } from './supabase';
import { guessType, item, payment, request, type WxItem, type WxPay } from './waExpenseRead';

export * from './waExpenseRead';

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
