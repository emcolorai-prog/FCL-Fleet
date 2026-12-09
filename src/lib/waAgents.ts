/* WhatsApp agents: plain, editable rules that read FCL's WhatsApp ops groups and pick out what
   matters (fuel issued, money paid, breakdowns, documents, border, police, accidents), per truck.
   Everything runs in the browser over the copy of the groups in the data file; nothing is sent. */
import type { FclRaw } from '../data/types';

export type Extract = 'none' | 'litres' | 'money';
export interface Agent {
  id: string; name: string; about: string; color: string;
  /** Words or phrases; a message matches when a word in it starts with one of these. */
  words: string[];
  /** Messages containing any of these are skipped. */
  skip: string[];
  needTruck: boolean; extract: Extract;
  /** Group names to read; empty = all groups. */
  groups: string[];
  on: boolean; builtin?: boolean;
}

export const BUILTIN: Agent[] = [
  { id: 'fuel', name: 'Fuel issued', about: 'Litres given to trucks — loading fuel, return fuel, top-ups', color: '#2E90FA', words: ['fuel', 'diesel', 'mafuta', 'litre', 'liter', 'ltr', 'lts'], skip: ['fuel price'], needTruck: true, extract: 'litres', groups: [], on: true, builtin: true },
  { id: 'money', name: 'Money paid', about: 'Allowances, advances and payments with the amount', color: '#12B76A', words: ['allowance', 'posho', 'advance', 'paid', 'payment', 'tsh', 'tzs', 'usd', 'lashing', 'refund', 'lipa'], skip: [], needTruck: false, extract: 'money', groups: [], on: true, builtin: true },
  { id: 'breakdown', name: 'Breakdowns & repairs', about: 'Trucks broken down, tyres, mechanics, spare parts', color: '#F04438', words: ['breakdown', 'break down', 'broke', 'puncture', 'burst', 'tyre', 'tire', 'mechanic', 'fundi', 'garage', 'haribika', 'overheat', 'leak', 'clutch', 'gearbox', 'brake', 'spare', 'towing'], skip: [], needTruck: true, extract: 'money', groups: [], on: true, builtin: true },
  { id: 'docs', name: 'Documents & e-seal', about: 'Missing papers, e-seal, T1, bond, clearance, manifests', color: '#7A5AF8', words: ['document', 'docs', 'e-seal', 'eseal', 'seal', 't1', 'bond', 'clearance', 'manifest', 'permit', 'release', 'rit'], skip: [], needTruck: true, extract: 'none', groups: [], on: true, builtin: true },
  { id: 'border', name: 'Border & queues', about: 'Queues and crossings at Tunduma, Kasumbalesa, Sakania, Nakonde', color: '#F79009', words: ['border', 'queue', 'crossed', 'crossing', 'kasumbalesa', 'tunduma', 'nakonde', 'sakania', 'whisky'], skip: [], needTruck: true, extract: 'none', groups: [], on: true, builtin: true },
  { id: 'police', name: 'Police, fines & weighbridge', about: 'Traffic police, fines, overload and weighbridge slips', color: '#B42318', words: ['police', 'polisi', 'trafiki', 'traffic', 'fine', 'faini', 'weighbridge', 'weigh bridge', 'overload', 'tanroads'], skip: ['fine thanks', 'its fine', "it's fine"], needTruck: false, extract: 'money', groups: [], on: true, builtin: true },
  { id: 'accident', name: 'Accidents', about: 'Accidents, overturns and collisions', color: '#E31B54', words: ['accident', 'ajali', 'overturn', 'collision', 'collided', 'crash', 'rollover'], skip: [], needTruck: false, extract: 'none', groups: [], on: true, builtin: true },
  { id: 'loading', name: 'Loading & delivery', about: 'Loaded, offloaded, delivered, standby for loading', color: '#06AED4', words: ['loaded', 'loading', 'offload', 'delivered', 'tipped', 'discharge', 'standby'], skip: ['loading fuel', 'loading allowance'], needTruck: true, extract: 'none', groups: [], on: true, builtin: true },
];

export const AGENTS_KEY = 'fcl.waAgents.v1';
/** Saved agents: built-ins as edited (or switched off) plus the user's own. */
export function loadAgents(): Agent[] {
  let saved: Agent[] = [];
  try { saved = JSON.parse(localStorage.getItem(AGENTS_KEY) || '[]'); } catch { saved = []; }
  const byId = new Map(saved.map((a) => [a.id, a]));
  const out = BUILTIN.map((b) => (byId.has(b.id) ? { ...b, ...byId.get(b.id), builtin: true } : b));
  saved.filter((a) => !BUILTIN.some((b) => b.id === a.id)).forEach((a) => out.push({ ...a, builtin: false }));
  return out;
}
export function saveAgents(list: Agent[]) {
  localStorage.setItem(AGENTS_KEY, JSON.stringify(list));
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A regex matching any of the words at the start of a word, case-insensitive. */
export function wordsRe(words: string[]): RegExp | null {
  const w = words.map((x) => x.trim()).filter(Boolean);
  if (!w.length) return null;
  return new RegExp('(^|[^\\p{L}\\p{N}])(' + w.map((x) => esc(x).replace(/\s+/g, '\\s*')).join('|') + ')', 'iu');
}

export interface WaMsg { i: number; g: string; t: number; who: string; text: string; plates: string[] }
export interface Finding {
  id: string; agent: string; msg: WaMsg; plates: string[];
  /** Litres or amounts read from the message, each with the truck it sits next to when that is clear. */
  vals: { n: number; unit: string; plate: string | null; raw: string }[];
}

const PLATE = /\bT\s?(\d{3})\s?([A-Z]{3})\b/g;
/** A plate as the app writes it, e.g. "T 939 EQK" (messages write T939EQK, T 939 EQK…). */
export const normPlate = (s: string) => {
  const c = String(s || '').replace(/\s+/g, '').toUpperCase();
  return /^T\d{3}[A-Z]{3}$/.test(c) ? 'T ' + c.slice(1, 4) + ' ' + c.slice(4) : c;
};
const UNNAMED = /@g\.us$/;
export const groupName = (g: string) => (UNNAMED.test(g) ? 'Unnamed group' : g);

let cache: { F: FclRaw; msgs: WaMsg[]; fleet: Set<string> } | null = null;
/** The whole WhatsApp log, newest first, with the fleet plates each message names. */
export function waMessages(F: FclRaw): { msgs: WaMsg[]; fleet: Set<string> } {
  if (cache && cache.F === F) return cache;
  const L = F.whatsapp?.log;
  const fleet = new Set<string>((F.assets || []).map((a: any) => normPlate(a.reg)).filter(Boolean));
  const msgs: WaMsg[] = [];
  if (L && Array.isArray(L.m)) {
    L.m.forEach((m: [number, number, number, string], i: number) => {
      const text = String(m[3] || '');
      const plates = [...new Set([...text.matchAll(PLATE)].map((x) => 'T ' + x[1] + ' ' + x[2]))];
      msgs.push({ i, g: groupName(String(L.g[m[0]] ?? '')), t: m[1] * 60000, who: String(L.s[m[2]] ?? ''), text, plates });
    });
  }
  msgs.sort((a, b) => b.t - a.t);
  // forwarded or re-posted copies count once (the earliest is kept): a long message by its text,
  // a short one only when repeated the same day
  const seen = new Set<string>();
  for (let k = msgs.length - 1; k >= 0; k--) {
    const m = msgs[k];
    if (m.text.length < 25) continue;
    const key = (m.text.length >= 60 ? '' : Math.floor(m.t / 864e5)) + '|' + m.text.trim();
    if (seen.has(key)) msgs.splice(k, 1); else seen.add(key);
  }
  cache = { F, msgs, fleet };
  return cache;
}

/* numbers: "2,800 ltrs", "450,000", "Tsh 70,000", "k400", "$120", "USD 50" */
const LITRES = /(\d[\d,]*(?:\.\d+)?)\s*(?:litres?|liters?|ltrs?|lts|l)\b/gi;
const MONEY = /(?:(tsh|tzs|usd|zmw|\$|\bk)\s?(\d[\d,]*(?:\.\d+)?))|(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?\s?k\b|\d+(?:\.\d+)?(?=\s?(?:\$|tsh|tzs|usd|zmw|\/=)))\s*(tsh|tzs|usd|zmw|\/=|\$)?/gi;
const num = (s: string) => parseFloat(s.replace(/,/g, ''));

/** Litres or money amounts in a message, each with the truck it sits next to when that is clear. */
export function readValues(text: string, kind: Extract, plates: string[]): Finding['vals'] {
  if (kind === 'none') return [];
  const out: Finding['vals'] = [];
  let last: string | null = plates.length === 1 ? plates[0] : null;
  // read line by line so an amount goes with the truck on its line (or the truck named just above it)
  text.split(/\n/).forEach((line) => {
    const lp = [...new Set([...line.matchAll(PLATE)].map((x) => 'T ' + x[1] + ' ' + x[2]))];
    if (lp.length) last = lp.length === 1 ? lp[0] : null;
    const clean = line.replace(PLATE, ' ').replace(/\+?\d[\d•\s]{8,}\d/g, ' ').replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, ' ').replace(/\b\d{1,2}[:.]\d{2}\s?(am|pm)?\b/gi, ' ');
    if (kind === 'litres') {
      if (/\b(oil|coolant|grease|water|adblue)\b/i.test(line) && !/\b(fuel|diesel|mafuta)\b/i.test(line)) return; // engine oil etc. is not fuel
      for (const m of clean.matchAll(LITRES)) {
        const n = num(m[1]);
        if (n > 0 && n <= 5000) out.push({ n, unit: 'L', plate: last, raw: m[0].trim() });
      }
    } else {
      for (const m of clean.replace(LITRES, ' ').matchAll(MONEY)) {
        let cur = (m[1] || m[4] || '').toLowerCase();
        let n = num(m[2] || m[3]);
        const tail = (m[3] || '').trim().slice(-1).toLowerCase();
        if (tail === 'k' && !m[1]) n *= 1000;
        if (cur === 'k') cur = 'zmw';
        if (cur === '$' || cur === 'usd') cur = 'usd';
        if (cur === 'tsh' || cur === '/=') cur = 'tzs';
        if (!cur && n < 1000) continue; // a bare small number is probably not money
        if (!n || n > 1e9) continue;
        out.push({ n, unit: (cur || 'tzs?').toUpperCase(), plate: last, raw: m[0].trim().replace(/,$/, '') });
      }
    }
  });
  return out;
}

/** Run every switched-on agent over the log. */
let runCache: { F: FclRaw; key: string; out: Finding[] } | null = null;
export function runAgents(F: FclRaw, agents: Agent[]): Finding[] {
  const key = JSON.stringify(agents);
  if (runCache && runCache.F === F && runCache.key === key) return runCache.out;
  const out = runAgentsNow(F, agents);
  runCache = { F, key, out };
  return out;
}
function runAgentsNow(F: FclRaw, agents: Agent[]): Finding[] {
  const { msgs, fleet } = waMessages(F);
  const out: Finding[] = [];
  agents.filter((a) => a.on).forEach((a) => {
    const re = wordsRe(a.words); if (!re) return;
    const skip = wordsRe(a.skip);
    const gs = a.groups.length ? new Set(a.groups) : null;
    msgs.forEach((m) => {
      if (gs && !gs.has(m.g)) return;
      if (!re.test(m.text) || (skip && skip.test(m.text))) return;
      const plates = m.plates.filter((p) => fleet.size === 0 || fleet.has(p));
      if (a.needTruck && !plates.length) return;
      out.push({ id: a.id + ':' + m.i, agent: a.id, msg: m, plates, vals: readValues(m.text, a.extract, plates) });
    });
  });
  return out;
}

/** Messages that mention one truck, newest first. */
export function truckMessages(F: FclRaw, plate: string): WaMsg[] {
  const p = normPlate(plate);
  return waMessages(F).msgs.filter((m) => m.plates.includes(p));
}

/** Free-text search: every word must appear (a plate may be typed with or without spaces). */
export function searchMessages(F: FclRaw, q: string): WaMsg[] {
  const parts = q.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return [];
  const joined = q.replace(/\s+/g, '').toUpperCase();
  const plate = /^T\d{3}[A-Z]{3}$/.test(joined) ? normPlate(joined) : null;
  const res = parts.map((w) => new RegExp(esc(w), 'i'));
  return waMessages(F).msgs.filter((m) => (plate ? m.plates.includes(plate) : res.every((r) => r.test(m.text) || r.test(m.who) || r.test(m.g))));
}

export const fmtVal = (v: { n: number; unit: string }) =>
  v.unit === 'L' ? v.n.toLocaleString() + ' L' : (v.unit === 'TZS?' ? 'TZS ' : v.unit + ' ') + v.n.toLocaleString() + (v.unit === 'TZS?' ? '*' : '');
