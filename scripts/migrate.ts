/* Applies supabase/migrations/*.sql to the Supabase database, in name order, each in its own
   transaction. Applied files are recorded in app_private.migrations (not exposed by the API), so
   running it again only applies new files.

   Needs, in .env.local (never commit it):
     SUPABASE_DB_URL=postgresql://...   Supabase → Connect → connection string (Session pooler
                                        works everywhere; the direct one needs IPv6), with your
                                        database password filled in
   Run: npm run migrate          (add --dry to list what would run) */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');

for (const f of ['.env', '.env.local']) {
  const p = path.join(root, f);
  if (!fs.existsSync(p)) continue;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

async function main() {
  const url = process.env.SUPABASE_DB_URL;
  if (!url) { console.error('Missing SUPABASE_DB_URL (set it in .env.local)'); process.exit(1); }
  const dry = process.argv.includes('--dry');
  const dir = path.join(root, 'supabase/migrations');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();

  const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query(`create schema if not exists app_private;
      revoke all on schema app_private from anon, authenticated;
      create table if not exists app_private.migrations (
        name text primary key, applied_at timestamptz not null default now());`);
    const done = new Set((await client.query('select name from app_private.migrations')).rows.map((r) => r.name));
    const todo = files.filter((f) => !done.has(f));
    if (!todo.length) { console.log('up to date (' + files.length + ' migrations)'); return; }
    for (const f of todo) {
      if (dry) { console.log('would apply ' + f); continue; }
      const sql = fs.readFileSync(path.join(dir, f), 'utf8');
      await client.query('begin');
      try {
        await client.query(sql);
        await client.query('insert into app_private.migrations (name) values ($1)', [f]);
        await client.query('commit');
        console.log('applied ' + f);
      } catch (e) {
        await client.query('rollback');
        throw new Error(f + ': ' + (e instanceof Error ? e.message : String(e)));
      }
    }
    // PostgREST caches the schema; ask it to reload so the new tables are reachable at once.
    if (!dry) await client.query("notify pgrst, 'reload schema'");
  } finally {
    await client.end();
  }
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
