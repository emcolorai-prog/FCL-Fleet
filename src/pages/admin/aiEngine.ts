/* The AI assistant's answers. Rules over the workspace data, no language model: App.aiHook
   (FCL data, end of pages-fcl.js) and the generic answer() in pages-gov.js. Every answer lists
   the data it came from. */
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Db, FclRaw } from '../../data/types';
import { ago, daysFrom, date, longDate, money, num, share, sum } from '../../lib/format';
import { ACTIVE } from '../../lib/trips';

export interface Answer { a: string; src: string[] }
export interface Canned { q: string; a?: string; src?: string[]; fn?: 'late' | 'late-pay' | 'docs' }

/* ---------------- FCL data ---------------- */

export const FCL_CANNED: Canned[] = [
  { q: 'Which trips are past day 60?' }, { q: 'Which trucks are at the border now?' }, { q: 'What is stuck waiting for documents?' },
  { q: 'Open breakdowns' }, { q: 'Revenue and profit this year' }, { q: 'Insurance and fines to sort out' },
];

const monthKey = (t: any) => String(t.delivered || t.created || '').slice(0, 7);

function fclAnswer(d: Db, F: FclRaw, q: string): Answer {
  const ql = q.toLowerCase();
  const act = d.trips.filter((t) => ACTIVE.includes(t.status));
  const v = d.vehicles.find((x) => ql.replace(/\s/g, '').includes(x.plate.toLowerCase().replace(/\s/g, '')));
  if (v) {
    const t = act.find((x) => x.plate === v.plate);
    const dr = d.drivers.find((x) => x.id === v.driverId);
    const bd = (d.breakdowns || []).filter((b) => b.plate === v.plate);
    return {
      a: `${v.plate} (${v.owner}) is ${v.status.toLowerCase()}${v.near ? ', near ' + v.near.name : ''}${(v.speed || 0) > 5 ? ', moving at ' + v.speed + ' km/h' : ''}. Last GPS fix ${ago(v.lastPing)}.\n• Driver on GPS: ${dr ? dr.name : 'not reported'}\n` +
        (t ? `• Trip ${t.id}: ${t.route} (${String(t.direction).toLowerCase()}), day ${t.day} — ${t.health}. Status: ${t.tstatus}.\n• Tracker remark: ${t.why}\n` : '• No active trip in the tracking report\n') +
        `• Distance: ${num(v.km24)} km in 24 h, ${num(v.km7)} km in 7 days\n• Insurance: ${v.docs}${v.insuranceExp ? ' (to ' + date(v.insuranceExp) + ')' : ''}\n• Breakdown leads in 90 days: ${bd.length}`,
      src: ['Trakzee GPS', 'Tracking report', 'TIRA', 'WhatsApp events'],
    };
  }
  if (/60|overdue|late|delay|past|target/.test(ql)) {
    const o = act.filter((t) => (t.day || 0) > 60).sort((a, b) => (b.day || 0) - (a.day || 0));
    return { a: `${o.length} active trips are past day 60 (FCL allows 60 days for a round trip):\n` + o.slice(0, 8).map((t) => `• ${t.plate} — day ${t.day}, ${String(t.direction).toLowerCase()}, near ${t.near}: ${t.why}`).join('\n') + (o.length > 8 ? `\n…and ${o.length - 8} more in the transit report.` : ''), src: ['Tracking report', 'Trakzee GPS'] };
  }
  if (/border|tunduma|nakonde|kasumbalesa|sakania/.test(ql)) {
    const b = d.vehicles.filter((x) => x.border);
    const s = F.borderStats || {};
    return { a: `${b.length} trucks are inside a border geofence now:\n` + b.map((x) => `• ${x.plate} at ${String(x.border).replace('/Sakania', ' / Sakania')} for ${ago(x.borderSince).replace(' ago', '')}`).join('\n') + `\nLast 30 days: Tunduma/Nakonde average ${Math.round((s.Tunduma || {}).avg || 0)} h per crossing, Kasumbalesa/Sakania ${Math.round((s['Kasumbalesa/Sakania'] || {}).avg || 0)} h.`, src: ['Trakzee GPS', 'Border geofences'] };
  }
  if (/document|e-?seal|clearance|waiting|stuck/.test(ql)) {
    const w = act.filter((t) => /documents|clearance|queue/.test(t.tstatus || ''));
    return { a: `${w.length} trucks are waiting on documents, clearance or a queue:\n` + w.slice(0, 10).map((t) => `• ${t.plate} — ${t.tstatus}, near ${t.near}, day ${t.day}: ${t.why}`).join('\n'), src: ['Tracking report remarks', 'Trakzee GPS'] };
  }
  if (/breakdown|workshop|repair/.test(ql)) {
    const o = (d.breakdowns || []).filter((b) => b.status !== 'Back on road');
    const ws = d.vehicles.filter((x) => x.status === 'Workshop');
    return { a: `${ws.length} trucks are in the workshop and ${o.length} breakdown leads are open (from WhatsApp, verify before acting). Most recent leads:\n` + o.slice(0, 6).map((b) => `• ${b.plate} — ${b.reason} (${date(b.reported)})`).join('\n'), src: ['Tracking report', 'WhatsApp events', 'GPS backstop'] };
  }
  if (/revenue|profit|money|finance|margin/.test(ql)) {
    const y = d.trips.filter((t) => t.fin && monthKey(t) >= '2026-01');
    const r = sum(y, (t) => t.revenue), p = sum(y, (t) => t.profit);
    return { a: `2026 to date (Finance register, ${y.length} trips): revenue ${money(r)}, core profit ${money(p)} — ${share(p, r)}% margin.\nCurrency is not stated by Finance; magnitudes indicate USD. The register was last imported on ${F.meta.financeLastImport ? date(F.meta.financeLastImport) : '22 Nov 2026'}.`, src: ['Finance Fleet_Operations'] };
  }
  if (/insur|fine|police|compliance|permit|licen/.test(ql)) {
    const snap = Date.parse(F.meta.snapshot);
    const lapsed = d.documents.filter((x) => Date.parse(x.expiry) < snap);
    const soon = d.documents.filter((x) => { const n = (Date.parse(x.expiry) - snap) / 864e5; return n >= 0 && n <= 30; });
    const fined = (F.assets || []).filter((a) => a.fine && a.fine.has);
    return { a: `Insurance: ${lapsed.length} lapsed (${lapsed.map((x) => x.owner).join(', ') || 'none'}), ${soon.length} expiring within 30 days.\nPolice fines unpaid: ${fined.map((a) => a.reg + ' TZS ' + num(a.fine.amount)).join(', ') || 'none'}.\nRoad licence and permit dates are not in fcl-ops yet.`, src: ['TIRA register', 'Tanzania Police portal'] };
  }
  return { a: `Here is the picture from FCL's data:\n• ${act.length} active trips — ${act.filter((t) => (t.day || 0) > 60).length} past day 60\n• ${d.vehicles.filter((x) => (x.speed || 0) > 5).length} trucks moving now, ${d.vehicles.filter((x) => x.border).length} inside a border zone\n• ${d.vehicles.filter((x) => x.status === 'Workshop').length} in the workshop\nAsk about a plate (e.g. "${d.vehicles[0]?.plate || 'T 593 EHF'}"), borders, documents, breakdowns, revenue or insurance.`, src: ['Tracking report', 'Trakzee GPS', 'Finance'] };
}

function fclBrief(d: Db) {
  const act = d.trips.filter((t) => ACTIVE.includes(t.status));
  const o = act.filter((t) => (t.day || 0) > 60).sort((a, b) => (b.day || 0) - (a.day || 0));
  const n = (s: string) => d.vehicles.filter((v) => v.status === s).length;
  return `*FCL daily brief · ${longDate()}*\nFleet: ${n('On trip')} on trip · ${n('Loading')} loading/docs · ${n('At border')} at border · ${d.vehicles.filter((v) => ['Workshop', 'Breakdown'].includes(v.status)).length} off road\n` +
    `⚠ ${o.length} trips past day 60 — worst ${o.slice(0, 2).map((t) => t.plate + ' (day ' + t.day + ')').join(', ')}\n` +
    `⚠ ${act.filter((t) => /documents|clearance/.test(t.tstatus || '')).length} trucks waiting on documents / clearance\n` +
    `⚠ ${d.vehicles.filter((v) => v.gps === 'Offline').length} trucks with GPS silent\nReply 1 for the transit report · 2 for border list`;
}

/* ---------------- any other workspace ---------------- */

export const CANNED: Canned[] = [
  { q: 'Which trips will miss their deadline?', fn: 'late' },
  { q: 'Which customers are paying late?', fn: 'late-pay' },
  { q: 'Which documents expire this week?', fn: 'docs' },
];

function genericAnswer(d: Db, q: string): Answer {
  const ql = q.toLowerCase();
  if (!d.vehicles.length) return { a: "I don't have any data to search yet. Once you add vehicles, trips and connect Tally, GPS, email and WhatsApp, I can answer questions like this across all of them.", src: ['Live workspace'] };
  const plate = d.vehicles.find((v) => ql.includes(v.plate.toLowerCase()) || ql.replace(/\s/g, '').includes(v.plate.toLowerCase().replace(/\s/g, '')));
  if (plate) {
    const p = plate as any;
    const t = d.trips.find((x) => x.plate === plate.plate && !['Delivered', 'Invoiced'].includes(x.status));
    const dr = d.drivers.find((x) => x.id === plate.driverId) as any;
    return { a: `${plate.plate} (${plate.model}${p.year ? ', ' + p.year : ''}) is currently ${plate.status.toLowerCase()}${t ? ` on ${t.id}, ${t.route}, ${Math.round((t.progress || 0) * 100)}% complete and ${t.late > 0 ? t.late + ' h behind' : 'on schedule'}` : ''}.\n• Driver: ${dr ? dr.name + (dr.score != null ? ' (score ' + dr.score + ')' : '') : 'none assigned'}\n• Profit MTD: ${money(p.profitMtd)} on ${money(p.revenueMtd)} revenue\n• Fuel economy: ${p.kpl ?? '—'} km/L · next service in ${num(p.nextService)} km\n• Documents: ${plate.docs}`, src: ['Fleet register', 'GPS', t ? 'Trip ' + t.id : 'Trips', 'Finance · truck P&L'] };
  }
  if (/late|deadline|delay|miss/.test(ql) && !/pay/.test(ql)) {
    const l = d.trips.filter((t) => t.late > 0 && ACTIVE.includes(t.status)).sort((a, b) => b.late - a.late);
    return { a: `${l.length} trips are forecast late. The worst:\n` + l.slice(0, 5).map((t) => `• ${t.id} (${t.plate}) ${t.route} — +${t.late} h · ${t.why}`).join('\n'), src: ['Trips', 'GPS'] };
  }
  if (/pay|overdue|owe|receivable|debt/.test(ql)) {
    const o = d.invoices.filter((i) => i.status === 'Overdue');
    const by: Record<string, number> = {};
    o.forEach((i) => (by[i.customer] = (by[i.customer] || 0) + (i.amount || 0) - (i.paid || 0)));
    const top = Object.entries(by).sort((a, b) => b[1] - a[1]);
    return { a: `${o.length} invoices are overdue, totalling ${money(sum(o, (i) => (i.amount || 0) - (i.paid || 0)))}.\n` + top.slice(0, 5).map(([c, v]) => `• ${c}: ${money(v)}`).join('\n'), src: ['Invoices'] };
  }
  if (/licen|expir|document|insurance|permit/.test(ql)) {
    const x = d.documents.filter((k) => daysFrom(k.expiry) <= 7).sort((a, b) => Date.parse(a.expiry) - Date.parse(b.expiry));
    return { a: `${x.length} documents expire within 7 days or have already expired:\n` + x.slice(0, 8).map((k) => `• ${k.name} — ${k.owner} · ${daysFrom(k.expiry) < 0 ? 'EXPIRED' : daysFrom(k.expiry) + ' days'} · ${k.renewal}`).join('\n'), src: ['Compliance register', 'HR'] };
  }
  if (/fuel|diesel|lpo|litre/.test(ql)) {
    const f = d.fuelChecks.filter((k) => k.status === 'Flagged');
    return { a: `${f.length} fills are flagged this month (${num(sum(f, (k) => (k.issued || 0) - (k.expected || 0)))} L over expected).\n` + f.slice(0, 5).map((k) => `• ${k.plate} · LPO ${k.lpo} · ${k.why}`).join('\n'), src: ['Fuel reconciliation', 'GPS kilometres'] };
  }
  if (/border|tunduma|kasumbalesa/.test(ql) && d.borders.length)
    return { a: d.borders.map((b) => `• ${b.name}: ${b.queue} trucks waiting, avg ${b.wait} h (${b.wait > b.lastWeek ? 'up' : 'down'} from ${b.lastWeek} h last week)`).join('\n'), src: ['GPS geofences'] };
  const act = d.trips.filter((t) => ACTIVE.includes(t.status));
  return { a: `Here is what I found across your data:\n• ${num(act.length)} active trips, ${act.filter((t) => t.late > 0).length} forecast late\n• ${d.vehicles.filter((v) => v.status === 'Breakdown').length} breakdowns and ${d.jobCards.length} open job cards\n• ${d.invoices.filter((i) => i.status === 'Overdue').length} overdue invoices\nTry asking about a specific truck plate, customer, fuel, deadlines or documents.`, src: ['Trips', 'Workshop', 'Finance'] };
}

/* ---------------- entry points ---------------- */

const useFcl = (d: Db, F: FclRaw | null): F is FclRaw => d.source === 'fcl' && !!F;

export const cannedFor = (d: Db, F: FclRaw | null) => (useFcl(d, F) ? FCL_CANNED : CANNED);

export function answer(d: Db, F: FclRaw | null, q: string): Answer {
  if (useFcl(d, F)) return fclAnswer(d, F, q);
  const c = CANNED.find((x) => x.q === q);
  return genericAnswer(d, c?.fn === 'late' ? 'late deadline' : c?.fn === 'late-pay' ? 'overdue pay' : c?.fn === 'docs' ? 'documents expiry' : q);
}

export function brief(d: Db, F: FclRaw | null) {
  if (useFcl(d, F)) return fclBrief(d);
  return `*Daily brief · ${longDate()}*\nFleet: ${d.vehicles.filter((v) => v.status === 'On trip').length} on trip · ${d.vehicles.filter((v) => ['Workshop', 'Breakdown'].includes(v.status)).length} off road`;
}
