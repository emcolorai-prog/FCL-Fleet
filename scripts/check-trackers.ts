/* Builds the seven trackers (src/lib/trackers) from the live workspace and prints how much FCL Fleet fills and
   where it says something else than FCL's workbooks. Reads only.
     npm run check-trackers                counts per tracker, and the columns that differ
     npm run check-trackers -- --diff      also every Trip Tracker cell that differs
     npm run check-trackers -- T702EPB     one truck's row
   Needs in .env.local: SUPABASE_URL (or VITE_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { loadSupabase } from '../src/data/sources/supabase.ts';
import type { Db } from '../src/data/types.ts';
import type { Receipt } from '../src/lib/receiptTypes.ts';
import { visitsOf, type Point, type Visit } from '../src/lib/siteVisits.ts';
import { loadTrackerMessages, loadVisits } from '../src/lib/trackers/load.ts';
import { buildTrackers, coverage } from '../src/lib/trackers/index.ts';
import { inside, type Fence } from '../server/trakzee/places.ts';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const f of ['.env', '.env.local']) {
  const p = path.join(root, f);
  if (!fs.existsSync(p)) continue;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

async function pages<T>(sb: SupabaseClient, table: string, cols: string, by: string, plate?: string): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    let q = sb.from(table).select(cols).order(by).range(from, from + 999);
    if (plate) q = q.eq('plate', plate);
    const { data, error } = await q;
    if (error) throw new Error(table + ': ' + error.message);
    out.push(...((data || []) as T[]));
    if (!data || data.length < 1000) return out;
  }
}

/** Before the 0007 migration: the visits worked out from the stored GPS points. */
async function fromTrack(sb: SupabaseClient, fences: Fence[], plates: string[]): Promise<Visit[]> {
  const yards = fences.filter((f) => f.type === 'yard' && f.poly?.length > 2), queue = [...plates], out: Visit[] = [];
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let p; (p = queue.shift()); ) out.push(...visitsOf(p, await pages<Point>(sb, 'gps_track', 'at,lat,lng,speed', 'at', p), (a, b) => yards.some((y) => inside(a, b, y.poly))));
  }));
  return out;
}

async function main() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY in .env.local');
  const sb = createClient(url, key, { auth: { persistSession: false } });
  const [{ db, F }, rc, msgs, saved] = await Promise.all([loadSupabase(sb, {} as Db['me']), pages<{ data: Receipt }>(sb, 'receipts', 'id,data', 'id'), loadTrackerMessages(sb), loadVisits(sb)]);
  if (!F) throw new Error('No FCL data loaded');
  const visits = saved ?? (await fromTrack(sb, ((F as unknown as { geofences?: Fence[] }).geofences || []), db.vehicles.map((v) => v.plate)));
  console.log(saved ? 'Visits from site_visits: ' + visits.length : 'site_visits is not there yet, worked out from the stored GPS points: ' + visits.length);
  const all = buildTrackers({ db, F, visits, msgs, receipts: rc.map((r) => r.data), now: Date.now() });
  const one = process.argv.slice(2).find((a) => /^T ?\d{3}/i.test(a))?.toUpperCase().replace(/\s/g, '');
  for (const t of all) {
    const c = coverage(t);
    if (!one) console.log('\n' + t.label + ': ' + t.rows.length + ' rows (' + c.made + ' made by FCL Fleet), ' + c.filled + ' cells filled, ' + c.auto + ' automatic, ' + c.differs + ' differ from the workbook');
    if (one && t.id !== 'trips') continue;
    const bad = t.rows.flatMap((r) => Object.keys(r.cells).filter((k) => !t.columns.includes(k)).map((k) => k));
    if (bad.length) console.log('  cells outside the sheet columns: ' + [...new Set(bad)].join(', '));
    const ids = new Set<string>(); t.rows.forEach((r) => { if (ids.has(r.id)) console.log('  same id twice: ' + r.id); ids.add(r.id); });
    if (!one && c.differs) console.log('  ' + t.columns.map((k) => [k, t.rows.filter((r) => r.cells[k]?.typed !== undefined).length] as const).filter(([, n]) => n).sort((a, b) => b[1] - a[1]).map(([k, n]) => k + ' ' + n).join(' · '));
    if (t.id !== 'trips') continue;
    for (const r of t.rows) for (const k of t.columns) {
      const x = r.cells[k];
      if (one ? r.id.replace(/\s/g, '') === one && x?.v != null : process.argv.includes('--diff') && x?.typed !== undefined)
        console.log('  ' + r.id + ' ' + k + ': ' + x.v + ' [' + x.src + ']' + (x.typed !== undefined ? '  sheet: ' + x.typed : ''));
    }
  }
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
