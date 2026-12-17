/* Syncs FCL's Excel workbooks into Supabase: reads the workspace and the FCL snapshot, puts the
   workbooks in (src/lib/excel/excelSync) and writes only what changed: the changed rows of each table
   and the changed snapshot keys. Used by api/excel-sync (the Integrations page) and npm run sync:excel.
   Needs the service role client (it writes fcl_snapshot, which staff can only read). */
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadSupabase, saveDiff } from '../../src/data/sources/supabase';
import { applyBooks, type SyncReport } from '../../src/lib/excel/excelSync';
import type { ParsedBook } from '../../src/lib/excel/fclExcel';

export async function syncExcel(sb: SupabaseClient, books: ParsedBook[], opts: { by?: string; dry?: boolean } = {}): Promise<SyncReport> {
  if (!books.length) throw new Error('No workbooks to sync');
  const { db, F } = await loadSupabase(sb, { name: opts.by || 'Excel sync', role: 'System', email: '' });
  if (!F || !F.meta) throw new Error('The FCL snapshot is not in the database (run npm run seed first)');
  const out = applyBooks(F, db, books, { by: opts.by });
  if (opts.dry) return out.report;
  await saveDiff(sb, db, out.db);
  for (const key of out.report.fKeys) {
    const { error } = await sb.from('fcl_snapshot').upsert({ key, data: (out.F as Record<string, unknown>)[key] ?? null, updated_at: new Date().toISOString() });
    if (error) throw new Error('fcl_snapshot ' + key + ': ' + error.message);
  }
  // live GPS carries each truck's tracker trip (server/trakzee/poll, gps_carry): a truck whose tracker trip
  // is now another one is let go, so the next poll picks the new trip up from its GPS history
  const { data: cr } = await sb.from('workspace_settings').select('value').eq('key', 'gps_carry').maybeSingle();
  const carry = (cr?.value || {}) as Record<string, { id: string }>;
  const open = new Map<string, { id: string; created: string }>();
  out.db.trips.filter((t) => /^Tracking report/.test(String(t.source || '')) && t.status !== 'Delivered')
    .forEach((t) => { const o = open.get(t.plate); if (!o || String(t.created) > o.created) open.set(t.plate, { id: t.id, created: String(t.created) }); });
  const letGo = Object.keys(carry).filter((pl) => open.has(pl) && carry[pl].id !== open.get(pl)!.id);
  if (letGo.length) {
    const { data: now } = await sb.from('workspace_settings').select('value').eq('key', 'gps_carry').maybeSingle();
    const next = { ...((now?.value || {}) as Record<string, unknown>) };
    letGo.forEach((pl) => delete next[pl]);
    const { error } = await sb.from('workspace_settings').upsert({ key: 'gps_carry', value: next });
    if (error) throw new Error('gps_carry: ' + error.message);
    out.report.notes.push('Live GPS now follows the new tracker trip of ' + letGo.join(', ') + '.');
  }
  return out.report;
}

/** The report as plain lines, for the command line and the server log. */
export function reportLines(r: SyncReport): string[] {
  const d = (s: string) => s.slice(0, 10);
  return [
    ...r.books.map((b) => '• ' + b.label + ' — ' + b.file + ' (as of ' + d(b.asOf) + (b.savedBy ? ', saved by ' + b.savedBy : '') + '): ' + Object.entries(b.counts).map(([k, v]) => v + ' ' + k).join(', ') + (b.skipped.length ? ' · ' + b.skipped.length + ' left out' : '')),
    ...Object.entries(r.changes).filter(([, c]) => c.added + c.updated + c.removed).map(([k, c]) => '  ' + k + ': ' + [c.added && c.added + ' added', c.updated && c.updated + ' updated', c.removed && c.removed + ' removed'].filter(Boolean).join(', ')),
    ...r.notes.map((n) => '! ' + n),
  ];
}
