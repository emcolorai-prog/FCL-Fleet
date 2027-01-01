/* A truck's visits (lib/siteVisits) turned into the dates of FCL's Trip Tracker for the trip it is on.
   The sheet keeps one row per truck: workshop, loading in Dar, the borders out (OB), offloading at the mine,
   loading the return cargo, the borders back (IB), offloading in Dar. A new row starts when the truck is back
   in the yard. What GPS cannot tell stays empty: nothing is guessed. Pure. */
import { siteById } from '../sites';
import { STOP_MIN, type Visit } from '../siteVisits';

const POST: Record<string, [order: number, column: string]> = {
  tunduma: [1, 'Tunduma'], nakonde: [2, 'Nakonde'], kas114: [3, 'Kasumbalesa 114'], sak114: [3, 'Kasumbalesa 114'],
  kas200: [4, 'Kasumbalesa 200'], sak200: [4, 'Kasumbalesa 200'], whisky: [5, 'Whisky'], lubumbashi: [6, 'Lubumbashi'],
};
const MINE = 7;
/** How far along the way a place is: 0 in Dar, 1 to 6 the posts, 7 a mine. */
const order = (v: Visit) => POST[v.place]?.[0] ?? (siteById(v.place)?.kind === 'mine' ? MINE : 0);

export interface AutoTrip {
  /** Tracker column → when (ISO). Columns GPS has nothing for are left out. */
  dates: Record<string, string>;
  /** Column → place id, for the columns that name a site. */
  sites: Record<string, string>;
  /** When this trip's visits begin; `isNew`: the truck came back to the yard first, so a new trip started. */
  from: string | null; isNew: boolean;
  /** Where it is now, when it is at a place on the map. */
  at: Visit | null;
  leg: 'OUTBOUND' | 'INBOUND' | 'WORKSHOP' | null;
}
export interface TripHint {
  /** The day the load was known to be off (sheet): the posts after it are on the way back (ISO). */
  turned?: string | null;
  /** Known to have reached its offloading place back in Dar (sheet). */
  home?: boolean;
  /** The sites the trip goes to, from the sheet or a message. One with no pin yet (lib/sites 'waiting') cannot
      be seen by GPS, so a stop somewhere else is not taken for it. */
  from?: string | null; dest?: string | null; alloc?: string | null;
  /** Visits that ended before this belong to an earlier trip (ISO). */
  since?: string | null;
}

/** Standing this long in the yard after a trip is the workshop, not a stop on the way to offload. */
const WORKSHOP_MIN = 24 * 60;
/** Back at the furthest post after this long: it went on to a mine that is not on the map. */
const MINE_DAYS = 2;
const noPin = (id: string | null | undefined) => !!id && !siteById(id)?.at.length;

export function tripDates(all: Visit[], hint: TripHint = {}): AutoTrip {
  const sorted = [...all].sort((a, b) => a.arrived.localeCompare(b.arrived)), open = sorted[sorted.length - 1];
  // a site counts when the truck stood there; the yard and the posts count when it was there at all
  let vs = sorted.filter((v) => (siteById(v.place) ? v.still >= STOP_MIN : true) && (!hint.since || !v.left || v.left >= hint.since));
  const out: AutoTrip = { dates: {}, sites: {}, from: null, isNew: false, at: open && !open.left ? open : null, leg: null };
  const turned = (v: Visit) => !!hint.turned && v.arrived >= hint.turned;

  // the newest trip only. A new one starts in the yard, once the truck is back in Dar and its load is off
  let cut = 0, road = false, home = false, dar: number[] = [];
  vs.forEach((v, i) => {
    const o = order(v);
    if (o > 0) {
      // out again without the yard being seen as the workshop: the new trip starts at the last stop in Dar
      if (road && dar.length && o === 1) { cut = dar.find((j) => vs[j].place === 'yard') ?? dar[dar.length - 1]; out.isNew = true; }
      road = true; home = false; dar = [];
      return;
    }
    if (v.place === 'yard' && (road || turned(v)) && (home || (hint.home && turned(v)) || v.still >= WORKSHOP_MIN)) { cut = i; road = false; out.isNew = true; hint = { ...hint, turned: null, home: false }; }
    else if (v.place !== 'yard') home = true;
    dar.push(i);
  });
  vs = vs.slice(cut);
  if (!vs.length) return out;
  out.from = vs[0].arrived;

  /** Arrival of the first and departure of the last of the visits; an arrival before GPS was kept stays empty. */
  const put = (list: Visit[], inCol: string, ...outCols: string[]) => {
    if (!list.length) return;
    const first = list[0], last = list[list.length - 1];
    if (!first.early) out.dates[inCol] = first.arrived;
    if (last.left) outCols.forEach((c) => { out.dates[c] = last.left!; });
  };

  const firstRoad = vs.findIndex((v) => order(v) > 0), lastRoad = vs.findLastIndex((v) => order(v) > 0);
  const before = firstRoad < 0 ? vs.filter((v) => !turned(v)) : vs.slice(0, firstRoad);
  const between = firstRoad < 0 ? [] : vs.slice(firstRoad, lastRoad + 1);
  const after = firstRoad < 0 ? vs.filter(turned) : vs.slice(lastRoad + 1);

  // the workshop, then loading in Dar: a stop before the workshop is the trip before
  const yardAt = before.findLastIndex((v) => v.place === 'yard');
  put(before.filter((v) => v.place === 'yard'), 'Workshop In', 'Workshop Out');
  const load = before.slice(yardAt + 1).pop();
  if (load && !(noPin(hint.from) && load.place !== hint.from)) { put([load], 'OB Arrive Loading', 'OB Loading Date', 'OB Exit Port'); out.sites['OB Loading Point'] = load.place; }

  // the mines: the first stop offloads, a later one somewhere else loads the return cargo
  const stops = between.filter((v) => order(v) === MINE);
  const cameOut = before.length > 0 || between.slice(0, between.findIndex((v) => order(v) === MINE)).length > 0;
  // the day it was offloaded it was still at the offloading place, so that place is never taken for the loading one
  const unloading = (v: Visit) => !turned(v) || (v.place === hint.dest && v.place !== hint.alloc);
  let off = stops.filter((v) => unloading(v) && v.place === stops.find(unloading)?.place);
  if (off.length && ((noPin(hint.dest) && off[0].place !== hint.dest) || (!cameOut && off[0].place !== hint.dest))) off = [];
  const rest = stops.filter((v) => !off.includes(v) && (!off.length || (v.place !== off[0].place && v.arrived > off[0].arrived)));
  // without the offloading seen, a mine is the loading one only when the trip is known to load there or to be empty
  const known = off.length ? rest : rest.filter((v) => turned(v) || (!!hint.alloc && v.place === hint.alloc));
  const back = known.filter((v) => v.place === known[known.length - 1].place);
  put(off, 'OB Arrive Offloading', 'OB Offloaded');
  if (off.length) out.sites['OB Destination'] = off[0].place;
  put(back, 'IB Arrive Mine', 'IB Exit Mine');
  if (back.length) out.sites['IB Allocation Mine'] = back[0].place;

  // the posts: on the way out up to the furthest place, on the way back after it
  const ord = between.map(order), top = Math.max(0, ...ord), firstTop = ord.indexOf(top), lastTop = ord.lastIndexOf(top);
  let turn = between.length; // the last index on the way out
  if (top === MINE) turn = cameOut ? firstTop : -1;
  else if (top >= 4) {
    const gap = (Date.parse(between[lastTop].arrived) - Date.parse(between[firstTop].left || between[firstTop].seen)) / 864e5;
    if (gap >= MINE_DAYS) turn = firstTop;
    // came down two posts or more: back, though when it turned was not seen
    else if (ord.slice(lastTop + 1).some((o) => o <= top - 2)) turn = ord.slice(0, firstTop).some((o) => o < top) || before.length ? firstTop : -1;
  }
  const isBack = (v: Visit, i: number) => turned(v) || i > turn;
  for (const name of new Set(Object.values(POST).map(([, n]) => n))) {
    const here = between.map((v, i) => ({ v, b: isBack(v, i) })).filter(({ v }) => POST[v.place]?.[1] === name);
    // the sheet has Lubumbashi on the way back only
    if (name !== 'Lubumbashi') put(here.filter((x) => !x.b).map((x) => x.v), 'OB ' + name + ' In', 'OB ' + name + ' Out');
    put(here.filter((x) => x.b).map((x) => x.v), 'IB ' + name + ' In', 'IB ' + name + ' Out');
  }

  // offloading back in Dar
  put(after.filter((v) => v.place !== 'yard'), 'IB Arrive Offloading', 'IB Offloaded');

  // the sheet calls a trip inbound once the return cargo is loaded
  const homeward = back.some((v) => v.left) || between.some((v, i) => order(v) < MINE && isBack(v, i)) || (after.length > 0 && between.length > 0);
  out.leg = homeward ? 'INBOUND' : between.length || load ? 'OUTBOUND' : out.at?.place === 'yard' ? 'WORKSHOP' : null;
  return out;
}
