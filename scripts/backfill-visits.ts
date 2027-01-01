/* Works out site visits (src/lib/siteVisits.ts) from the GPS points still stored (gps_track, the last 14 days)
   and saves them in site_visits, then hands each truck's last visit to the live poll. Run it once after the
   0007 migration, and again after a site is added or moved in src/lib/sites.ts.
   Visits older than the stored points are never touched. Running it again gives the same result.
     npm run backfill:visits -- --dry    say what would be saved, write nothing
     npm run backfill:visits
   Needs in .env.local: SUPABASE_URL (or VITE_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { VISITS } from '../server/trakzee/poll.ts';
import { inside, type Fence } from '../server/trakzee/places.ts';
import { visitRow } from '../server/trakzee/visits.ts';
import { STOP_MIN, placeName, visitsOf, type Point, type Visit } from '../src/lib/siteVisits.ts';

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
  const dry = process.argv.includes('--dry');
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY in .env.local');
  const sb = createClient(url, key, { auth: { persistSession: false } });
  const [live, geo] = await Promise.all([sb.from('gps_live').select('plate'), sb.from('fcl_snapshot').select('data').eq('key', 'geofences').maybeSingle()]);
  if (live.error || geo.error) throw new Error((live.error || geo.error)!.message);
  const yards = ((geo.data?.data as Fence[] | null) || []).filter((f) => f.type === 'yard' && f.poly?.length > 2);
  const inYard = (lat: number, lng: number) => yards.some((y) => inside(lat, lng, y.poly));

  const state: Record<string, Visit | null> = {}, all: Visit[] = [];
  const queue = (live.data || []).map((r) => r.plate as string), until = new Date().toISOString();
  const one = async (plate: string) => {
    const pts: Point[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from('gps_track').select('at,lat,lng,speed').eq('plate', plate).lte('at', until).order('at').range(from, from + 999);
      if (error) throw new Error('gps_track: ' + error.message);
      pts.push(...(data as Point[]));
      if (data.length < 1000) break;
    }
    if (!pts.length) return;
    const vs = visitsOf(plate, pts, inYard);
    // a visit that was going on when the stored points begin keeps the arrival saved for it before
    if (vs[0]?.early) {
      const { data, error } = await sb.from('site_visits').select('arrived_at,still_min,early').eq('plate', plate).eq('place', vs[0].place).lt('arrived_at', pts[0].at)
        .or('left_at.is.null,left_at.gte.' + pts[0].at).order('arrived_at', { ascending: false }).limit(1);
      if (error && !dry) throw new Error('site_visits: ' + error.message);
      if (data?.[0]) vs[0] = { ...vs[0], arrived: new Date(data[0].arrived_at).toISOString(), still: Math.max(vs[0].still, data[0].still_min), early: data[0].early };
    }
    if (!dry) {
      const { error } = await sb.from('site_visits').delete().eq('plate', plate).gte('arrived_at', pts[0].at);
      if (error) throw new Error('site_visits: ' + error.message);
      if (vs.length) { const r = await sb.from('site_visits').upsert(vs.map(visitRow)); if (r.error) throw new Error('site_visits: ' + r.error.message); }
    }
    all.push(...vs);
    state[plate] = vs[vs.length - 1] || null;
  };
  await Promise.all(Array.from({ length: 5 }, async () => { for (let p; (p = queue.shift()); ) await one(p); }));
  if (!dry) { const { error } = await sb.from('workspace_settings').upsert({ key: VISITS, value: state }); if (error) throw new Error(error.message); }

  const by = new Map<string, Set<string>>();
  all.filter((v) => v.still >= STOP_MIN).forEach((v) => by.set(v.place, (by.get(v.place) || new Set()).add(v.plate)));
  console.log((dry ? 'DRY RUN, nothing written: ' : 'Saved: ') + all.length + ' visits of ' + Object.keys(state).length + ' trucks');
  [...by].sort((a, b) => b[1].size - a[1].size).forEach(([p, s]) => console.log('  ' + placeName(p) + ': ' + s.size + ' trucks stopped'));
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
