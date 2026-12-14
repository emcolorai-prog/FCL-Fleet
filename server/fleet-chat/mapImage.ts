/* A picture of one truck on the Live map, for WhatsApp: the satellite view of the app's Live map (Esri
   World Imagery with Esri's roads and place names on top), the truck's last-24 h GPS trail coloured by speed with direction arrows, stops (P) and its start,
   the truck as the map shows a selected truck (status colour, plate label), a card with its details and
   the speed legend. Colours and rules come from lib/mapStyle, shared with the app's Live map.
   Sent after the bot's answer when it is about one truck: as an image in the groups
   (server/whatsapp/agent.ts), and from /api/fleet-chat-map in the direct chat (n8n sends it as an image).
   Drawn as SVG and turned into a PNG with resvg (WebAssembly; the app's fonts, Inter and JetBrains Mono,
   are in server/fleet-chat/fonts). If that fails, a plain map with a pin is sent instead.
   The picture credits Esri and its sources on its bottom edge (as the Live map does). Tiles are kept in memory
   for the life of the function, so repeated questions do not fetch them again. */
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import jpeg from 'jpeg-js';
import { MAP_COLORS, SPEED_BANDS, bearing, clock, routeStops, segSpeed, speedColor, type TrailPt } from '../../src/lib/mapStyle';
import { ago, date, num } from '../../src/lib/format';
import { supabaseAdmin } from './data';

/** What a map is of: one truck, where it is, and what the card on the picture says about it. */
export interface TruckMap {
  lat: number; lng: number; plate: string; where: string;
  /** The live map status (Moving, Stopped, At border…) */
  status?: string; speed?: number | null; fix?: string | null; km24?: number | null;
  driver?: string; route?: string; trip?: string;
}

/* ---------------- tiles ---------------- */

const TILE = 256;
const UA = 'FCL-Fleet-WhatsApp-bot/1.0';
/** A tile layer: where its tiles come from. */
interface Layer { id: string; url: (z: number, x: number, y: number) => string }
const ESRI = (svc: string): Layer => ({ id: svc, url: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/${svc}/MapServer/tile/${z}/${y}/${x}` });
/** The Live map's satellite view: imagery, then the roads and the place names over it. */
const SATELLITE: Layer[] = [ESRI('World_Imagery'), ESRI('Reference/World_Transportation'), ESRI('Reference/World_Boundaries_and_Places')];
const SAT_CREDIT = 'Imagery © Esri, Maxar, Earthstar Geographics · Esri, HERE, Garmin';
/** OpenStreetMap, for the plain map with a pin (its PNG tiles can be read without the renderer). */
const OSM: Layer = { id: 'osm', url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png` };

interface Img { data: Buffer; mime: string }
const tiles = new Map<string, Img | null>();

/** One tile of a layer (null when it cannot be had). */
async function tile(layer: Layer, z: number, x: number, y: number): Promise<Img | null> {
  const n = 2 ** z, xx = ((x % n) + n) % n;
  const key = `${layer.id}/${z}/${xx}/${y}`;
  if (tiles.has(key)) return tiles.get(key)!;
  let img: Img | null = null;
  if (y >= 0 && y < n) {
    try {
      const r = await fetch(layer.url(z, xx, y), { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(8000) });
      const mime = (r.headers.get('content-type') || '').split(';')[0].trim();
      if (r.ok && mime.startsWith('image/')) img = { data: Buffer.from(await r.arrayBuffer()), mime };
    } catch (e) { console.warn('map tile', key, (e as Error).message); }
  }
  if (tiles.size > 600) tiles.delete(tiles.keys().next().value!);
  tiles.set(key, img);
  return img;
}

/** World pixel of a point at zoom z (Web Mercator, as the tiles are drawn). */
function worldPx(lat: number, lng: number, z: number) {
  const s = TILE * 2 ** z;
  const sin = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return { x: ((lng + 180) / 360) * s, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * s };
}

/** The tiles that cover a w×h view whose top-left world pixel is (left, top), each with its layers' images
    (bottom first; null where a layer has none). */
async function tilesFor(z: number, left: number, top: number, w: number, h: number, layers: Layer[]) {
  const want: { x: number; y: number; ox: number; oy: number }[] = [];
  for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + h - 1) / TILE); ty++)
    for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + w - 1) / TILE); tx++) want.push({ x: tx, y: ty, ox: tx * TILE - left, oy: ty * TILE - top });
  const got = await Promise.all(want.map((t) => Promise.all(layers.map((l) => tile(l, z, t.x, t.y)))));
  return want.map((t, i) => ({ ...t, imgs: got[i] }));
}

/* ---------------- the trail ---------------- */

/** The truck's GPS points of the last 24 h (live tracking, gps_track), ending at its position now. */
async function trailOf(m: TruckMap): Promise<TrailPt[]> {
  const sb = supabaseAdmin();
  let pts: TrailPt[] = [];
  if (sb && m.plate) {
    const since = new Date(Date.now() - 24 * 3600e3).toISOString();
    const { data, error } = await sb.from('gps_track').select('at,lat,lng,speed').eq('plate', m.plate).gte('at', since).order('at').limit(2000);
    if (error) console.warn('map trail', m.plate, error.message);
    pts = (data || []).filter((p) => p.lat != null && p.lng != null).map((p) => [p.lat as number, p.lng as number, (p.speed as number) ?? 0, Math.round(Date.parse(p.at as string) / 6e4)]);
  }
  const last = pts[pts.length - 1];
  if (pts.length && (last[0] !== m.lat || last[1] !== m.lng)) pts.push([m.lat, m.lng, m.speed ?? undefined, undefined]);
  return pts;
}

/* ---------------- the picture ---------------- */

/** A picture's size, where the trail is fitted, whether it has the truck card, and its plate's font size. */
interface Layout { w: number; h: number; fit: { x: number; y: number; w: number; h: number }; card: boolean; plate: number }
const CARD = { x: 20, y: 20, w: 350 };
/** The full picture: the truck card on the left, the trail fitted into the map to its right. */
const FULL: Layout = { w: 1000, h: 640, card: true, plate: 14, fit: { x: CARD.x + CARD.w + 50, y: 70, w: 1000 - (CARD.x + CARD.w + 50) - 50, h: 640 - 70 - 60 } };
/** The preview of a location message, small in the chat: only the map, the trail and the truck, drawn big,
    kept in the middle band (WhatsApp may crop the top and bottom of a location's picture). */
const PREVIEW: Layout = { w: 800, h: 400, card: false, plate: 22, fit: { x: 90, y: 95, w: 800 - 270, h: 400 - 190 } };

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Text in lines that fit in `px` at font size `fs` (about `em` of the size a character), at most `max` lines. */
function wrap(s: string, px: number, fs: number, max = 2, em = 0.57): string[] {
  const n = Math.floor(px / (fs * em)), out: string[] = [];
  let cur = '';
  for (const word of s.split(/\s+/)) {
    const next = cur ? cur + ' ' + word : word;
    if (next.length <= n) { cur = next; continue; }
    if (cur) out.push(cur);
    cur = word;
  }
  if (cur) out.push(cur);
  const lines = out.slice(0, max).map((l) => (l.length > n ? l.slice(0, n - 1) + '…' : l));
  if (out.length > max) lines[max - 1] = lines[max - 1].slice(0, n - 1).replace(/\s*$/, '') + '…';
  return lines;
}

/** The zoom and the view's top-left world pixel that show the trail (or the truck) in the free part of the map. */
function view(m: TruckMap, trail: TrailPt[], L: Layout) {
  const FIT = L.fit;
  const pts: [number, number][] = [[m.lat, m.lng], ...trail.map((p) => [p[0], p[1]] as [number, number])];
  const box = (z: number) => {
    const px = pts.map(([a, b]) => worldPx(a, b, z));
    const xs = px.map((p) => p.x), ys = px.map((p) => p.y);
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  };
  let z = 13;
  while (z > 4) { const b = box(z); if (b.x1 - b.x0 <= FIT.w && b.y1 - b.y0 <= FIT.h) break; z--; }
  const b = box(z);
  return { z, left: Math.round((b.x0 + b.x1) / 2 - (FIT.x + FIT.w / 2)), top: Math.round((b.y0 + b.y1) / 2 - (FIT.y + FIT.h / 2)) };
}

/** The imagery's credit on the bottom-right edge. */
const credit = (W: number, H: number, fs: number) => {
  const w = Math.round(SAT_CREDIT.length * fs * 0.52 + 16), h = fs + 10;
  return `<rect x="${W - w}" y="${H - h}" width="${w}" height="${h}" fill="#fff" fill-opacity="0.75"/><text x="${W - 8}" y="${H - h / 2 + fs * 0.36}" text-anchor="end" font-size="${fs}" font-weight="500" fill="#344054">${esc(SAT_CREDIT)}</text>`;
};

/** The picture as SVG (tiles embedded). Null when no tile could be fetched. */
async function pictureSvg(m: TruckMap, trail: TrailPt[], L: Layout): Promise<string | null> {
  const W = L.w, H = L.h;
  const { z, left, top } = view(m, trail, L);
  const tl = await tilesFor(z, left, top, W, H, SATELLITE);
  // no picture without the imagery itself
  if (!tl.some((t) => t.imgs[0])) return null;
  const at = (lat: number, lng: number) => { const p = worldPx(lat, lng, z); return { x: +(p.x - left).toFixed(1), y: +(p.y - top).toFixed(1) }; };
  const o: string[] = [];
  o.push(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Inter">`,
    '<defs><filter id="sh" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="4" stdDeviation="8" flood-color="#101828" flood-opacity="0.18"/></filter>',
    '<filter id="sh2" x="-50%" y="-50%" width="200%" height="200%"><feDropShadow dx="0" dy="1" stdDeviation="2" flood-color="#000" flood-opacity="0.4"/></filter></defs>',
    `<rect width="${W}" height="${H}" fill="#1D2939"/>`);
  for (const t of tl) for (const img of t.imgs) if (img) o.push(`<image x="${t.ox}" y="${t.oy}" width="${TILE}" height="${TILE}" xlink:href="data:${img.mime};base64,${img.data.toString('base64')}"/>`);

  /* the trail: a dark casing, then each stretch in its speed's colour (as on the Live map) */
  if (trail.length > 1) {
    const xy = trail.map((p) => at(p[0], p[1]));
    o.push(`<polyline points="${xy.map((p) => p.x + ',' + p.y).join(' ')}" fill="none" stroke="#0B1220" stroke-width="9" stroke-opacity="0.55" stroke-linejoin="round" stroke-linecap="round"/>`);
    let run: string[] = [], col = '';
    const flush = () => { if (run.length > 1) o.push(`<polyline points="${run.join(' ')}" fill="none" stroke="${col}" stroke-width="5.5" stroke-linejoin="round" stroke-linecap="round"/>`); };
    const arrows: string[] = [];
    let sinceArrow = 60;
    for (let i = 1; i < trail.length; i++) {
      const sp = segSpeed(trail[i - 1], trail[i]), c = speedColor(sp), a = xy[i - 1], b = xy[i];
      if (c !== col) { flush(); run = [a.x + ',' + a.y]; col = c; }
      run.push(b.x + ',' + b.y);
      /* a direction arrow every 110 px or so of moving route */
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      sinceArrow += len;
      if (sp >= 10 && len > 0 && sinceArrow >= 110) {
        sinceArrow = 0;
        // pointed along a longer stretch of the route, so GPS jitter between two points does not turn it
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, deg = Math.round(bearing(trail[Math.max(0, i - 4)], trail[Math.min(trail.length - 1, i + 3)]));
        arrows.push(`<g transform="translate(${mx.toFixed(1)} ${my.toFixed(1)})"><circle r="11.5" fill="${c}" stroke="#fff" stroke-width="2" filter="url(#sh2)"/><path d="M0 -8 L5 6.5 L0 3 L-5 6.5 Z" fill="#fff" stroke="#fff" stroke-width="0.8" stroke-linejoin="round" transform="rotate(${deg})"/></g>`);
      }
    }
    flush();
    o.push(...arrows);
    /* stops of 30 min or more, and where the 24 h started */
    for (const s of routeStops(trail)) {
      const p = xy[s.i];
      o.push(`<g transform="translate(${p.x} ${p.y})" filter="url(#sh2)"><rect x="-11" y="-11" width="22" height="22" rx="5" fill="#1D2939" stroke="#fff" stroke-width="2"/><text y="4.5" text-anchor="middle" font-size="12" font-weight="800" fill="#fff">P</text></g>`);
    }
    const s0 = xy[0];
    o.push(`<g transform="translate(${s0.x} ${s0.y})"><circle r="15" fill="#12B76A" fill-opacity="0.35"/><circle r="11.5" fill="#12B76A" stroke="#fff" stroke-width="2" filter="url(#sh2)"/><path d="M-3 -5.5 L6 0 L-3 5.5 Z" fill="#fff"/></g>`);
  }

  /* the truck, as the map shows the selected truck: its status colour, a ring, the plate */
  const color = MAP_COLORS[m.status || ''] || '#F76707', t = at(m.lat, m.lng);
  const ps = L.plate, plateW = Math.round(m.plate.length * ps * 0.61 + ps), plateH = Math.round(ps * 1.7);
  o.push(`<g transform="translate(${t.x} ${t.y})"><circle r="19" fill="${color}" fill-opacity="0.18" stroke="${color}" stroke-width="2" stroke-opacity="0.7"/>`,
    `<circle r="11" fill="${color}" stroke="#fff" stroke-width="3.5" filter="url(#sh2)"/>`,
    `<g transform="translate(20 ${-plateH / 2})"><rect width="${plateW}" height="${plateH}" rx="${Math.round(ps / 2.8)}" fill="#fff" fill-opacity="0.95" stroke="#101828" stroke-opacity="0.15" filter="url(#sh2)"/><text x="${ps / 2}" y="${(plateH + ps * 0.72) / 2}" font-family="JetBrains Mono" font-size="${ps}" font-weight="700" fill="#101828">${esc(m.plate)}</text></g></g>`);
  if (!L.card) {
    o.push(credit(W, H, 10));
    o.push('</svg>');
    return o.join('');
  }

  /* the card: the truck's details, like the truck panel of the Live map */
  const rows: [string, string][] = [
    ['Where', m.where.replace(/^near /, 'Near ').replace(/^at /, 'At ')],
    ...(m.route ? [['Route', m.route] as [string, string]] : []),
    ...(m.driver ? [['Driver', m.driver] as [string, string]] : []),
    ...(m.trip ? [['Trip', m.trip] as [string, string]] : []),
    ['Last GPS', m.fix ? `${ago(m.fix)} · ${clock(Math.round(Date.parse(m.fix) / 6e4))} EAT` : 'no fix'],
    ...(m.km24 != null ? [['Last 24 h', num(m.km24) + ' km'] as [string, string]] : []),
  ];
  const LINE = 19, ROW = 9, vw = CARD.w - 120;
  const cells = rows.map(([k, v]) => [k, wrap(v, vw, 13.5)] as [string, string[]]);
  const cardH = 128 + cells.reduce((s, [, l]) => s + l.length * LINE + ROW, 0) + 6;
  const status = (m.status || 'Position') + (m.speed != null && m.speed > 0 ? ` · ${num(m.speed)} km/h` : '');
  const pillW = Math.round(status.length * 7.6 + 34);
  o.push(`<clipPath id="card"><rect width="${CARD.w}" height="${cardH}" rx="14"/></clipPath>`,
    `<g transform="translate(${CARD.x} ${CARD.y})"><rect width="${CARD.w}" height="${cardH}" rx="14" fill="#fff" filter="url(#sh)"/>`,
    `<rect width="${CARD.w}" height="5" fill="#F76707" clip-path="url(#card)"/>`,
    `<text x="20" y="32" font-size="11.5" font-weight="800" fill="#F76707" letter-spacing="1.2">FCL FLEET · LIVE MAP</text>`,
    `<text x="20" y="66" font-size="28" font-weight="800" fill="#101828" letter-spacing="-0.3">${esc(m.plate)}</text>`,
    `<g transform="translate(20 82)"><rect width="${pillW}" height="26" rx="13" fill="${color}" fill-opacity="0.14"/><circle cx="14" cy="13" r="5" fill="${color}"/><text x="25" y="17.5" font-size="13" font-weight="700" fill="#101828">${esc(status)}</text></g>`);
  let y = 142;
  for (const [k, lines] of cells) {
    o.push(`<text x="20" y="${y}" font-size="13" font-weight="500" fill="#667085">${esc(k)}</text>`);
    lines.forEach((l, j) => o.push(`<text x="100" y="${y + j * LINE}" font-size="13.5" font-weight="700" fill="#101828">${esc(l)}</text>`));
    y += lines.length * LINE + ROW;
  }
  o.push('</g>');

  /* the speed legend, as on the Live map */
  if (trail.length > 1) {
    const lh = 34 + SPEED_BANDS.length * 21 + 2 * 23 + 8, ly = H - 20 - lh;
    o.push(`<g transform="translate(${CARD.x} ${ly})"><rect width="170" height="${lh}" rx="10" fill="#fff" fill-opacity="0.96" stroke="#D0D5DD" filter="url(#sh)"/>`,
      `<text x="14" y="24" font-size="12.5" font-weight="800" fill="#344054">Route · last 24 h</text>`);
    SPEED_BANDS.forEach(([, c, label], i) => {
      const y = 44 + i * 21;
      o.push(`<rect x="14" y="${y - 6}" width="24" height="6" rx="3" fill="${c}"/><text x="48" y="${y}" font-size="12" font-weight="500" fill="#344054">${esc(label)}</text>`);
    });
    const y2 = 44 + SPEED_BANDS.length * 21;
    o.push(`<g transform="translate(26 ${y2 - 4})"><rect x="-8" y="-8" width="16" height="16" rx="4" fill="#1D2939" stroke="#fff" stroke-width="1.5"/><text y="3.5" text-anchor="middle" font-size="9.5" font-weight="800" fill="#fff">P</text></g><text x="48" y="${y2}" font-size="12" font-weight="500" fill="#344054">Stop, 30 min or more</text>`,
      `<g transform="translate(26 ${y2 + 19})"><circle r="8" fill="#12B76A" stroke="#fff" stroke-width="1.5"/><path d="M-2.2 -4 L4.4 0 L-2.2 4 Z" fill="#fff"/></g><text x="48" y="${y2 + 23}" font-size="12" font-weight="500" fill="#344054">Start of the 24 h</text>`, '</g>');
  }

  /* when, and the map's credit */
  const when = 'Live · ' + date(new Date().toISOString(), true) + ' EAT';
  const ww = Math.round(when.length * 7.2 + 26);
  o.push(`<g transform="translate(${W - 20 - ww} 20)"><rect width="${ww}" height="30" rx="15" fill="#fff" fill-opacity="0.95" filter="url(#sh)"/><circle cx="15" cy="15" r="4.5" fill="#12B76A"/><text x="26" y="19.5" font-size="12.5" font-weight="700" fill="#344054">${esc(when)}</text></g>`);
  o.push(credit(W, H, 11));
  o.push('</svg>');
  return o.join('');
}

/* ---------------- SVG → PNG ---------------- */

const file = (p: string) => fs.readFileSync(path.join(process.cwd(), p));
let ready: Promise<void> | null = null;
let fonts: Uint8Array[] | null = null;
function renderer() {
  fonts ??= ['Inter_500Medium.ttf', 'Inter_700Bold.ttf', 'Inter_800ExtraBold.ttf', 'JetBrainsMono_700Bold.ttf'].map((f) => new Uint8Array(file('server/fleet-chat/fonts/' + f)));
  ready ??= initWasm(file('node_modules/@resvg/resvg-wasm/index_bg.wasm')).catch((e) => { ready = null; throw e; });
  return ready;
}

async function draw<T>(svg: string, out: (img: ReturnType<InstanceType<typeof Resvg>['render']>) => T): Promise<T> {
  await renderer();
  const r = new Resvg(svg, { font: { fontBuffers: fonts!, defaultFontFamily: 'Inter' }, fitTo: { mode: 'original' } });
  try { return out(r.render()); } finally { r.free(); }
}

/** The plain map: tiles around the point with a red pin on it (when the picture cannot be drawn). */
async function plainPin(lat: number, lng: number): Promise<Uint8Array | null> {
  const w = 640, h = 400, z = 13, c = worldPx(lat, lng, z);
  const left = Math.round(c.x - w / 2), top = Math.round(c.y - h / 2);
  const tl = await tilesFor(z, left, top, w, h, [OSM]);
  if (!tl.some((t) => t.imgs[0])) return null;
  const out = new PNG({ width: w, height: h });
  for (let i = 0; i < w * h; i++) out.data.set([229, 227, 223, 255], i * 4);
  for (const t of tl) {
    if (!t.imgs[0]) continue;
    const img = PNG.sync.read(t.imgs[0].data);
    for (let y = Math.max(0, t.oy); y < Math.min(h, t.oy + TILE); y++)
      for (let x = Math.max(0, t.ox); x < Math.min(w, t.ox + TILE); x++) {
        const si = ((y - t.oy) * img.width + (x - t.ox)) * 4, di = (y * w + x) * 4;
        out.data[di] = img.data[si]; out.data[di + 1] = img.data[si + 1]; out.data[di + 2] = img.data[si + 2]; out.data[di + 3] = 255;
      }
  }
  const px = w / 2, py = h / 2;
  const inPin = (dx: number, dy: number, g: number) => {
    const r = 12 + g, cy = -22;
    if (dx * dx + (dy - cy) ** 2 <= r * r) return true;
    if (dy < cy || dy > g) return false;
    return Math.abs(dx) <= (r * (g - dy)) / (g - cy);
  };
  for (let y = py - 40; y <= py + 3; y++)
    for (let x = px - 17; x <= px + 17; x++) {
      const dx = x - px, dy = y - py;
      const rgb = inPin(dx, dy, 0) ? (dx * dx + (dy + 22) ** 2 <= 16 ? [255, 255, 255] : [224, 49, 49]) : inPin(dx, dy, 2.5) ? [255, 255, 255] : null;
      if (rgb) out.data.set([...rgb, 255], (y * w + x) * 4);
    }
  return new Uint8Array(PNG.sync.write(out));
}

/** A rendered picture as JPEG (satellite imagery is a photo: far smaller than PNG). */
const toJpeg = (img: { pixels: Uint8Array; width: number; height: number }, q: number) => new Uint8Array(jpeg.encode({ data: Buffer.from(img.pixels), width: img.width, height: img.height }, q).data);

/** The truck's picture on the Live map with its card (JPEG; the plain map with a pin is a PNG). Null when
    no map tile could be fetched. */
export async function mapSnapshot(m: TruckMap): Promise<{ data: Uint8Array; mime: string } | null> {
  try {
    const svg = await pictureSvg(m, await trailOf(m).catch(() => []), FULL);
    return svg ? { data: await draw(svg, (img) => toJpeg(img, 86)), mime: 'image/jpeg' } : null;
  } catch (e) {
    console.error('map picture (sending the plain map)', m.plate, e);
    const png = await plainPin(m.lat, m.lng);
    return png ? { data: png, mime: 'image/png' } : null;
  }
}

/** The preview of a location message (the truck and its trail, no card), as base64 JPEG. Throws when it
    cannot be drawn. */
export async function mapPreview(m: TruckMap): Promise<string> {
  const svg = await pictureSvg(m, await trailOf(m).catch(() => []), PREVIEW);
  if (!svg) throw new Error('no map tiles');
  return Buffer.from(await draw(svg, (img) => toJpeg(img, 80))).toString('base64');
}

/** A location message's name and address: the plate, then status, speed and place. */
export const placeOf = (m: TruckMap) => ({
  name: m.plate + (m.status ? ' · ' + m.status : '') + (m.speed ? ' · ' + num(m.speed) + ' km/h' : ''),
  address: m.where.replace(/^near /, 'Near ').replace(/^at /, 'At '),
});

/** The text without Google Maps links (the picture opens the location): a line that held only a link and
    its label ("Map: https://…") goes, a link inside a sentence is taken out. */
const MAPS_LINK = /[(<]?https?:\/\/(?:www\.)?(?:maps\.google\.[a-z.]+|google\.[a-z.]+\/maps|maps\.app\.goo\.gl|goo\.gl\/maps)[^\s)>]*[)>]?/giu;
const LABEL_ONLY = /^[\s•*_~\-–·|📍🗺️]*(?:(?:google\s*)?maps?|location|position|link|ramani|mahali|view on map|open in maps)?[\s*_~:：\-–·|]*$/iu;
export function withoutMapLinks(text: string): string {
  return text.split('\n').flatMap((l) => {
    if (!l.match(MAPS_LINK)) return [l];
    const rest = l.replace(MAPS_LINK, '').replace(/ {2,}/g, ' ').replace(/\s+([.,;)])/g, '$1').replace(/\(\s+/g, '(').replace(/[\s:·|,–-]+$/u, '');
    return LABEL_ONLY.test(rest) ? [] : [rest];
  }).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
