/* Checks that every workspace record survives the trip to a Supabase row and back
   (toRow -> JSON -> fromRow), field for field. Uses a snapshot file given on the command line
   (plain JSON of the fcl-ops export) or, without one, the encrypted snapshot opened with
   FCL_SITE_PASSWORD from .env.local. No database is needed.
   Run: npm run check-mapping [-- <snapshot.json>] */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFcl } from '../src/data/buildFcl.ts';
import { decryptSnapshot, type EncPayload } from '../src/data/crypto.ts';
import { COLLECTIONS, TABLES, fromRow, toRow } from '../src/data/schema.ts';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
async function snapshot() {
  const file = process.argv[2];
  if (file) return JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const f of ['.env', '.env.local']) {
    const p = path.join(root, f);
    if (!fs.existsSync(p)) continue;
    for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*FCL_SITE_PASSWORD\s*=\s*(.*?)\s*$/);
      if (m && !process.env.FCL_SITE_PASSWORD) process.env.FCL_SITE_PASSWORD = m[1].replace(/^["']|["']$/g, '');
    }
  }
  const pw = process.env.FCL_SITE_PASSWORD;
  if (!pw) { console.error('Give a snapshot JSON file, or set FCL_SITE_PASSWORD in .env.local'); process.exit(1); }
  return decryptSnapshot(JSON.parse(fs.readFileSync(path.join(root, 'public/data/fcl-data.enc.json'), 'utf8')) as EncPayload, pw);
}
const db = buildFcl(await snapshot()) as unknown as Record<string, Record<string, unknown>[]>;

/* What Postgres does to a value of each column type. */
const pg = (type: string, v: unknown) => {
  if (v == null || v === '') return type === 'text' && v === '' ? '' : null;
  if (type === 'timestamptz') return new Date(v as string).toISOString().replace('.000Z', '+00:00');
  if (type === 'int' && typeof v === 'number' && !Number.isInteger(v)) throw new Error('fraction ' + v + ' in an integer column');
  if ((type === 'int' || type === 'float') && typeof v !== 'number') throw new Error('non-number ' + JSON.stringify(v) + ' in a number column');
  if (type === 'bool' && typeof v !== 'boolean') throw new Error('non-boolean ' + JSON.stringify(v));
  if (type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw new Error('not a date: ' + JSON.stringify(v));
  if (type === 'text' && typeof v !== 'string') return String(v);
  return v;
};
const snake = (s: string) => s.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

let checked = 0, problems = 0;
for (const key of COLLECTIONS) {
  const def = TABLES[key];
  for (const rec of db[key] || []) {
    let row: Record<string, unknown>;
    try {
      row = toRow(key, rec);
      for (const [k, t] of Object.entries(def.columns)) row[snake(k)] = pg(t, row[snake(k)]);
      row = JSON.parse(JSON.stringify(row));
    } catch (e) {
      problems++;
      console.log(`${def.table} ${rec.id}: ${(e as Error).message}`);
      continue;
    }
    const back = fromRow(key, row);
    for (const [k, v] of Object.entries(rec)) {
      const t = def.columns[k];
      let want: unknown = v;
      if (t === 'timestamptz' && v) want = new Date(v as string).toISOString();
      if (t && t !== 'text' && v === '') want = null;
      if (t === 'text' && v != null && typeof v !== 'string') want = String(v);
      if (v === undefined) continue;
      if (!same(back[k] ?? null, want ?? null)) {
        problems++;
        if (problems < 30) console.log(`${def.table} ${rec.id}.${k}: ${JSON.stringify(v)} came back as ${JSON.stringify(back[k])}`);
      }
    }
    checked++;
  }
}
console.log(`${checked} records checked, ${problems} problems`);
process.exit(problems ? 1 : 0);
