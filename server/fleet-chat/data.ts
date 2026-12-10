/* Loads the FCL workspace for the WhatsApp assistant, on the server.
   Supabase mode (SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY set): reads the tables, like the app does.
   Demo mode: decrypts the hosted snapshot (public/data/fcl-data.enc.json) with FCL_SITE_PASSWORD
   and builds the workspace in memory. Nothing is written in demo mode.
   The result is cached for a short time so a burst of WhatsApp messages does not reload it each time. */
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { buildFcl } from '../../src/data/buildFcl';
import { decryptSnapshot, type EncPayload } from '../../src/data/crypto';
import { loadSupabase, loadWaHistory } from '../../src/data/sources/supabase';
import type { Db, FclRaw } from '../../src/data/types';

export interface Workspace { mode: 'demo' | 'supabase'; db: Db; F: FclRaw | null; sb: SupabaseClient | null; loadedAt: number }

const TTL = { demo: 30 * 60e3, supabase: 60e3 };
let cache: Workspace | null = null;
let loading: Promise<Workspace> | null = null;

export function supabaseAdmin(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
}

async function readEncrypted(origin?: string): Promise<EncPayload> {
  const candidates = [process.env.FCL_SNAPSHOT_FILE || '', path.join(process.cwd(), 'public/data/fcl-data.enc.json'), path.join(process.cwd(), 'dist/data/fcl-data.enc.json')];
  for (const f of candidates) if (f && fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  // Fall back to the copy the site itself serves.
  if (origin) {
    const r = await fetch(new URL('/data/fcl-data.enc.json', origin));
    if (r.ok) return (await r.json()) as EncPayload;
  }
  throw new Error('The encrypted FCL snapshot was not found on the server');
}

async function load(origin?: string): Promise<Workspace> {
  const sb = supabaseAdmin();
  if (sb) {
    const me = { name: 'WhatsApp assistant', role: 'Assistant', email: '' } as Db['me'];
    // The assistant answers from the WhatsApp history too, so it reads it with everything else.
    const [{ db, F }, wa] = await Promise.all([loadSupabase(sb, me), loadWaHistory(sb)]);
    if (F && wa) (F as Record<string, unknown>).whatsapp = wa;
    return { mode: 'supabase', db, F, sb, loadedAt: Date.now() };
  }
  const pw = process.env.FCL_SITE_PASSWORD;
  if (!pw) throw new Error('Neither Supabase nor FCL_SITE_PASSWORD is configured on the server');
  const F = await decryptSnapshot(await readEncrypted(origin), pw);
  return { mode: 'demo', db: buildFcl(F), F, sb: null, loadedAt: Date.now() };
}

export async function workspace(origin?: string): Promise<Workspace> {
  if (cache && Date.now() - cache.loadedAt < TTL[cache.mode]) return cache;
  if (!loading) loading = load(origin).then((w) => (cache = w)).finally(() => { loading = null; });
  return loading;
}

/** Forget the cached workspace (after a write, so the next question sees it). */
export const invalidate = () => { cache = null; };
