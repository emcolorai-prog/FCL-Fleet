/* FCL's loading areas, mines and offloading points on the map (FCL's sheets name 34). GPS dates loading,
   mine and offloading from them (lib/siteVisits). 23 are placed: from where FCL's own trucks stood on the
   days the groups reported them there, from online maps, or both. The other 11 wait for a Google Maps pin
   of the gate from FCL: they have no position here and nothing is dated from them until one is given.
   To add a pin: put it in `at` below and set `from` to 'pin', then run npm run backfill:visits.
   Names are spelled many ways in the sheets and messages ("Tcc Mine", "Jin Xun"): siteNamed() knows them. */

export type SiteKind = 'dar' | 'mine';
export interface Site {
  id: string; name: string;
  /** dar: a warehouse or depot in Dar es Salaam (loading out, offloading back). mine: a mine, plant or yard in
      the DRC (offloading out, loading back). */
  kind: SiteKind;
  country: 'Tanzania' | 'DRC';
  /** Points a truck can be at (a large mine has more than one), and how near counts as there (km).
      Empty: not placed yet, waiting for FCL's pin. */
  at: [lat: number, lng: number][];
  km: number;
  /** How it was placed. gps: FCL's trucks stood there; map: online maps only, no truck seen there yet; pin: sent by FCL. */
  from: 'gps' | 'map' | 'gps+map' | 'pin' | 'waiting';
  /** Other spellings, compared without spaces, case or the word "mine". */
  aka?: string[];
}

const S = (id: string, name: string, kind: SiteKind, from: Site['from'], at: Site['at'], km = 1, aka: string[] = []): Site =>
  ({ id, name, kind, country: kind === 'dar' ? 'Tanzania' : 'DRC', at, km, from, aka });

export const SITES: Site[] = [
  // Dar es Salaam
  S('dcg', 'DCG Kisarawe', 'dar', 'gps+map', [[-6.9469, 39.0057]], 1.5, ['DCG']),
  S('aficd', 'AFICD Mchicha', 'dar', 'gps+map', [[-6.85368, 39.23022]], 0.6, ['AFICD', 'Mchicha', 'Tazara Mchicha']),
  S('vikindu', 'Bridge Vikindu', 'dar', 'gps', [[-6.99502, 39.30703]], 1, ['Vikindu']),
  S('tazara', 'Tazara Bravo', 'dar', 'gps+map', [[-6.84695, 39.24398]], 0.6),
  S('agl', 'AGL Mwananchi', 'dar', 'map', [[-6.8154, 39.2234]], 0.6, ['Mwananchi']),
  S('honest', 'Honest Vigunguti', 'dar', 'waiting', [], 0.6, ['Honest', 'Vigunguti', 'Vingunguti']),
  S('kicd', 'KICD Kurasini', 'dar', 'waiting', [], 0.6, ['KICD']),
  S('bridge', 'Bridge Warehouse Kurasini', 'dar', 'waiting', [], 0.6, ['Bridge Warehouse', 'Bridge Kurasini']),
  // mines and sites in the DRC
  S('tcc', 'TCC Mine', 'mine', 'gps+map', [[-10.64082, 25.478]], 0.55),
  S('comika', 'Comika Mine', 'mine', 'gps+map', [[-10.87493, 26.56865]], 1.5),
  S('lcs', 'LCS Mine', 'mine', 'gps+map', [[-10.82724, 25.68671]], 1.5),
  S('tfm', 'TFM Mine', 'mine', 'gps+map', [[-10.56397, 26.30506], [-10.5705, 26.1966], [-10.6395, 26.2893]], 1.5),
  S('commus', 'Commus Mine', 'mine', 'gps+map', [[-10.74736, 25.42443]], 1.5),
  S('sicomine', 'Sicomine', 'mine', 'gps+map', [[-10.72728, 25.38108]], 1.5, ['Sicomines']),
  S('mumi', 'Mumi Mine', 'mine', 'map', [[-10.795, 25.8015]], 2, ['Mutanda']),
  S('lamikal', 'Lamikal Mine', 'mine', 'map', [[-10.6377, 25.9904]], 1.5),
  S('metalkol', 'Metalkol', 'mine', 'map', [[-10.6414, 25.4217]], 1.5),
  S('thomas', 'Thomas Mine', 'mine', 'map', [[-10.6681, 25.4817]], 1),
  S('jinxun', 'Jinxun Mine', 'mine', 'map', [[-10.8115, 25.7251]], 1.2, ['Jin Xun']),
  S('mmt', 'MMT Mine', 'mine', 'map', [[-10.639, 25.4882]], 0.55),
  S('kcc', 'KCC Mine', 'mine', 'map', [[-10.6794, 25.391]], 1.2),
  S('kfm', 'KFM Mine', 'mine', 'map', [[-10.7686, 25.9996]], 1.5, ['Kisanfu']),
  S('kpm', 'KPM Mine', 'mine', 'map', [[-10.9696, 26.6619]], 1.5),
  S('musonoi', 'Musonoi Mine', 'mine', 'map', [[-10.6982, 25.4626]], 1.2),
  S('cdm', 'CDM Lukini', 'mine', 'map', [[-11.5173, 27.4287]], 1.2, ['CDM', 'Lukuni']),
  S('hanrui', 'Hanrui', 'mine', 'map', [[-10.6427, 25.4698]], 0.5),
  S('kik', 'KIK Mine', 'mine', 'waiting', [], 1, ['KIK Mine Kolwezi']),
  S('kingakila', 'Kingakila Mine', 'mine', 'waiting', [], 1, ['Kinga Kila']),
  S('connex', 'Connex', 'mine', 'waiting', [], 1),
  S('kamoto', 'Kamoto Mine', 'mine', 'waiting', [], 1),
  S('luilu', 'Luilu Mine', 'mine', 'waiting', [], 1),
  S('chemaf', 'Chemaf Mine', 'mine', 'waiting', [], 1),
  S('zhanfei', 'Zhanfei Mine', 'mine', 'waiting', [], 1),
  S('hcm', 'HCM Mine', 'mine', 'waiting', [], 1),
];

export const placed = (s: Site) => s.at.length > 0;
export const siteById = (id: string) => SITES.find((s) => s.id === id);

const key = (s: string) => s.toLowerCase().replace(/\bmines?\b/g, '').replace(/[^a-z0-9]/g, '');
const BY_NAME = new Map(SITES.flatMap((s) => [s.name, ...(s.aka || [])].map((n) => [key(n), s] as const)));
/** The site a sheet or message means by this name, whatever the spelling; null when it is not one of them. */
export const siteNamed = (name: string | null | undefined): Site | null => (name ? BY_NAME.get(key(name)) || null : null);

export const kmBetween = (aLat: number, aLng: number, bLat: number, bLng: number) => {
  const r = Math.PI / 180, dLat = (bLat - aLat) * r, dLng = (bLng - aLng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};

/** Some sites are about 1 km apart (TCC, MMT, Hanrui): the nearest one a truck is inside of is where it is.
    A truck at a site stays there until it is 1.5 times as far out, so GPS jitter does not end the visit. */
export function siteAt(lat: number, lng: number, was: string | null = null): Site | null {
  let best: Site | null = null, bd = Infinity;
  for (const s of SITES) for (const [a, b] of s.at) {
    const d = kmBetween(lat, lng, a, b);
    const r = d / (was === s.id ? s.km * 1.5 : s.km);
    if (r <= 1 && r < bd) { bd = r; best = s; }
  }
  return best;
}
