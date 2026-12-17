/* Syncs FCL's Excel workbooks into Supabase from this computer.
     npm run sync:excel -- "<folder with the .xlsx files>"            sync every FCL workbook in the folder
     npm run sync:excel -- "<file.xlsx>" "<file2.xlsx>"               or just these files
     add --dry to see what would change without writing anything
   Recognised: FCL Trip Tracker, Breakdown Tracker, Fines and Penalties Tracker, Insurance Claims
   Tracker, Fleet_Operations (Finance) and the truck trip cost ledgers. Other .xlsx files are skipped.
   Needs VITE_SUPABASE_URL (or SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY in .env.local. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { readXlsx } from '../src/lib/excel/readXlsx.ts';
import { readFclBook, type ParsedBook } from '../src/lib/excel/fclExcel.ts';
import { reportLines, syncExcel } from '../server/excel/sync.ts';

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
  const dry = args.includes('--dry');
  const paths = args.filter((a) => !a.startsWith('--'));
  if (!paths.length) { console.error('Usage: npm run sync:excel -- "<folder or .xlsx files>" [--dry]'); process.exit(1); }
  const files = paths.flatMap((p) => (fs.statSync(p).isDirectory() ? fs.readdirSync(p).filter((f) => /\.xlsx$/i.test(f) && !f.startsWith('~$')).map((f) => path.join(p, f)) : [p]));
  const books: ParsedBook[] = [];
  for (const f of files) {
    try { books.push(readFclBook(path.basename(f), await readXlsx(fs.readFileSync(f)))); }
    catch (e) { console.log('skipped ' + path.basename(f) + ': ' + (e as Error).message); }
  }
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) { console.error('Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY in .env.local'); process.exit(1); }
  const sb = createClient(url, key, { auth: { persistSession: false } });
  const r = await syncExcel(sb, books, { by: 'Excel sync (command line)', dry });
  console.log((dry ? 'DRY RUN — nothing written\n' : '') + reportLines(r).join('\n'));
  for (const b of r.books) if (b.skipped.length) console.log('\n' + b.file + ' — left out:\n  ' + b.skipped.slice(0, 15).join('\n  ') + (b.skipped.length > 15 ? '\n  … ' + (b.skipped.length - 15) + ' more' : ''));
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
