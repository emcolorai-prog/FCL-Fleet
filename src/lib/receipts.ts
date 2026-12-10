/* Receipts & expenses: photos, PDFs and WhatsApp payment messages turned into expense lines per truck.
   With Supabase connected they are kept in the shared database (table receipts, bucket receipts);
   without it, in this browser (IndexedDB). Reading is done by /api/read-receipt (Claude). */
import { useSyncExternalStore } from 'react';
import { savedPassword } from '../data/sources/demo';
import { toast } from '../components/overlays/toast';
import { isSupabase, supabase } from './supabase';
import type { Trip } from '../data/types';

export const TYPES = ['Fuel', 'Police fine', 'Border & permits', 'Parking', 'Weighbridge', 'Loading & offloading', 'Repairs & parts', 'Tyres', 'Driver & allowances', 'Road toll', 'Other'] as const;
export type RType = (typeof TYPES)[number];
export const CURRENCIES = ['TZS', 'ZMW', 'USD', 'CDF', 'KES', 'MWK'] as const;
export const TYPE_META: Record<RType, { icon: string; color: string }> = {
  Fuel: { icon: 'fuel', color: '#2E90FA' },
  'Police fine': { icon: 'shield', color: '#F04438' },
  'Border & permits': { icon: 'flag', color: '#8B5CF6' },
  Parking: { icon: 'pin', color: '#64748B' },
  Weighbridge: { icon: 'gauge', color: '#0EA5E9' },
  'Loading & offloading': { icon: 'package', color: '#EAB308' },
  'Repairs & parts': { icon: 'wrench', color: '#F97316' },
  Tyres: { icon: 'tyre', color: '#06AED4' },
  'Driver & allowances': { icon: 'user', color: '#12B76A' },
  'Road toll': { icon: 'route', color: '#EE46BC' },
  Other: { icon: 'file', color: '#98A2B3' },
};

export interface RLine { id: string; type: RType; plate: string; amount: number; currency: string; litres: number; description: string; payee: string }
export interface Receipt {
  id: string; created: string; updated: string;
  source: 'photo' | 'pdf' | 'text';
  files: { key: string; type: string; name: string }[];
  text: string;
  kind: string; vendor: string; docNo: string; date: string; country: string; place: string; driver: string;
  lines: RLine[]; total: number; notes: string;
  ai: 'read' | 'manual' | 'failed'; aiMsg: string; confidence: string;
  checked: boolean;
  /** Set when the expense was picked up from an FCL WhatsApp group message. */
  wa?: { id: string; g: string; who: string; t: number; paid: string };
}

const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
export const newLine = (p: Partial<RLine> = {}): RLine => ({ id: uid(), type: 'Other', plate: '', amount: 0, currency: '', litres: 0, description: '', payee: '', ...p });
export const blankReceipt = (p: Partial<Receipt> = {}): Receipt => {
  const now = new Date().toISOString();
  return { id: 'RC-' + uid().toUpperCase(), created: now, updated: now, source: 'photo', files: [], text: '', kind: '', vendor: '', docNo: '', date: '', country: '', place: '', driver: '', lines: [], total: 0, notes: '', ai: 'manual', aiMsg: '', confidence: '', checked: false, ...p };
};

/* ---------- IndexedDB ---------- */
const DB = 'fcl-receipts', V = 1;
let dbp: Promise<IDBDatabase> | null = null;
function idb(): Promise<IDBDatabase> {
  return (dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(DB, V);
    r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains('receipts')) d.createObjectStore('receipts', { keyPath: 'id' }); if (!d.objectStoreNames.contains('files')) d.createObjectStore('files'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}
function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return idb().then((d) => new Promise<T>((res, rej) => {
    const t = d.transaction(store, mode); const s = t.objectStore(store); const q = fn(s);
    t.oncomplete = () => res(q ? (q as IDBRequest<T>).result : (undefined as T));
    t.onerror = () => rej(t.error);
  }));
}

/* ---------- Supabase (when connected): table public.receipts + private bucket "receipts" ----------
   See supabase/migrations/0003_receipts.sql. The browser's IndexedDB stays a cache for photos. */
const BUCKET = 'receipts';
const sortRc = (a: Receipt, b: Receipt) => ((b.date || b.created) < (a.date || a.created) ? -1 : 1);
const toRow = (r: Receipt) => ({
  id: r.id, receipt_date: /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : null, source: r.source, kind: r.kind || '', vendor: r.vendor || '',
  doc_no: r.docNo || '', country: r.country || '', checked: !!r.checked, wa_id: r.wa?.id || null,
  plates: [...new Set(r.lines.map((l) => l.plate).filter(Boolean))], data: r, updated_at: r.updated,
});
function fail(what: string, e: unknown): never {
  const m = (e as { message?: string })?.message || String(e);
  toast('Could not ' + what, m + ' · Check the connection and try again.', 'error');
  throw new Error(m);
}
async function sbLoad(): Promise<Receipt[]> {
  const out: Receipt[] = [];
  for (let from = 0; ; from += 1000) { // page through, so thousands of receipts still load
    const { data, error } = await supabase!.from('receipts').select('data').order('receipt_date', { ascending: false, nullsFirst: false }).range(from, from + 999);
    if (error) throw error;
    out.push(...(data || []).map((x) => x.data as Receipt));
    if (!data || data.length < 1000) return out;
  }
}
async function sbUpsert(rs: Receipt[]) {
  for (let i = 0; i < rs.length; i += 500) {
    const { error } = await supabase!.from('receipts').upsert(rs.slice(i, i + 500).map(toRow));
    if (error) fail('save to the shared database', error);
  }
}
/* Receipts saved in this browser before Supabase was switched on are copied up once, photos included. */
async function pushLocalOnce(have: Receipt[]) {
  const FLAG = 'fcl.receipts.pushedToSupabase.v1';
  if (localStorage.getItem(FLAG)) return;
  const local = ((await tx<Receipt[]>('receipts', 'readonly', (s) => s.getAll()).catch(() => [])) || []) as Receipt[];
  const ids = new Set(have.map((r) => r.id));
  const todo = local.filter((r) => !ids.has(r.id));
  for (const r of todo) for (const f of r.files) {
    const b = await tx<Blob | undefined>('files', 'readonly', (s) => s.get(f.key)).catch(() => undefined);
    if (b) await supabase!.storage.from(BUCKET).upload(f.key, b, { contentType: f.type, upsert: true });
  }
  if (todo.length) { await sbUpsert(todo); cache = [...cache, ...todo].sort(sortRc); emit(); toast('Receipts shared', todo.length + ' receipts saved in this browser are now in the shared database.', 'info'); }
  localStorage.setItem(FLAG, new Date().toISOString());
}

/* ---------- live list for React ---------- */
let cache: Receipt[] = [];
let loaded = false;
let loading: Promise<void> | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
function reload(): Promise<void> {
  return (loading ??= (async () => {
    try {
      if (supabase) { cache = (await sbLoad()).sort(sortRc); void pushLocalOnce(cache).catch(() => undefined); }
      else cache = ((await tx<Receipt[]>('receipts', 'readonly', (s) => s.getAll())) || []).sort(sortRc);
    } catch (e) { if (!loaded) cache = []; if (supabase) toast('Receipts not loaded', (e as Error).message || 'No connection to the shared database.', 'error'); }
    loaded = true; loading = null; emit();
  })());
}
// shared list: pick up what others added when the user comes back to the tab
if (supabase && typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && loaded && subs.size) void reload(); });
export function useReceipts(): Receipt[] {
  return useSyncExternalStore((f) => { subs.add(f); if (!loaded) void reload(); return () => subs.delete(f); }, () => cache);
}
export const receiptsLoaded = () => loaded;
/** The receipts list as it is now, for code outside React (loads it the first time). */
export function receiptsNow(): Receipt[] { if (!loaded) void reload(); return cache; }
/** Where receipts are kept, for the page's footnote. */
export const receiptsShared = isSupabase;

export async function saveReceipt(r: Receipt) { await saveReceipts([r]); }
/** Many at once, in one write (bulk add from the WhatsApp groups). */
export async function saveReceipts(rs: Receipt[]) {
  const now = new Date().toISOString();
  const next = rs.map((r) => ({ ...r, updated: now }));
  if (supabase) {
    await sbUpsert(next);
    const byId = new Map(next.map((r) => [r.id, r]));
    cache = [...cache.filter((r) => !byId.has(r.id)), ...next].sort(sortRc); emit();
    return;
  }
  await tx('receipts', 'readwrite', (s) => { next.forEach((r) => s.put(r)); });
  await reload();
}
export async function deleteReceipts(ids: string[]) {
  const all = cache.filter((r) => ids.includes(r.id));
  const keys = all.flatMap((r) => r.files.map((f) => f.key));
  if (supabase) {
    const { error } = await supabase.from('receipts').delete().in('id', ids);
    if (error) fail('delete', error);
    if (keys.length) await supabase.storage.from(BUCKET).remove(keys);
    cache = cache.filter((r) => !ids.includes(r.id)); emit();
  } else await tx('receipts', 'readwrite', (s) => { ids.forEach((id) => s.delete(id)); });
  await tx('files', 'readwrite', (s) => { keys.forEach((k) => s.delete(k)); }).catch(() => undefined);
  if (!supabase) await reload();
}
export async function putFile(key: string, blob: Blob) {
  await tx('files', 'readwrite', (s) => s.put(blob, key)).catch(() => undefined); // local copy: shows at once, works offline
  if (supabase) {
    const { error } = await supabase.storage.from(BUCKET).upload(key, blob, { contentType: blob.type || 'application/octet-stream', upsert: true });
    if (error) fail('upload the photo', error);
  }
}
export async function getFile(key: string): Promise<Blob | undefined> {
  const local = await tx<Blob | undefined>('files', 'readonly', (s) => s.get(key)).catch(() => undefined);
  if (local || !supabase) return local;
  const { data } = await supabase.storage.from(BUCKET).download(key);
  if (data) void tx('files', 'readwrite', (s) => s.put(data, key)).catch(() => undefined);
  return data || undefined;
}

/* ---------- files ---------- */
/** Phone photos are large: shrink to at most 1800 px on the long side as JPEG (keeps handwriting readable, stays well under upload limits). */
export async function shrinkImage(file: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) throw new Error('This image type cannot be opened in the browser. Take a screenshot of it or save it as JPEG.');
  const k = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not prepare the image'))), 'image/jpeg', 0.86));
}
export const toBase64 = (b: Blob) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(b); });

async function siteKey(): Promise<string> {
  const pw = savedPassword() || '';
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pw));
  return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

async function authHeaders(): Promise<Record<string, string>> {
  const h: Record<string, string> = { 'content-type': 'application/json' };
  if (supabase) h.authorization = 'Bearer ' + ((await supabase.auth.getSession()).data.session?.access_token || '');
  else h['x-site-key'] = await siteKey();
  return h;
}
export interface ReadResult { status: 'ok' | 'no_ai' | 'unauthorized' | 'error'; message?: string; receipt?: Omit<Receipt, 'id' | 'created' | 'updated' | 'source' | 'files' | 'text' | 'ai' | 'aiMsg' | 'checked'> }
/** Sends the files (or text) to the receipt reader. Never throws: a failure comes back as status + message. */
export async function readWithAi(files: Blob[], text: string, plates: string[]): Promise<ReadResult> {
  try {
    const payload = { files: await Promise.all(files.map(async (f) => ({ mediaType: f.type || 'image/jpeg', data: await toBase64(f) }))), text, plates, today: new Date().toISOString().slice(0, 10) };
    const r = await fetch('/api/read-receipt', { method: 'POST', headers: await authHeaders(), body: JSON.stringify(payload) });
    const ct = r.headers.get('content-type') || '';
    if (!ct.includes('json')) return { status: 'no_ai', message: 'The receipt reader is not available here. Fill in the details by hand.' };
    return (await r.json()) as ReadResult;
  } catch {
    return { status: 'no_ai', message: 'No connection to the receipt reader. Fill in the details by hand.' };
  }
}

/* ---------- helpers ---------- */
export const normPlate = (s: string) => { const m = String(s || '').toUpperCase().match(/T\s*(\d{3})\s*([A-Z]{3})/); return m ? 'T ' + m[1] + ' ' + m[2] : String(s || '').toUpperCase().trim(); };
export const fmtAmt = (n: number, cur: string) => (cur ? cur + ' ' : '') + (Math.round(n * 100) / 100).toLocaleString('en-US');
/** Totals per currency, e.g. "ZMW 4,168 · TZS 190,000". */
export function totalsByCur(lines: RLine[]) {
  const t: Record<string, number> = {};
  lines.filter((l) => +l.amount > 0).forEach((l) => { const k = l.currency || '?'; t[k] = (t[k] || 0) + (+l.amount || 0); });
  return Object.entries(t).sort((a, b) => b[1] - a[1]);
}
export const totalsText = (lines: RLine[]) => totalsByCur(lines).map(([c, v]) => (c === '?' ? 'no currency ' : c + ' ') + Math.round(v).toLocaleString('en-US')).join(' · ') || '—';

/** The trip the truck was on that day (from the tracking report / Finance register). */
export function tripFor(trips: Trip[], plate: string, day: string): Trip | undefined {
  if (!plate) return undefined;
  const d = day || new Date().toISOString().slice(0, 10);
  const mine = trips.filter((t) => t.plate === plate && t.created);
  return mine.find((t) => (t.created || '').slice(0, 10) <= d && (!t.delivered || t.delivered.slice(0, 10) >= d)) || undefined;
}
/** Another saved receipt that looks like the same one (same document number, or same date, vendor and total). */
export function findDuplicate(all: Receipt[], r: Receipt): Receipt | undefined {
  const tot = r.lines.reduce((a, l) => a + (+l.amount || 0), 0);
  return all.find((x) => x.id !== r.id && ((r.docNo && x.docNo && x.docNo.trim().toLowerCase() === r.docNo.trim().toLowerCase()) ||
    (r.date && x.date === r.date && tot > 0 && Math.abs(x.lines.reduce((a, l) => a + (+l.amount || 0), 0) - tot) < 0.01 && (x.vendor || '').toLowerCase() === (r.vendor || '').toLowerCase())));
}
