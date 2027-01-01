/* What the group messages say for the Trip Tracker's typed columns. Only messages written the fixed way FCL
   writes them are read, so a passing mention of a mine or a POD fills nothing. Pure. */
import { siteNamed } from '../sites';

export interface WaMsg { id: string; t: number; group: string; who: string; text: string }
export interface Allocation { plate: string; t: number; site: string | null; mine: string; client: string; msg: WaMsg }

/** The fleet plates in a text: "T702EPB", "T 702 EPB", and "T210" when one truck has that number. */
export function platesIn(text: string, fleet: string[]): string[] {
  const by = new Map(fleet.map((p) => [p.replace(/\s/g, ''), p]));
  const num = new Map<string, string | null>();
  fleet.forEach((p) => { const n = p.replace(/\D/g, ''); num.set(n, num.has(n) ? null : p); });
  const out = new Set<string>();
  for (const m of text.toUpperCase().matchAll(/\bT\s?(\d{3})(?:\s?([A-Z]{3})\b)?/g)) {
    const p = (m[2] && by.get('T' + m[1] + m[2])) || (!m[2] ? num.get(m[1]) : null);
    if (p) out.add(p);
  }
  return [...out];
}

const title = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

/** "Send these truck to *LCS MINE* under *IMPERIAL* to load return cargo", then the trucks. Newest per truck:
    FCL posts an "updated order" when the client changes it. */
export function allocations(msgs: WaMsg[], fleet: string[]): Map<string, Allocation> {
  const out = new Map<string, Allocation>();
  for (const msg of [...msgs].sort((a, b) => a.t - b.t)) {
    const m = msg.text.replace(/[*_]/g, '').match(/send\s+(?:these|this|the)\s+trucks?\s+to\s+(.{2,40}?)\s+under\s+(.{2,40}?)\s+to\s+load\s+return/i);
    if (!m) continue;
    const site = siteNamed(m[1]);
    for (const plate of platesIn(msg.text, fleet)) out.set(plate, { plate, t: msg.t, site: site?.id || null, mine: site?.name || title(m[1]), client: title(m[2]), msg });
  }
  return out;
}

/** "T210, t212, t216 collected PODs": the outbound load's POD is in hand. Not "to collect" or "collecting", and
    not the "Copper POD" files, which are the return load's. Newest per truck. */
export function podsCollected(msgs: WaMsg[], fleet: string[]): Map<string, WaMsg> {
  const out = new Map<string, WaMsg>();
  for (const msg of [...msgs].sort((a, b) => a.t - b.t))
    for (const line of msg.text.split('\n')) {
      if (!/\bcollected\s+(?:the\s+)?pods?\b|\bpods?\s+(?:is\s+|are\s+)?collected\b/i.test(line) || /\b(?:not|to be|waiting)\b/i.test(line)) continue;
      for (const p of platesIn(line, fleet)) out.set(p, msg);
    }
  return out;
}
