/* Fuel: request → LPO → invoice check (Hassan, FCL, 10 Dec 2026).
   One record per fuel issue, kept in the workspace's `lpos` collection (Supabase table lpos, all
   fields in its `extra` column). Records of this flow carry v: 2; older demo LPOs (USD, no v) are
   not shown. Amounts are in TZS or USD (Hassan: "both USD and TZS"), one currency per record.
   1. Request   a truck needs fuel: truck, litres, rate (per litre), from the app or a pasted
                fuel-group message such as "T702EPB , 50litres , rate 3950".
   2. LPO       FCL's Local Purchase Order (numbered by the app: LPO-0001…; Hassan: "LPO number doesn't matter") to the supplier for that fuel, downloaded as
                FCL's own Excel form (public/templates/fcl-lpo.xlsx).
   3. Invoice   the supplier's invoice is entered (or taken from a receipt) and checked against the
                LPO: same truck, litres within 1 %, same rate, amount within 1 %. */
import type { GenericRec } from '../data/types';
import { fillTemplate, download } from './xlsxTemplate';

export const FUEL_CURRENCIES = ['TZS', 'USD'] as const;
export type Currency = (typeof FUEL_CURRENCIES)[number];
export type FuelStatus = 'Requested' | 'LPO issued' | 'Invoice matched' | 'Invoice differs' | 'Cancelled';
export interface FuelInvoice { no: string; date: string; plate: string; litres: number; rate: number; amount: number; receiptId: string; recorded: string; by: string }
export interface FuelRec {
  id: string; v: 2;
  plate: string; trip: string; driver: string;
  litres: number; rate: number; amount: number; currency: Currency;
  supplier: string; supplierTin: string; description: string; note: string;
  source: 'app' | 'whatsapp' | 'trip'; waText: string;
  requested: string; requestedBy: string;
  status: FuelStatus;
  lpoNo: string; lpoDate: string; issued: string; issuedBy: string; vat: number;
  invoice: FuelInvoice | null; diffs: string[];
  cancelled: string; cancelReason: string;
}

export const isFuel = (l: GenericRec | undefined | null): l is GenericRec & FuelRec => !!l && (l as { v?: number }).v === 2;
export const fuelRecs = (lpos: GenericRec[]) => lpos.filter(isFuel) as unknown as FuelRec[];
/** Newest first: by the latest of issued / requested. */
export const latestFirst = (a: FuelRec, b: FuelRec) => ((b.issued || b.requested) > (a.issued || a.requested) ? 1 : -1);

export const STATUS_TONE: Record<FuelStatus, string> = { Requested: 'amber', 'LPO issued': 'blue', 'Invoice matched': 'green', 'Invoice differs': 'red', Cancelled: 'gray' };

/** "TZS 197,500" / "USD 1,234.50" (USD keeps cents). */
export const amt = (n: number | null | undefined, cur: string = 'TZS') => cur + ' ' + (cur === 'USD' ? (Math.round((n || 0) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : Math.round(n || 0).toLocaleString('en-US'));
export const tzs = (n: number | null | undefined) => amt(n, 'TZS');
const round = (n: number, cur: string) => (cur === 'USD' ? Math.round(n * 100) / 100 : Math.round(n));
export const lineAmount = (litres: number, rate: number, cur: string) => round(litres * rate, cur);
export const normPlate = (s: string) => { const m = String(s || '').toUpperCase().match(/T\s*(\d{3})\s*([A-Z]{3})/); return m ? 'T ' + m[1] + ' ' + m[2] : String(s || '').toUpperCase().trim(); };

/** Truck, litres and rate from a fuel-group message ("T702EPB , 50litres , rate 3950"). */
export function parseFuelMessage(text: string): { plates: string[]; litres: number | null; rate: number | null; currency: Currency | null } {
  const t = String(text || '');
  const plates = [...new Set([...t.toUpperCase().matchAll(/\bT\s*(\d{3})\s*([A-Z]{3})\b/g)].map((m) => 'T ' + m[1] + ' ' + m[2]))];
  const n = (s: string | undefined) => (s ? +s.replace(/,/g, '') || null : null);
  const litres = n(/(\d[\d,]*(?:\.\d+)?)\s*(?:l\b|lt|ltr|ltrs|litre|litres|liter|liters)/i.exec(t)?.[1]);
  const rate = n(/(?:rate|@|price|bei)\s*[:=]?\s*(?:tzs|tsh|tshs|usd|\$)?\s*(\d[\d,]*(?:\.\d+)?)/i.exec(t)?.[1]);
  const currency: Currency | null = /\busd\b|\$/i.test(t) ? 'USD' : /\b(tzs|tsh|tshs)\b/i.test(t) ? 'TZS' : null;
  return { plates, litres, rate, currency };
}

/** The next LPO number: LPO-0001 for the first, then one after the highest used in the app. */
export function nextLpoNo(recs: FuelRec[]): string {
  const nums = recs.map((r) => r.lpoNo).filter(Boolean).map((s) => { const m = /(\d+)\D*$/.exec(s); return m ? { s, n: +m[1], w: m[1].length } : null; }).filter(Boolean) as { s: string; n: number; w: number }[];
  if (!nums.length) return 'LPO-0001';
  const top = nums.sort((a, b) => b.n - a.n)[0];
  const next = String(top.n + 1).padStart(top.w, '0');
  return top.s.replace(/(\d+)(\D*)$/, next + '$2');
}

/** What differs between the LPO and the supplier's invoice ([] when they match). */
export function compare(r: Pick<FuelRec, 'plate' | 'litres' | 'rate' | 'amount' | 'vat' | 'currency'>, inv: Pick<FuelInvoice, 'plate' | 'litres' | 'rate' | 'amount'>): string[] {
  const out: string[] = [];
  if (inv.plate && normPlate(inv.plate) !== normPlate(r.plate)) out.push('Truck: invoice ' + normPlate(inv.plate) + ', LPO ' + r.plate);
  if (Math.abs(inv.litres - r.litres) > Math.max(1, r.litres * 0.01)) out.push('Litres: invoice ' + inv.litres.toLocaleString('en-US') + ' L, LPO ' + r.litres.toLocaleString('en-US') + ' L (' + (inv.litres > r.litres ? '+' : '') + (inv.litres - r.litres).toLocaleString('en-US') + ' L)');
  const c = r.currency || 'TZS';
  if (inv.rate && Math.abs(inv.rate - r.rate) > Math.max(c === 'USD' ? 0.005 : 0.5, r.rate * 0.002)) out.push('Rate: invoice ' + amt(inv.rate, c) + '/L, LPO ' + amt(r.rate, c) + '/L');
  const lpoTotal = r.amount + (r.vat || 0);
  if (inv.amount && Math.abs(inv.amount - lpoTotal) > Math.max(c === 'USD' ? 1 : 100, lpoTotal * 0.01)) out.push('Amount: invoice ' + amt(inv.amount, c) + ', LPO ' + amt(lpoTotal, c));
  return out;
}

const day = (iso: string) => { const d = new Date(iso.length === 10 ? iso + 'T12:00:00' : iso); return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }) : iso; };

/** Downloads the LPO as FCL's own Excel form, filled in. */
export async function downloadLpo(r: FuelRec) {
  const desc = (r.description || 'Diesel') + (r.trip ? ' · trip ' + r.trip : '') + (r.note ? ' · ' + r.note : '');
  const bytes = await fillTemplate('./templates/fcl-lpo.xlsx', {
    B12: r.supplier || '', B13: r.supplierTin ? 'TIN: ' + r.supplierTin : null,
    I12: day(r.lpoDate || r.issued), I13: r.lpoNo, I16: r.currency === 'USD' ? 'US DOLLARS' : 'TZ SHILLINGS',
    B20: r.plate, C20: desc, G20: r.litres, H20: r.rate, I20: r.amount,
    I37: r.amount, I38: r.vat || 0, I39: r.amount + (r.vat || 0),
    B49: r.issuedBy || '',
  });
  download(bytes, 'LPO ' + (r.lpoNo || r.id).replace(/[\\/:*?"<>|]/g, '-') + ' ' + r.plate + '.xlsx');
}

/** The next free request id (FR-0001, FR-0002, …). */
export const nextFuelId = (lpos: GenericRec[]) => 'FR-' + String(Math.max(0, ...lpos.map((l) => String(l.id)).filter((s) => s.startsWith('FR-')).map((s) => +s.slice(3) || 0)) + 1).padStart(4, '0');

/** A new fuel request with every field set. */
export function blankFuel(p: Partial<FuelRec> & Pick<FuelRec, 'id' | 'plate' | 'litres'>): FuelRec {
  const rate = p.rate || 0;
  return {
    v: 2, trip: '', driver: '', rate, amount: lineAmount(p.litres, rate, p.currency || 'TZS'), currency: 'TZS', supplier: '', supplierTin: '', description: 'Diesel', note: '',
    source: 'app', waText: '', requested: new Date().toISOString(), requestedBy: '', status: 'Requested', lpoNo: '', lpoDate: '', issued: '', issuedBy: '', vat: 0,
    invoice: null, diffs: [], cancelled: '', cancelReason: '', ...p,
  };
}
