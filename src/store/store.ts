/* App state: the workspace (db), the raw FCL snapshot (F), preferences and per-page UI state.
   All changes to the workspace go through update(), which uses immer so that:
   - React re-renders only what changed, and
   - in Supabase mode, saveDiff() can tell exactly which rows to write (changed rows are new objects). */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { produce, type Draft } from 'immer';
import { create } from 'zustand';
import { saveDemoDb } from '../data/sources/demo';
import { saveDiff } from '../data/sources/supabase';
import { buildEmpty } from '../data/buildFcl';
import type { Db, FclRaw } from '../data/types';
import { setRefTime, uid } from '../lib/format';
import { supabase } from '../lib/supabase';
import { toast } from '../components/overlays/toast';

export type Phase = 'boot' | 'gate' | 'login' | 'ready' | 'error';
export type Mode = 'demo' | 'supabase';

export interface Prefs { theme: 'dark' | 'light'; collapsed: boolean; branch: string }

export interface TableState { q: string; sort: string | null; dir: 'asc' | 'desc'; page: number; sel: string[]; filter: string }

export interface AppState {
  phase: Phase;
  error: string | null;
  mode: Mode;
  F: FclRaw | null;
  db: Db;
  prefs: Prefs;
  /** Per-page view state that should survive navigation (selected tab, map filter, focus…). */
  ui: Record<string, any>;
  tables: Record<string, TableState>;
}

const KEY_PREFS = 'fcl.react.prefs';
const loadPrefs = (): Prefs => {
  let saved: Partial<Prefs> = {};
  try { saved = JSON.parse(localStorage.getItem(KEY_PREFS) || '{}'); } catch { /* ignore */ }
  // Every visit starts in dark mode; the Light/Dark switch still works for the rest of the visit.
  return { branch: 'All branches', collapsed: false, ...saved, theme: 'dark' };
};

export const useStore = create<AppState>(() => ({
  phase: 'boot',
  error: null,
  mode: supabase ? 'supabase' : 'demo',
  F: null,
  db: buildEmpty(),
  prefs: loadPrefs(),
  ui: {},
  tables: {},
}));

const get = useStore.getState;
const set = useStore.setState;

/* ---------------- workspace ---------------- */

/** Puts a loaded workspace in place and opens the app. */
export function loadWorkspace(db: Db, F: FclRaw | null) {
  setRefTime(db.snap ? Date.parse(db.snap) : null);
  set({ db, F, phase: 'ready', error: null });
}

/** Puts freshly read data in place without writing it back (Supabase mode, after the server changed
    rows, e.g. the WhatsApp group agent). Edits not yet saved are replaced by what the tables hold. */
let quiet = false;
export function replaceWorkspace(db: Db, F: FclRaw | null) {
  quiet = true;
  try { set({ db, F }); } finally { quiet = false; }
}

/** Changes the workspace. `msg` shows a confirmation toast when the change is done. */
export function update(recipe: (d: Draft<Db>) => void, msg?: string, sub?: string, tone: 'success' | 'info' | 'warn' | 'error' | 'ai' = 'success') {
  set({ db: produce(get().db, recipe) });
  if (msg) toast(msg, sub, tone);
}

/** Adds an audit entry (call inside an update recipe). */
export function log(d: Draft<Db>, action: string, record?: string) {
  const branch = get().prefs.branch;
  d.audit.unshift({ id: uid('A'), time: new Date().toISOString(), user: d.me.role + ' · ' + d.me.name, action, record: record || '—', device: 'Web · ' + (branch === 'All branches' ? 'Dar HQ' : branch) });
}

/** Adds a notification (call inside an update recipe). */
export function notify(d: Draft<Db>, mod: string, title: string, text: string, route = 'dashboard') {
  d.notifications.unshift({ id: uid('N'), mod, title, text, time: new Date().toISOString(), read: false, route });
}

/* Persistence: demo mode saves to this browser; Supabase mode writes the changed rows. */
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let queue: Promise<void> = Promise.resolve();
useStore.subscribe((s, prev) => {
  if (quiet || s.db === prev.db || s.phase !== 'ready' || prev.phase !== 'ready') return;
  if (s.mode === 'demo') {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveDemoDb(get().db), 400);
  } else if (supabase) {
    const before = prev.db, after = s.db;
    queue = queue.then(() => saveDiff(supabase!, before, after)).catch((e: Error) => toast('Not saved to the database', e.message, 'error'));
  }
});

/* ---------------- preferences & UI state ---------------- */

export function setPrefs(patch: Partial<Prefs>) {
  const prefs = { ...get().prefs, ...patch };
  set({ prefs });
  try { localStorage.setItem(KEY_PREFS, JSON.stringify(prefs)); } catch { /* ignore */ }
}

export function toggleTheme() {
  const theme = get().prefs.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  setPrefs({ theme });
}

export function setUi(patch: Record<string, any>) {
  set({ ui: { ...get().ui, ...patch } });
}

export const defaultTable = (o: Partial<TableState> = {}): TableState => ({ q: '', sort: null, dir: 'asc', page: 1, sel: [], filter: 'all', ...o });

export function setTable(id: string, patch: Partial<TableState>) {
  const cur = get().tables[id] || defaultTable();
  set({ tables: { ...get().tables, [id]: { ...cur, ...patch } } });
}

/* ---------------- selectors ---------------- */

export const useDb = () => useStore((s) => s.db);
export const useF = () => useStore((s) => s.F);
export const useUi = () => useStore((s) => s.ui);
export const isFcl = (db: Db) => db.source === 'fcl';

/** Filters records to the selected branch (records with no branch always show). */
export function byBranch<T extends { branch?: string }>(list: T[], branch: string) {
  return branch === 'All branches' ? list : list.filter((x) => !x.branch || x.branch === branch || x.branch.startsWith(branch));
}
