/* FCL rule (Hassan, 11 Dec): whatever money is posted in the groups goes straight onto the truck's file
   as an expense, with no approval. Each new group message is read with the same reader the app uses
   (src/lib/waExpenseRead.ts) and, when it holds amounts, saved in the receipts table: it then shows
   on the truck (Costs & P&L), in Truck costs and in Receipts & expenses.
   One message gives at most one expense (id from the message), so a webhook retry changes nothing.
   M-Pesa / bank confirmations are not saved again: they pay a request already saved. */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Db } from '../../src/data/types';
import type { GroupMsg } from '../../src/lib/groupAgent';
import type { Receipt } from '../../src/lib/receiptTypes';
import { item, payment, request, toReceipt } from '../../src/lib/waExpenseRead';
import type { WaMsg } from '../../src/lib/waAgents';
import { buildNotes } from '../../src/lib/truckNotes';

const ANY_PLATE = /\b[Tt]\s?(\d{3})\s?([A-Za-z]{3})\b/g;
const plateOf = (d: string, l: string) => 'T ' + d + ' ' + l.toUpperCase();

/** The fleet's plates as the reader writes them ("T 273 ECQ"). */
export const fleetPlates = (db: Db) => new Set(db.vehicles.map((v) => { const m = String(v.plate).toUpperCase().match(/T\s*(\d{3})\s*([A-Z]{3})/); return m ? plateOf(m[1], m[2]) : ''; }).filter(Boolean));

/** The expense in one group message, or null when it holds no amount. */
export function expenseOf(m: GroupMsg, fleet: Set<string>): Receipt | null {
  if (!/\d/.test(m.text)) return null;
  // plates in any case ("T273ecq"); one in small letters counts only when it is a fleet truck
  const plates = [...new Set([...m.text.matchAll(ANY_PLATE)].map((x) => ({ p: plateOf(x[1], x[2]), upper: x[2] === x[2].toUpperCase() })).filter((x) => x.upper || fleet.has(x.p)).map((x) => x.p))];
  const msg: WaMsg = { i: 0, g: m.group, t: m.t, who: m.senderName || m.sender, text: m.text, plates };
  if (payment(msg)) return null;
  const lines = request(msg, fleet);
  if (!lines.length) return null;
  const x = item(msg, 'request', lines);
  const r = toReceipt(x, true);
  r.id = 'RC-WA-' + m.id.replace(/[^A-Za-z0-9]/g, '').slice(-24).toUpperCase();
  r.total = r.lines.reduce((a, l) => a + l.amount, 0);
  r.notes = 'Saved from the WhatsApp group as it was posted (FCL rule: no approval).';
  if (r.wa) r.wa.id = 'live-' + m.id;
  return r;
}

/** An M-Pesa / bank confirmation that names trucks ("783 / 658 / 376") is saved as their expense
    (shared equally) when no request for those trucks was saved in the 3 days before: then nothing else
    put that money on the truck file. When a request was saved, the confirmation only pays it. */
export async function paymentExpense(sb: SupabaseClient, m: GroupMsg, fleet: Set<string>): Promise<Receipt | null> {
  const msg: WaMsg = { i: 0, g: m.group, t: m.t, who: m.senderName || m.sender, text: m.text, plates: [] };
  const pay = payment(msg);
  if (!pay) return null;
  const trucks = [...buildNotes([{ id: m.id, g: m.group, t: m.t, who: msg.who, text: m.text }], fleet).entries()].filter(([, ns]) => ns.some((n) => n.kind === 'payment')).map(([p]) => p);
  if (!trucks.length) return null;
  const since = new Date(m.t - 3 * 864e5).toISOString().slice(0, 10);
  const { data, error } = await sb.from('receipts').select('id').overlaps('plates', trucks).gte('receipt_date', since).neq('kind', 'income').limit(1);
  if (error || data?.length) return null;
  const x = item(msg, 'payment', [{ key: '0:0:0', type: 'Other', plates: trucks, label: 'M-Pesa payment to ' + pay.to, amount: pay.amount, currency: 'TZS', guessCur: false, each: false }], pay);
  const r = toReceipt(x, true);
  r.id = 'RC-WA-' + m.id.replace(/[^A-Za-z0-9]/g, '').slice(-24).toUpperCase();
  r.total = r.lines.reduce((a, l) => a + l.amount, 0);
  r.notes = 'Saved from the WhatsApp group: an M-Pesa payment naming the trucks, with no request for them posted before it.';
  if (r.wa) r.wa.id = 'live-' + m.id;
  return r;
}

/** Saves the expenses (receipts table, same row shape as src/lib/receipts.ts). */
export async function saveExpenses(sb: SupabaseClient, rs: Receipt[]) {
  if (!rs.length) return;
  const rows = rs.map((r) => ({
    id: r.id, receipt_date: /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : null, source: r.source, kind: r.kind || '', vendor: r.vendor || '',
    doc_no: r.docNo || '', country: r.country || '', checked: !!r.checked, wa_id: r.wa?.id || null,
    plates: [...new Set(r.lines.map((l) => l.plate).filter(Boolean))], data: r, updated_at: r.updated,
  }));
  const { error } = await sb.from('receipts').upsert(rows, { onConflict: 'id', ignoreDuplicates: true });
  if (error) console.error('receipts', error.message);
}

/** "Expense saved: T 273 ECQ · TZS 50,000" for the WhatsApp page. */
export const expenseNote = (r: Receipt) => {
  const cur: Record<string, number> = {};
  r.lines.forEach((l) => { cur[l.currency || 'TZS'] = (cur[l.currency || 'TZS'] || 0) + l.amount; });
  const plates = [...new Set(r.lines.map((l) => l.plate).filter(Boolean))];
  return 'Expense saved' + (plates.length ? ' on ' + plates.join(', ') : ' (no truck named)') + ': ' + Object.entries(cur).map(([c, n]) => c + ' ' + Math.round(n).toLocaleString('en-US')).join(' + ');
};
