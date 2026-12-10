/* Supabase mode: the workspace is read from the Postgres tables (see src/data/schema.ts) and every
   change is written back row by row. Row-level security means this only works for signed-in staff. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { buildEmpty } from '../buildFcl';
import { COLLECTIONS, SETTINGS_KEYS, TABLES, fromRow, toRow } from '../schema';
import type { CollectionKey, Db, FclRaw } from '../types';

const PAGE = 1000;

async function selectAll(sb: SupabaseClient, table: string, cols = '*', orderBy = 'id') {
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb.from(table).select(cols).order(orderBy).range(from, from + PAGE - 1);
    if (error) throw new Error(table + ': ' + error.message);
    rows.push(...((data as unknown as Record<string, unknown>[]) || []));
    if (!data || data.length < PAGE) return rows;
  }
}

/* The WhatsApp history is the largest part of the snapshot (about 2 MB) and only the AI inbox and
   message search use it, so sign-in reads everything else and loadWaHistory fetches it afterwards. */
export const LATER_KEY = 'whatsapp';

export async function loadWaHistory(sb: SupabaseClient): Promise<unknown> {
  const { data, error } = await sb.from('fcl_snapshot').select('data').eq('key', LATER_KEY).maybeSingle();
  if (error) throw new Error('fcl_snapshot: ' + error.message);
  return data?.data ?? null;
}

export async function loadSupabase(sb: SupabaseClient, me: Db['me']): Promise<{ db: Db; F: FclRaw | null }> {
  const db = buildEmpty() as Db & Record<string, unknown>;
  db.source = 'supabase';
  // Every read at once: the tables, the settings and the snapshot.
  const [, settings, snap] = await Promise.all([
    Promise.all(
      COLLECTIONS.map(async (key) => {
        // chat_users came after the first migration: a database without it still opens (empty list).
        const rows = await selectAll(sb, TABLES[key].table).catch((e) => { if (key === 'chatUsers') { console.warn(e); return []; } throw e; });
        (db as Record<string, unknown>)[key] = rows.map((r) => fromRow(key, r));
      }),
    ),
    selectAll(sb, 'workspace_settings', 'key,value', 'key'),
    sb.from('fcl_snapshot').select('key,data').neq('key', LATER_KEY),
  ]);
  for (const s of settings) if ((SETTINGS_KEYS as readonly string[]).includes(s.key as string)) db[s.key as string] = s.value;
  if (snap.error) throw new Error('fcl_snapshot: ' + snap.error.message);
  let F: FclRaw | null = null;
  if (snap.data && snap.data.length) {
    F = {} as FclRaw;
    for (const r of snap.data as { key: string; data: unknown }[]) (F as Record<string, unknown>)[r.key] = r.data;
    if (F.meta) db.source = 'fcl';
  }
  // Newest first, as the app expects for feeds and logs.
  const desc = (k: 'notifications' | 'inbox' | 'audit' | 'gateLog') => db[k].sort((a, b) => (a.time < b.time ? 1 : -1));
  desc('notifications'); desc('inbox'); desc('audit'); desc('gateLog');
  db.me = me;
  return { db, F };
}

/** Writes what changed between two workspace states. Rows are compared by reference: the store
    uses immer, so an edited record is a new object and an untouched one is the same object. */
export async function saveDiff(sb: SupabaseClient, prev: Db, next: Db) {
  const jobs: PromiseLike<unknown>[] = [];
  for (const key of COLLECTIONS as CollectionKey[]) {
    const a = (prev[key] || []) as { id: string }[], b = (next[key] || []) as { id: string }[];
    if (prev[key] === next[key]) continue;
    const before = new Map(a.map((r) => [r.id, r]));
    const changed = b.filter((r) => before.get(r.id) !== r);
    const ids = new Set(b.map((r) => r.id));
    const removed = a.filter((r) => !ids.has(r.id)).map((r) => r.id);
    const table = TABLES[key].table;
    if (changed.length) jobs.push(sb.from(table).upsert(changed.map((r) => toRow(key, r as Record<string, unknown>))).then(check(table)));
    if (removed.length) jobs.push(sb.from(table).delete().in('id', removed).then(check(table)));
  }
  for (const k of SETTINGS_KEYS) {
    if (prev[k as keyof Db] !== next[k as keyof Db]) jobs.push(sb.from('workspace_settings').upsert({ key: k, value: next[k as keyof Db] ?? null }).then(check('workspace_settings')));
  }
  await Promise.all(jobs);
}

const check = (table: string) => (r: { error: { message: string } | null }) => {
  if (r.error) throw new Error(table + ': ' + r.error.message);
};
