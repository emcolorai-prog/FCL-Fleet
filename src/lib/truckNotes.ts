/* Truck notes: everything FCL's WhatsApp groups say about each truck, read line by line and sorted
   into the truck's file (location, issues, fixes, receipts pending, insurance, money, drivers…).
   English and Swahili. Reads the status lists ops post every day ("788 brakeshoe issue day 8",
   "T 709 EPB - yard", "219 - 20 ltrs"), plate-headed updates ("T 796 ECE\nFitting tire pancha…")
   and M-Pesa confirmations. Short truck numbers ("788", "783 / 658 / 376") count when exactly one
   fleet truck has those digits. Nothing is ever sent to WhatsApp: this only reads. */
import type { FclRaw } from '../data/types';
import { waMessages, normPlate } from './waAgents';

export type NoteKind = 'location' | 'issue' | 'fixed' | 'receipt' | 'insurance' | 'money' | 'payment' | 'driver' | 'docs' | 'police' | 'update';
export interface NoteMsg { id: string; g: string; t: number; who: string; text: string }
export interface TruckNote {
  key: string; plate: string; kind: NoteKind; t: number; g: string; who: string;
  /** The line as written (phones and @mentions removed), with the truck number left out. */
  text: string;
  /** Where the truck is, when the line says (yard, Tunduma, Nakonde, offloading point…). */
  place: string;
  amount: string; litres: number;
  /** "day 8": days it has been like this, as ops write it. */
  days: number;
  /** "loaded ✅", "booked" or "unbooked" from the daily booking list. */
  booking: '' | 'booked' | 'unbooked';
  /** The same line seen again on later days (ops repeat open items daily): how often, and since when. */
  seen: number; first: number;
  msg: NoteMsg;
}
export const KIND_META: Record<NoteKind, { label: string; icon: 'pin' | 'wrench' | 'check' | 'receipt' | 'shield' | 'dollar' | 'user' | 'file' | 'message'; tone: 'green' | 'blue' | 'amber' | 'red' | 'purple' | 'gray' }> = {
  location: { label: 'Location', icon: 'pin', tone: 'blue' },
  issue: { label: 'Issue / repair', icon: 'wrench', tone: 'red' },
  fixed: { label: 'Sorted', icon: 'check', tone: 'green' },
  receipt: { label: 'Receipt pending', icon: 'receipt', tone: 'amber' },
  insurance: { label: 'Insurance claim', icon: 'shield', tone: 'purple' },
  money: { label: 'Money asked', icon: 'dollar', tone: 'green' },
  payment: { label: 'Paid (M-Pesa)', icon: 'dollar', tone: 'green' },
  driver: { label: 'Driver', icon: 'user', tone: 'blue' },
  docs: { label: 'Documents / POD', icon: 'file', tone: 'gray' },
  police: { label: 'Police / fine', icon: 'shield', tone: 'red' },
  update: { label: 'Update', icon: 'message', tone: 'gray' },
};

const W = (words: string) => new RegExp('(^|[^\\p{L}\\p{N}])(' + words + ')', 'iu');
/* section headers in the daily lists: a line with no truck that starts a block */
const SECTIONS: [RegExp, NoteKind | 'booked' | 'unbooked'][] = [
  [/^\W*un-?booked\b/i, 'unbooked'],
  [/^\W*booked\b/i, 'booked'],
  [/^\W*(repairs?|matengenezo|workshop|breakdowns?)\W*$/i, 'issue'],
  [/^\W*pending\s+(rcts?|receipts?|risiti)|^\W*(rcts?|receipts?|risiti)\s+pending/i, 'receipt'],
  [/^\W*insurance|^\W*claims?\b|^\W*bima\b/i, 'insurance'],
];
const FIXED = W('sorted|fixed|repaired|resolved|done|completed|released|back on (the )?road|imetengenezwa|imepona|tayari|imeachiliwa|imekamilika');
const NOT_FIXED = W('not (yet )?(sorted|fixed|done|repaired)|bado|to be fixed|waiting|to fix|will sort|tutatengeneza');
const INSURANCE = W('insurance|claim|stolen|missing|theft|bima|imeibiwa|wizi');
const POLICE = W('police|polisi|trafiki|traffic|fine|faini|notification|admission of guilt');
const RECEIPT = W('rcts?|receipts?|risiti|risit');
const ISSUE = W('repairs?|issues?|problems?|tyres?|tires?|pancha|puncture|brake|brakeshoe|battery|fuel system|boya|engine|injini|gear|clutch|leak|fundi|mechanic|service|breakdown|break down|haribika|imeharibika|imekufa|overheat|spring|radiator|alternator|starter|flasher|welding|bearing|hose|kiper|propeller|differential|shock|door|mirror|light|taa|imeungua');
const REFUND = W('refund|advance|allowance|posho|lipa|paid|payment');
const DRIVER = W('driver|dereva|madereva');
const DOCS = W('pods?|documents?|docs|t1|permit|e-?seal|manifest|clearance|bond|gate ?pass|copper pods?|exit note|exit notes|staff ?room');
const MONEY = /\b(tsh|tzs|usd|zmw|kwacha)\b|\$\s?\d|\bk\s?\d|\d\s?k\b|\/=|\/-|\d{1,3}(,\d{3})+/i;
const TOWN = /\b(tunduma|nakonde|chinsali|kasumbalesa|sakania|whisky|lubumbashi|kolwezi|likasi|ndola|kitwe|kapiri|mpika|mbeya|iringa|morogoro|mikumi|makambako|dar(?: es salaam)?|kisarawe|matumbo|kasama|chingola|solwezi|lusaka|mufulira|isaka)\b/i;
const PLACE = /\b(yard|offloading(?: point)?|loading(?: point)?|loaded|tunduma|nakonde|chinsali|kasumbalesa|sakania|whisky|lubumbashi|kolwezi|likasi|ndola|kitwe|kapiri|mpika|mbeya|iringa|morogoro|mikumi|makambako|dar(?: es salaam)?|kisarawe|dcg|mine|border|matumbo|kasama|chingola|solwezi|lusaka|mufulira|isaka|parking|garage|workshop)\b/i;
const PLATE = /\bT\s?(\d{3})\s?([A-Z]{3})\b/gi;
/* "Kindly find report for the truck at the border here below;", "GPS Today travel summary report": the
   opening of a report, not news about the trucks under it */
const INTRO = /\b(kindly find|find (the )?(report|below|attached)|here below|summary report|report (for|of) (the|this|today)|as (per )?below|as follows)\b/i;

/** Phones, @mentions and WhatsApp masking out; the M-Pesa ad line out. */
const clean = (t: string) => t
  .replace(/\+?\d{3}\s?•+[\s•]*\d*/g, ' ').replace(/•+[\s•]*\d*/g, ' ')
  .replace(/\b0\d{3}\s?\d{3}\s?\d{3}\b/g, ' ').replace(/\b255\d{9}\b/g, ' ')
  .replace(/@[\p{L}\p{N}_]+(\s+user)?/gu, ' ')
  .replace(/^your next ride could be[^\n]*?win\.\s*/i, '');

interface Fleet { byDigits: Map<string, string> }
/** FCL's own trucks: a bare "788" means T 788 ECE only when no other FCL truck has 788. */
function fleetOf(plates: Iterable<string>): Fleet {
  const count = new Map<string, string[]>();
  for (const p of plates) { const n = normPlate(p); if (!/^T \d{3} [A-Z]{3}$/.test(n)) continue; const d = n.slice(2, 5); count.set(d, [...new Set([...(count.get(d) || []), n])]); }
  return { byDigits: new Map([...count].filter(([, v]) => v.length === 1).map(([d, v]) => [d, v[0]])) };
}

/** Trucks a line names: full plates, then bare 3-digit numbers that are not amounts, litres or days. */
function trucksIn(line: string, F: Fleet): { plates: string[]; rest: string } {
  const plates: string[] = [];
  let rest = line.replace(PLATE, (_m, d: string, l: string) => { plates.push('T ' + d + ' ' + l.toUpperCase()); return ' '; });
  rest = rest.replace(/(^|[^\d,.:/\\$])(\d{3})(?![\d,.:]|\s?(?:k\b|kg|km|tons?|ltrs?|litres?|liters?|lts|l\b|\/=|\/-|000|pcs|hrs?|days?|mins?))/gi, (m, pre: string, d: string) => {
    if (/(day|siku|tsh|tzs|usd|zmw|rct of|of)\s*$/i.test(line.slice(0, line.indexOf(m) + pre.length))) return m;
    const p = F.byDigits.get(d);
    if (!p) return m;
    plates.push(p); return pre + ' ';
  });
  // "t939 t379": the t left over from a truck number goes too
  if (plates.length) rest = rest.replace(/(^|\s)[Tt](?=\s|$)/g, ' ');
  return { plates: [...new Set(plates)], rest: rest.replace(/^[\s.\-–—•*_:)(]*(?:\d{1,2}[.)]\s+)?/, '').replace(/\s*[/,&]+\s*(?=[/,&\s]*$)/, '').replace(/\s{2,}/g, ' ').replace(/^[-–—_:,.\s/]+|[-–—_:,\s/]+$/g, '').trim() };
}

function money(s: string): string {
  const m = s.match(/(tsh|tzs|usd|zmw|\$|k)\s?([\d,]+(?:\.\d+)?)|([\d,]{3,}(?:\.\d+)?)\s?(k\b|\/=|\/-|tsh|tzs)?/i);
  if (!m) return '';
  if (m[2]) { const c = m[1].toLowerCase(); return (c === 'k' || c === 'zmw' ? 'ZMW' : c === '$' || c === 'usd' ? 'USD' : 'TZS') + ' ' + m[2].replace(/\.00$/, ''); }
  if (m[4] && /^k$/i.test(m[4])) return 'TZS ' + m[3] + 'k';
  return /,\d{3}/.test(m[3]) ? 'TZS ' + m[3].replace(/\.00$/, '').replace(/\/[=-]$/, '') : '';
}

function kindOf(rest: string, section: NoteKind | ''): NoteKind {
  if (section && section !== 'update') return section;
  if (FIXED.test(rest) && !NOT_FIXED.test(rest)) return 'fixed';
  // "docs … missing stamp" is about papers, not an insurance claim
  if (INSURANCE.test(rest)) return DOCS.test(rest) && !/insurance|claim|bima|stolen|theft|imeibiwa|wizi/i.test(rest) ? 'docs' : 'insurance';
  if (RECEIPT.test(rest)) return 'receipt';
  if (POLICE.test(rest)) return 'police';
  if (REFUND.test(rest)) return 'money';
  if (DRIVER.test(rest)) return 'driver';
  if (ISSUE.test(rest)) return 'issue';
  if (DOCS.test(rest)) return 'docs';
  if (MONEY.test(rest)) return 'money';
  if (PLACE.test(rest)) return 'location';
  return 'update';
}

/** Notes from one message. `paysFor`: the request just before it in the same group, which an M-Pesa
    confirmation naming no truck is paying (FCL posts the confirmation right after the request). */
export function notesOf(m: NoteMsg, F: Fleet, paysFor?: { plates: string[]; line: string }): TruckNote[] {
  const text = clean(m.text);
  const out: TruckNote[] = [];
  const add = (plate: string, kind: NoteKind, line: string, extra: Partial<TruckNote> = {}) => {
    const lit = line.match(/(\d+(?:\.\d+)?)\s*(ltrs?|litres?|liters?|lts)\b/i);
    const day = line.match(/\b(?:day|siku)\s*(\d{1,3})\b/i);
    const place = (line.match(TOWN)?.[0] || line.match(PLACE)?.[0] || '');
    out.push({ key: m.id + ':' + out.length, plate, kind, t: m.t, g: m.g, who: m.who, text: line.slice(0, 220), place: place ? place[0].toUpperCase() + place.slice(1).toLowerCase() : '', amount: money(line), litres: lit ? +lit[1] : 0, days: day ? +day[1] : 0, booking: '', seen: 1, first: m.t, msg: m, ...extra });
  };
  // M-Pesa / bank confirmation: one payment, for every truck the message names
  const pay = text.match(/confirmed\.?\s*tsh\s?([\d,]+(?:\.\d+)?)\s+(?:sent to|paid to)\s+(.+?)\s+on\s+\d/i);
  if (pay) {
    const trucks = new Set<string>(); text.split('\n').forEach((l) => trucksIn(l, F).plates.forEach((p) => trucks.add(p)));
    const linked = !trucks.size && paysFor ? paysFor : null;
    if (linked) linked.plates.forEach((p) => trucks.add(p));
    const to = pay[2].replace(/[-–\s]+$/, '').replace(/^\W+/, '').trim();
    trucks.forEach((p) => add(p, 'payment', 'M-Pesa TZS ' + pay[1].replace(/\.00$/, '') + ' sent to ' + to + (linked ? ' · for “' + linked.line.slice(0, 60) + '”' : '') + (trucks.size > 1 ? ' (for ' + trucks.size + ' trucks)' : ''), { amount: 'TZS ' + pay[1].replace(/\.00$/, '') }));
    return out;
  }
  let section: NoteKind | '' = '';
  let booking: '' | 'booked' | 'unbooked' = '';
  let ctx: string[] = []; // a plate on its own line: the lines under it are about that truck
  let bare = false; // the line before was only truck numbers: plates one per line make one list of trucks
  let head = ''; // "Below trucks are waiting for the exit note": a line with no truck, said of the list of trucks under it
  let headNext = false; // the heading is right above (no empty line since): a "T703EPB , T215ERQ …" line under it gets it too
  const lines = text.split(/\n/).map((raw) => raw.replace(/\s+/g, ' ').trim());
  const blank = (l: string) => !l || /^[*\-_=~.\s]+$/.test(l);
  /** Does the next line with something in it name a truck? */
  const trucksNext = (i: number) => { for (let j = i + 1; j < lines.length; j++) if (!blank(lines[j])) return trucksIn(lines[j], F).plates.length > 0; return false; };
  let afterBlank = true;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (blank(line)) { if (/^[*\-_=~]{3,}/.test(line)) ctx = []; afterBlank = true; headNext = false; continue; }
    const wasBlank = afterBlank;
    afterBlank = false;
    const { plates, rest } = trucksIn(line, F);
    if (!plates.length) {
      const sec = SECTIONS.find(([re]) => re.test(line));
      // "Breakdown" under "T793ECE - Lubumbashi" with no trucks after it is about that truck, not a section title
      if (sec && (trucksNext(i) || !ctx.length)) { const k = sec[1]; if (k === 'booked' || k === 'unbooked') { booking = k; section = 'location'; } else { section = k; booking = ''; } ctx = []; continue; }
      bare = false;
      const k0 = kindOf(line, '');
      const nameOnly = k0 === 'update' && /^[\p{L}'. ]+$/u.test(line) && line.split(' ').length <= 3;
      // A line with no truck is either about the truck above it (".T 413 EEH / Waiting for mechanic") or a
      // heading for the trucks under it ("Comika mine closed" / T372ERL / T375ERL…). It is a heading when
      // trucks follow and it starts a new block (after an empty line, or with no truck above): then it goes
      // to the trucks under it only, never also to the ones above.
      const heading = trucksNext(i) && (wasBlank || !ctx.length);
      if (heading) ctx = [];
      // a greeting, a question or a request for news says nothing about the trucks under it
      head = heading && !nameOnly && line.replace(/[^\p{L}]/gu, '').length >= 6 && !/^(good (morning|afternoon|evening)|hi|hello|salaam|habari)\b[\s\w]{0,12}$/i.test(line) && !/\?|\b(pls|please|kindly|any) update\b|\bupdate (this|on)\b|\bvipi\b/i.test(line) && !INTRO.test(line) ? line : '';
      headNext = !!head;
      if (ctx.length && line.length > 2 && !nameOnly) ctx.forEach((p) => add(p, k0, line));
      continue;
    }
    if (rest.replace(/\W/g, '').length <= 2 || (rest.length < 40 && PLACE.test(rest) && !/\s\w+\s\w+\s\w+\s\w+/.test(rest))) {
      // "T 413 EEH" or "T273ecq _ Tunduma" on its own line: a heading for the lines below
      const only = rest.replace(/\W/g, '').length <= 2;
      ctx = bare && only ? [...new Set([...ctx, ...plates])] : plates;
      bare = only;
      if (rest.replace(/\W/g, '').length > 2) {
        plates.forEach((p) => add(p, booking ? 'location' : kindOf(rest, section), rest, { booking }));
        if (head && headNext && !section && !booking) plates.forEach((p) => add(p, kindOf(head, ''), head));
      } else if (head && !section && !booking) plates.forEach((p) => add(p, kindOf(head, ''), head));
      continue;
    }
    // "Eta dar 20.12" / "T703EPB , T215ERQ commus mine closed": the heading right above is said of these trucks too
    if (head && headNext && !section && !booking) plates.forEach((p) => add(p, kindOf(head, ''), head));
    ctx = []; bare = false;
    if (!headNext) head = '';
    const k = booking ? 'location' : kindOf(rest, section);
    plates.forEach((p) => add(p, k, rest, { booking }));
  }
  return out;
}

/* "Eta dar : 15.12", "moving today to dar - ETA 17.12", "ETA Lubumbashi 2/1": an arrival date ops give for a truck */
const ETA = /\beta\b\s*(?:to\s+)?([a-z][a-z ]{0,20}?)?\s*[:\-–=]?\s*(\d{1,2})\s*[./-]\s*(\d{1,2})(?:\s*[./-]\s*(\d{2,4}))?(?![\d.])/i;
/** The ETA a note gives: the date (YYYY-MM-DD; the year is the one nearest the message) and where to,
    or null. Day first, as FCL writes dates. */
export function etaOf(n: Pick<TruckNote, 'text' | 't' | 'place'>): { date: string; to: string } | null {
  const m = n.text.match(ETA);
  if (!m) return null;
  const d = +m[2], mo = +m[3];
  if (d < 1 || d > 31 || mo < 1 || mo > 12) return null;
  let y = m[4] ? (+m[4] < 100 ? 2000 + +m[4] : +m[4]) : new Date(n.t).getUTCFullYear();
  if (!m[4]) { const at = Date.UTC(y, mo - 1, d); if (at < n.t - 60 * 864e5) y++; else if (at > n.t + 300 * 864e5) y--; }
  const word = (m[1] || '').trim();
  const to = TOWN.test(word) ? word : n.place;
  return { date: y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0'), to: to ? (/^dar\b/i.test(to) ? 'Dar es Salaam' : to[0].toUpperCase() + to.slice(1).toLowerCase()) : '' };
}

const norm = (s: string) => s.toLowerCase().replace(/\bday\s*\d+\b/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Every note for every truck, newest first. The same line repeated in later daily lists is kept
    once (the newest), with how many times and since when it was mentioned. */
export function buildNotes(msgs: NoteMsg[], fleetPlates: Iterable<string>): Map<string, TruckNote[]> {
  const F = fleetOf(fleetPlates);
  // oldest first, so each M-Pesa confirmation can be linked to the request just before it
  const last = new Map<string, { plates: string[]; line: string; t: number; paid: boolean }>();
  const all: TruckNote[] = [];
  for (const m of [...msgs].sort((a, b) => a.t - b.t)) {
    const prev = last.get(m.g);
    const open = prev && !prev.paid && m.t - prev.t <= 3 * 36e5 ? prev : undefined;
    const ns = notesOf(m, F, open);
    all.push(...ns);
    if (ns.some((n) => n.kind === 'payment')) { if (open && ns.some((n) => n.text.includes(' · for “'))) open.paid = true; continue; }
    const asks = ns.filter((n) => n.kind === 'money' || (n.amount && n.kind !== 'insurance'));
    if (asks.length) last.set(m.g, { plates: [...new Set(asks.map((n) => n.plate))], line: ns.map((n) => n.text).find((x) => !/^\W*(tsh|tzs|k|usd)?\s?[\d,.]+\W*$/i.test(x)) || asks[0].text, t: m.t, paid: false });
  }
  all.sort((a, b) => b.t - a.t);
  const by = new Map<string, TruckNote[]>();
  const seen = new Map<string, TruckNote>();
  for (const n of all) {
    // an insurance claim is the same claim whatever the wording, when it carries the same incident date
    const claim = n.kind === 'insurance' ? n.text.match(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})\b/) : null;
    const k = n.plate + '|' + n.kind + '|' + (claim ? 'claim ' + +claim[1] + '.' + +claim[2] + '.' + claim[3].slice(-2) : norm(n.text));
    const newer = seen.get(k);
    if (newer) { newer.seen++; newer.first = n.t; continue; }
    seen.set(k, n);
    (by.get(n.plate) || by.set(n.plate, []).get(n.plate)!).push(n);
  }
  return by;
}

/** One per issue: the same first words ("repairs in yard", "brakeshoe issue") count once. */
const dedupe = (ns: TruckNote[]) => { const seen = new Set<string>(); return ns.filter((n) => { const k = norm(n.text).split(' ').slice(0, 3).join(' '); if (seen.has(k)) return false; seen.add(k); return true; }); };
/** What the truck file shows at the top: where it is, what is open, what is waiting. */
export function truckSummary(notes: TruckNote[]) {
  const where = notes.find((n) => n.kind === 'location' || (n.place && n.kind !== 'payment' && n.kind !== 'insurance'));
  const lastFix = notes.find((n) => n.kind === 'fixed');
  const open = notes.filter((n) => n.kind === 'issue' && (!lastFix || n.t > lastFix.t));
  const recent = (n: TruckNote, days: number) => notes[0] && notes[0].t - n.t < days * 864e5;
  return {
    where, lastFix,
    open: dedupe(open.filter((n) => recent(n, 10))),
    receipts: notes.filter((n) => n.kind === 'receipt' && recent(n, 21)),
    // claims as ops list them, with the incident date ("copper stolen 26 plates (03.08.26)"), still listed in the last 2 weeks
    insurance: notes.filter((n) => n.kind === 'insurance' && /\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b/.test(n.text) && recent(n, 14)),
    money: notes.filter((n) => (n.kind === 'money' || n.kind === 'payment') && recent(n, 30)),
  };
}

/* ---------- the FCL export (and live messages, when the WhatsApp feed adds them) ---------- */
let cache: { F: FclRaw; extra: NoteMsg[]; by: Map<string, TruckNote[]> } | null = null;
export function exportMessages(F: FclRaw): NoteMsg[] {
  return waMessages(F).msgs.map((m) => ({ id: 'x' + m.i, g: m.g, t: m.t, who: m.who, text: m.text }));
}
export function notesByTruck(F: FclRaw, extra: NoteMsg[] = []): Map<string, TruckNote[]> {
  if (cache && cache.F === F && cache.extra === extra) return cache.by;
  const own = (F.assets || []).filter((a) => a.type === 'truck').map((a) => a.reg);
  const by = buildNotes([...exportMessages(F), ...extra], own);
  cache = { F, extra, by };
  return by;
}
