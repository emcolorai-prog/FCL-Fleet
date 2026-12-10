/* Starting the app and signing in/out, in both modes:
   - demo: the encrypted snapshot is opened with the site password (asked once per browser tab);
   - supabase: staff sign in with Supabase Auth, then the workspace is read from the tables. */
import { loadDemoDb, loadEncrypted, openSnapshot, savedPassword, forgetPassword, resetDemoDb } from '../data/sources/demo';
import { loadSupabase } from '../data/sources/supabase';
import type { Db } from '../data/types';
import { supabase } from '../lib/supabase';
import { loadWorkspace, replaceWorkspace, useStore } from '../store/store';

const fail = (e: unknown) => useStore.setState({ phase: 'error', error: e instanceof Error ? e.message : String(e) });

export async function boot() {
  document.documentElement.dataset.theme = useStore.getState().prefs.theme;
  try {
    if (supabase) {
      const { data } = await supabase.auth.getSession();
      if (!data.session) return useStore.setState({ phase: 'login' });
      return await openSupabase();
    }
    const enc = await loadEncrypted();
    if (!enc) return loadWorkspace(loadDemoDb(null), null); // no data at all: empty workspace
    const pw = savedPassword();
    if (pw) {
      try {
        const F = await openSnapshot(enc, pw);
        return loadWorkspace(loadDemoDb(F), F);
      } catch { /* saved password no longer valid: ask again */ }
    }
    useStore.setState({ phase: 'gate' });
  } catch (e) {
    fail(e);
  }
}

/** Demo mode: open the snapshot with the access password. Throws if the password is wrong. */
export async function unlock(password: string) {
  const enc = await loadEncrypted();
  if (!enc) return loadWorkspace(loadDemoDb(null), null);
  const F = await openSnapshot(enc, password);
  loadWorkspace(loadDemoDb(F), F);
}

/** Supabase mode: sign in with a username (made by the head in the app) or an email, and a password.
    Throws with Supabase's message on failure. */
export async function signIn(login: string, password: string) {
  if (!supabase) throw new Error('Supabase is not configured');
  const email = login.includes('@') ? login.trim() : login.trim().toLowerCase() + '@fcl-staff.local';
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  await openSupabase();
}

async function openSupabase() {
  const sb = supabase!;
  const { data: u } = await sb.auth.getUser();
  const user = u.user;
  let me: Db['me'] = { name: user?.email?.split('@')[0] || 'Staff', role: 'Operations', email: user?.email || '' };
  if (user) {
    const { data: p } = await sb.from('profiles').select('name,role').eq('id', user.id).maybeSingle();
    if (p) me = { ...me, name: p.name || me.name, role: p.role || me.role };
  }
  const { db, F } = await loadSupabase(sb, me);
  loadWorkspace(db, F);
}

/** Supabase mode: reads the tables again, e.g. after the WhatsApp group agent recorded breakdowns. */
export async function refreshWorkspace() {
  if (!supabase) return;
  const { db, F } = await loadSupabase(supabase, useStore.getState().db.me);
  replaceWorkspace(db, F);
}

export async function signOut() {
  if (supabase) {
    await supabase.auth.signOut();
    useStore.setState({ phase: 'login' });
  } else {
    forgetPassword();
    useStore.setState({ phase: 'gate' });
  }
}

/** Demo mode: throw away changes made in this browser and rebuild from the snapshot. */
export function reloadSnapshot() {
  const F = useStore.getState().F;
  loadWorkspace(resetDemoDb(F), F);
}
