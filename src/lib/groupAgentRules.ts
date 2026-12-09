/* The WhatsApp group agent's rules, shared by the server (server/whatsapp/agent.ts, which applies
   them) and the WhatsApp groups page (which shows them). Same word lists as the WhatsApp agents page. */
import { BUILTIN, wordsRe, type Extract } from './waAgents';

export type Kind = 'breakdown' | 'fixed' | 'job' | 'accident' | 'fuel' | 'money' | 'fine' | 'docs' | 'border' | 'other';
export type Status = 'recorded' | 'updated' | 'linked' | 'noted' | 'review' | 'dismissed' | 'skipped' | 'pending';
export interface RecRef { type: 'breakdown' | 'jobCard' | 'incident'; id: string }

const W = (id: string) => BUILTIN.find((b) => b.id === id)?.words || [];

export interface Rule { kind: Kind; label: string; does: string; words: string[]; skip?: string[]; extract?: Extract }
/** In order: the first rule that matches decides what a message is about. */
export const RULES: Rule[] = [
  { kind: 'fixed', label: 'Back on road', does: "Closes the truck's open breakdown; downtime from the two message times", words: ['back on road', 'back on the road', 'fixed', 'repaired', 'sorted', 'resumed', 'moving again', 'imetengenezwa', 'imepona'], skip: ['not fixed', 'be fixed', 'get fixed', 'being fixed', 'not repaired', 'be repaired', 'not yet', 'bado'] },
  { kind: 'accident', label: 'Accident', does: 'Opens an incident (Collision) and alerts Insurance & fines', words: W('accident') },
  { kind: 'breakdown', label: 'Breakdown', does: 'Opens a breakdown and a job card, marks the truck Breakdown', words: ['breakdown', 'break down', 'broke down', 'broken down', 'haribika', 'imeharibika', 'imekufa', 'overheat', 'towing', 'tow truck', 'stranded', 'burst', 'puncture', 'engine failure', 'not starting', 'failed to start', "won't start", 'hazimi'] },
  { kind: 'job', label: 'Repair / job card', does: 'Opens a job card (or adds to the repair job card opened from WhatsApp in the last 48 h)', words: ['job card', 'jobcard', 'service', 'servicing', 'repair', 'mechanic', 'fundi', 'garage', 'workshop', 'spare', 'replace', 'tyre', 'tire', 'gearbox', 'clutch', 'brake', 'alternator', 'starter', 'battery', 'radiator', 'turbo', 'oil change', 'grease', 'welding', 'leak', 'matengenezo'] },
  { kind: 'fine', label: 'Police & fines', does: 'Kept with the amounts read; no record', words: W('police'), skip: BUILTIN.find((b) => b.id === 'police')?.skip, extract: 'money' },
  { kind: 'fuel', label: 'Fuel', does: 'Kept with the litres read; no record', words: W('fuel'), skip: ['fuel price'], extract: 'litres' },
  { kind: 'money', label: 'Money', does: 'Kept with the amounts read; no record', words: W('money'), extract: 'money' },
  { kind: 'docs', label: 'Documents', does: 'Kept; no record', words: W('docs') },
  { kind: 'border', label: 'Border', does: 'Kept; no record', words: W('border') },
];
/** Kinds that create or change a record; the others are only kept. */
export const RECORDING: Kind[] = ['breakdown', 'fixed', 'job', 'accident'];
export const KIND_LABEL: Record<Kind, string> = { ...Object.fromEntries(RULES.map((r) => [r.kind, r.label])), other: 'Other' } as Record<Kind, string>;

const COMPILED = RULES.map((r) => ({ ...r, re: wordsRe(r.words)!, skipRe: wordsRe(r.skip || []) }));
export function classify(text: string): Rule | null {
  return COMPILED.find((r) => r.re.test(text) && !(r.skipRe && r.skipRe.test(text))) || null;
}
