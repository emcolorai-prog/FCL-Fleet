/* Pulls FCL's workbooks from SharePoint and syncs them into Supabase, from this computer.
     npm run sync:sharepoint -- --list     which workbooks the app can see (downloads nothing)
     npm run sync:sharepoint -- --dry      download and say what would change, write nothing
     npm run sync:sharepoint               sync when a workbook changed since the last sync
     npm run sync:sharepoint -- --force    sync even when nothing changed
   Needs in .env.local: SUPABASE_URL (or VITE_SUPABASE_URL), SUPABASE_SERVICE_ROLE_KEY, and FCL's
   Microsoft app (MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET), or those three in gps_private. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { listSharePoint, pullSharePoint } from '../server/excel/pull.ts';
import { reportLines } from '../server/excel/sync.ts';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const f of ['.env', '.env.local']) {
  const p = path.join(root, f);
  if (!fs.existsSync(p)) continue;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

async function main() {
  const args = process.argv.slice(2);
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) { console.error('Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY in .env.local'); process.exit(1); }
  const sb = createClient(url, key, { auth: { persistSession: false } });
  const t0 = Date.now();
  if (args.includes('--list')) {
    const { files, notes } = await listSharePoint(sb);
    for (const f of files) console.log('• ' + f.name + '  (' + f.folder + ', changed ' + f.modified.slice(0, 16).replace('T', ' ') + (f.by ? ' by ' + f.by : '') + ', ' + Math.round(f.size / 1024) + ' KB)');
    for (const n of notes) console.log('! ' + n);
    return;
  }
  const r = await pullSharePoint(sb, { dry: args.includes('--dry'), force: args.includes('--force') });
  console.log(r.status === 'unchanged' ? 'No workbook changed since the last sync.' : r.status === 'dry' ? 'DRY RUN — nothing written' : 'Synced.');
  for (const f of r.files) console.log((f.changed ? '* ' : '  ') + f.name + '  (' + f.folder + ', ' + f.modified.slice(0, 16).replace('T', ' ') + ')');
  if (r.report) console.log(reportLines(r.report).join('\n'));
  for (const n of r.notes) console.log('! ' + n);
  console.log('(' + ((Date.now() - t0) / 1000).toFixed(1) + ' s)');
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
