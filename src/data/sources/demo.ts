/* Demo mode (no Supabase keys): the encrypted FCL snapshot is decrypted in the browser with the
   site password, the workspace is built from it, and changes are saved in this browser only. */
import { buildEmpty, buildFcl } from '../buildFcl';
import { decryptSnapshot, type EncPayload } from '../crypto';
import type { Db, FclRaw } from '../types';

const KEY_DB = 'fcl.react.live';
const KEY_PW = 'fcl.site.key';
/** Bump when the app changes how it builds data, so copies saved in the browser are rebuilt. */
const APP_SCHEMA = 3;

const ls = {
  get<T>(k: string): T | null { try { return JSON.parse(localStorage.getItem(k) || 'null') as T; } catch { return null; } },
  set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } },
};

let encCache: EncPayload | null | undefined;
/** The encrypted payload, or null when this build has no FCL data (empty workspace). */
export async function loadEncrypted(): Promise<EncPayload | null> {
  if (encCache !== undefined) return encCache;
  try {
    const r = await fetch('./data/fcl-data.enc.json', { cache: 'no-cache' });
    encCache = r.ok ? ((await r.json()) as EncPayload) : null;
  } catch {
    encCache = null;
  }
  return encCache;
}

export const savedPassword = () => { try { return sessionStorage.getItem(KEY_PW); } catch { return null; } };
export const forgetPassword = () => { try { sessionStorage.removeItem(KEY_PW); } catch { /* ignore */ } };

/** Decrypts with the password (throws if wrong) and remembers it for this browser tab. */
export async function openSnapshot(enc: EncPayload, password: string): Promise<FclRaw> {
  const F = await decryptSnapshot(enc, password);
  try { sessionStorage.setItem(KEY_PW, password); } catch { /* ignore */ }
  return F;
}

const stamp = (db: Db): Db => Object.assign(db, { schema: APP_SCHEMA });
const stale = (v: Db | null, F: FclRaw | null) =>
  !v || !v.vehicles || v.schema !== APP_SCHEMA ||
  (F ? v.source !== 'fcl' || v.snap !== F.meta.snapshot || (v.build || '') !== (F.meta.built || '') : v.source !== 'empty');

/** The saved workspace if it still matches the snapshot, else a fresh build. */
export function loadDemoDb(F: FclRaw | null): Db {
  const saved = ls.get<Db>(KEY_DB);
  if (!stale(saved, F)) return saved!;
  const fresh = stamp(F ? buildFcl(F) : buildEmpty());
  ls.set(KEY_DB, fresh);
  return fresh;
}
export const saveDemoDb = (db: Db) => ls.set(KEY_DB, db);
export function resetDemoDb(F: FclRaw | null): Db {
  const fresh = stamp(F ? buildFcl(F) : buildEmpty());
  ls.set(KEY_DB, fresh);
  return fresh;
}
