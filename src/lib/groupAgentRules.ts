/* The WhatsApp group agent's rules, shared by the server (server/whatsapp/agent.ts, which applies
   them) and the WhatsApp groups page (which shows them). Same word lists as the WhatsApp agents page. */
import { BUILTIN, wordsRe, type Extract } from './waAgents';

export type Kind = 'breakdown' | 'fixed' | 'job' | 'accident' | 'fuel' | 'money' | 'fine' | 'docs' | 'border' | 'update' | 'report' | 'other';
export type Status = 'recorded' | 'updated' | 'linked' | 'noted' | 'review' | 'dismissed' | 'skipped' | 'pending';
export interface RecRef { type: 'breakdown' | 'jobCard' | 'incident' | 'fuel' | 'document'; id: string }

const W = (id: string) => BUILTIN.find((b) => b.id === id)?.words || [];

export interface Rule { kind: Kind; label: string; does: string; words: string[]; skip?: string[]; extract?: Extract }
/** In order: the first rule that matches decides what a message is about. */
export const RULES: Rule[] = [
  { kind: 'fixed', label: 'Back on road', does: "Closes the truck's open breakdown; downtime from the two message times", words: ['back on road', 'back on the road', 'fixed', 'repaired', 'sorted', 'resumed', 'moving again', 'imetengenezwa', 'imepona'], skip: ['not fixed', 'be fixed', 'get fixed', 'being fixed', 'not repaired', 'be repaired', 'not yet', 'bado'] },
  { kind: 'accident', label: 'Accident', does: 'Opens an incident (Collision) and alerts Insurance & fines', words: W('accident') },
  { kind: 'breakdown', label: 'Breakdown', does: 'Opens a breakdown and a job card, marks the truck Breakdown', words: ['breakdown', 'break down', 'broke down', 'broken down', 'haribika', 'imeharibika', 'imekufa', 'overheat', 'towing', 'tow truck', 'stranded', 'burst', 'puncture', 'engine failure', 'not starting', 'failed to start', "won't start", 'hazimi'] },
  { kind: 'job', label: 'Repair / job card', does: 'Opens a job card (or adds to the repair job card opened from WhatsApp in the last 48 h)', words: ['job card', 'jobcard', 'service', 'servicing', 'repair', 'mechanic', 'fundi', 'garage', 'workshop', 'spare', 'replace', 'tyre', 'tire', 'gearbox', 'clutch', 'brake', 'alternator', 'starter', 'battery', 'radiator', 'turbo', 'oil change', 'grease', 'welding', 'leak', 'matengenezo'], skip: ['customs service', 'customs services', 'pay service', 'pay services', 'clearing service', 'clearing services', 'agency services', 'customer service'] },
  { kind: 'fine', label: 'Police & fines', does: 'Kept with the amounts read; no record', words: W('police'), skip: BUILTIN.find((b) => b.id === 'police')?.skip, extract: 'money' },
  { kind: 'fuel', label: 'Fuel', does: 'Kept with the litres read; no record', words: W('fuel'), skip: ['fuel price'], extract: 'litres' },
  { kind: 'money', label: 'Money', does: 'Kept with the amounts read; no record', words: W('money'), extract: 'money' },
  { kind: 'docs', label: 'Documents', does: 'Kept; no record', words: W('docs') },
  { kind: 'border', label: 'Border', does: 'Kept; no record', words: W('border') },
];
/** Kinds that create or change a record; the others are only kept. */
export const RECORDING: Kind[] = ['breakdown', 'fixed', 'job', 'accident'];
export const KIND_LABEL: Record<Kind, string> = { ...Object.fromEntries(RULES.map((r) => [r.kind, r.label])), update: 'Truck update', report: 'Report request', other: 'Other' } as Record<Kind, string>;

const COMPILED = RULES.map((r) => ({ ...r, re: wordsRe(r.words)!, skipRe: wordsRe(r.skip || []) }));
export function classify(text: string): Rule | null {
  return COMPILED.find((r) => r.re.test(text) && !(r.skipRe && r.skipRe.test(text))) || null;
}

/* ---------------- report requests in the group ---------------- */

/** Reports the group can ask for: [words, assistant intent (server/fleet-chat), name]. First match wins. */
export const REPORTS: [RegExp, string, string][] = [
  [/over ?speed|speeding/, 'overspeed_report', 'Overspeed'],
  [/night/, 'night_driving_report', 'Night driving'],
  [/geo ?fence/, 'geofence_report', 'Geofence'],
  [/movement|mileage|distance|\bkm\b/, 'daily_movement_report', 'Daily movement'],
  [/driver/, 'driver_performance_report', 'Driver performance'],
  [/transit position/, 'transit_position_report', 'Transit position'],
  [/transit|on the road/, 'transit_report', 'Transit'],
  [/break ?downs?/, 'breakdown_report', 'Breakdowns'],
  [/border/, 'border_report', 'Border'],
  [/yard/, 'yard_report', 'Yard'],
  [/overdue|late/, 'overdue_trips', 'Overdue trips'],
  [/compliance|insurance/, 'compliance_report', 'Compliance'],
  [/alert/, 'alerts', 'Alerts'],
  [/fleet|status/, 'fleet_status', 'Fleet status'],
];
export const REPORT_INTENTS = REPORTS.map((r) => r[1]);
const REPORT_WORD = /\b(over ?speed(ing)?|speeding|driving|night|movement|mileage|distance|geo ?fences?|drivers?|performance|position|transit|break ?downs?|border|yard|overdue|compliance|insurance|alerts?|status|fleet)\s+reports?\b/;
export interface ReportCmd { intent: string; name: string; plate: string; /** the message, for the day it asks for ("overspeed report yesterday") */ text?: string }

/** A short message asking for a report: "overspeed report", "#overspeed", "/status",
    "overspeed report T939EQK" (one truck), "#reports" (the list). A day or period in it
    ("overspeed report yesterday", "movement report 5 Dec") is read by the report (lib/dateWords). */
export function reportCommand(text: string): ReportCmd | null {
  const t = text.trim();
  const low = t.toLowerCase();
  if (t.length > 80) return null;
  if (/^[#/!]\s*(reports?|help|menu)\s*[.!?]*$/.test(low) || /^reports?\s*[.!?]*$/.test(low)) return { intent: 'help', name: 'List of reports', plate: '' };
  // a "#…" or "/…" command, "fleet status", or "<report word> report" ("driver will report at 8" is not one)
  if (!/^[#/!]/.test(t) && !/^fleet status\b/.test(low) && !REPORT_WORD.test(low)) return null;
  const hit = REPORTS.find(([re]) => re.test(low));
  if (!hit) return null;
  const p = t.match(/\bT\s?(\d{3})\s?([A-Z]{3})\b/i);
  return { intent: hit[1], name: hit[2], plate: p ? 'T ' + p[1] + ' ' + p[2].toUpperCase() : '', text: t };
}

export const REPORT_HELP = '📊 *FCL Fleet* · Reports you can ask for here (send the words):\n' +
  ['overspeed report', 'night driving report', 'movement report', 'geofence report', 'driver report', 'transit position report', 'transit report', 'breakdown report', 'border report', 'yard report', 'overdue report', 'compliance report', 'alerts report', 'fleet status']
    .map((x) => '• ' + x).join('\n') + '\nAdd a truck for one truck only, e.g. "overspeed report T939EQK".' +
  '\nAdd a day or period, e.g. "movement report yesterday", "overspeed report 5 Dec", "night driving report last week". Without one, the report is for yesterday.';

