/* Loads the FCL snapshot into Supabase.
   1. Decrypts public/data/fcl-data.enc.json with FCL_SITE_PASSWORD (or reads the plain
      data/fcl-data.js if this computer has one).
   2. Builds the workspace exactly as the app does (src/data/buildFcl.ts).
   3. Upserts every collection into its table, the settings into workspace_settings and the raw
      export (maps, GPS analytics, reports) into fcl_snapshot.

   Needs, in .env.local (never commit it):
     VITE_SUPABASE_URL=...            your project URL
     SUPABASE_SERVICE_ROLE_KEY=...    service role key: bypasses row-level security, keep it secret
     FCL_SITE_PASSWORD=...            password of the encrypted snapshot
   Run: npm run seed            (add --reset to empty the tables first) */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { buildFcl } from '../src/data/buildFcl.ts';
import { decryptSnapshot, type EncPayload } from '../src/data/crypto.ts';
import { COLLECTIONS, SETTINGS_KEYS, TABLES, toRow } from '../src/data/schema.ts';
import type { FclRaw } from '../src/data/types.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');

/* Minimal .env reader: KEY=value lines, no expansion. */
for (const f of ['.env', '.env.local']) {
  const p = path.join(root, f);
  if (!fs.existsSync(p)) continue;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const need = (k: string) => {
  const v = process.env[k];
  if (!v) { console.error('Missing ' + k + ' (set it in .env.local)'); process.exit(1); }
  return v;
};

async function loadSnapshot(): Promise<FclRaw> {
  const plain = path.join(root, 'data/fcl-data.js');
  if (fs.existsSync(plain)) {
    const js = fs.readFileSync(plain, 'utf8');
    const start = js.indexOf('window.FCL_DATA = ');
    return JSON.parse(js.slice(start + 'window.FCL_DATA = '.length).trim().replace(/;\s*$/, ''));
  }
  const enc = JSON.parse(fs.readFileSync(path.join(root, 'public/data/fcl-data.enc.json'), 'utf8')) as EncPayload;
  try {
    return await decryptSnapshot(enc, need('FCL_SITE_PASSWORD'));
  } catch {
    console.error('Could not decrypt the snapshot: FCL_SITE_PASSWORD is not correct.');
    process.exit(1);
  }
}

const chunk = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

async function main() {
  const sb = createClient(need('VITE_SUPABASE_URL'), need('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
  const reset = process.argv.includes('--reset');
  const F = await loadSnapshot();
  const db = buildFcl(F) as unknown as Record<string, unknown>;
  console.log('snapshot ' + F.meta.snapshot + ' · ' + F.assets.length + ' assets');

  if (reset) {
    // Children before parents (vehicles reference drivers).
    for (const key of [...COLLECTIONS].reverse()) {
      if (key === 'chatUsers') continue; // the WhatsApp allowlist is entered in the app, not part of the snapshot
      const { error } = await sb.from(TABLES[key].table).delete().neq('id', '');
      if (error) throw new Error(TABLES[key].table + ': ' + error.message);
    }
    console.log('tables emptied');
  }

  for (const key of COLLECTIONS) {
    const rows = ((db[key] as Record<string, unknown>[]) || []).map((r) => toRow(key, r));
    for (const part of chunk(rows, 500)) {
      const { error } = await sb.from(TABLES[key].table).upsert(part);
      if (error) throw new Error(TABLES[key].table + ': ' + error.message);
    }
    if (rows.length) console.log('  ' + TABLES[key].table.padEnd(18) + rows.length);
  }

  const settings = SETTINGS_KEYS.map((k) => ({ key: k, value: db[k] ?? null }));
  const s = await sb.from('workspace_settings').upsert(settings);
  if (s.error) throw new Error('workspace_settings: ' + s.error.message);

  // Raw export, one row per top-level key; large keys are fine as jsonb.
  const snap = Object.entries(F).map(([key, data]) => ({ key, data }));
  for (const row of snap) {
    const { error } = await sb.from('fcl_snapshot').upsert(row);
    if (error) throw new Error('fcl_snapshot ' + row.key + ': ' + error.message);
  }
  console.log('  fcl_snapshot       ' + snap.length + ' keys');
  console.log('done');
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
