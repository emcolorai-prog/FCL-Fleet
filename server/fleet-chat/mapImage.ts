/* A map snapshot of a truck's position for WhatsApp: OpenStreetMap tiles (the same map the app's Live
   map uses) stitched around the point, with a red pin on it, as a PNG. Sent with the bot's answer when
   it is about one truck: as an image in the groups (server/whatsapp/agent.ts), and from
   /api/fleet-chat-map in the direct chat (n8n sends it as an image).
   The caption must credit "© OpenStreetMap contributors" (OSM tile licence). Tiles are kept in memory
   for the life of the function, so repeated questions do not fetch them again. */
import { PNG } from 'pngjs';

const TILE = 256;
const W = 640, H = 400, ZOOM = 13;
const UA = 'FCL-Fleet-WhatsApp-bot/1.0';
const tiles = new Map<string, PNG | null>();

async function tile(z: number, x: number, y: number): Promise<PNG | null> {
  const n = 2 ** z;
  const key = `${z}/${((x % n) + n) % n}/${y}`;
  if (tiles.has(key)) return tiles.get(key)!;
  let img: PNG | null = null;
  if (y >= 0 && y < n) {
    try {
      const r = await fetch(`https://tile.openstreetmap.org/${key}.png`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(8000) });
      if (r.ok) img = PNG.sync.read(Buffer.from(await r.arrayBuffer()));
    } catch (e) { console.warn('map tile', key, (e as Error).message); }
  }
  if (tiles.size > 300) tiles.delete(tiles.keys().next().value!);
  tiles.set(key, img);
  return img;
}

/** World pixel of a point at zoom z (Web Mercator, as the tiles are drawn). */
function worldPx(lat: number, lng: number, z: number) {
  const s = TILE * 2 ** z;
  const sin = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return { x: ((lng + 180) / 360) * s, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * s };
}

/** The pin: a circle above the point with a point at the bottom, grown by `g` pixels for the outline. */
function inPin(dx: number, dy: number, g: number) {
  const r = 12 + g, cy = -22;
  if (dx * dx + (dy - cy) ** 2 <= r * r) return true;
  // the tail: a triangle from the circle's sides down to the point
  if (dy < cy || dy > g) return false;
  const half = (r * (g - dy)) / (g - cy);
  return Math.abs(dx) <= half;
}

/** A PNG map of the area around a point, with a pin on it. Null when no tile could be fetched. */
export async function mapSnapshot(lat: number, lng: number, zoom = ZOOM): Promise<Uint8Array | null> {
  const c = worldPx(lat, lng, zoom);
  const left = Math.round(c.x - W / 2), top = Math.round(c.y - H / 2);
  const tx0 = Math.floor(left / TILE), tx1 = Math.floor((left + W - 1) / TILE);
  const ty0 = Math.floor(top / TILE), ty1 = Math.floor((top + H - 1) / TILE);
  const want: [number, number][] = [];
  for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) want.push([tx, ty]);
  const got = await Promise.all(want.map(([tx, ty]) => tile(zoom, tx, ty)));
  if (!got.some(Boolean)) return null;

  const out = new PNG({ width: W, height: H });
  // map background where a tile is missing
  for (let i = 0; i < W * H; i++) out.data.set([229, 227, 223, 255], i * 4);
  want.forEach(([tx, ty], k) => {
    const t = got[k];
    if (!t) return;
    const ox = tx * TILE - left, oy = ty * TILE - top;
    for (let y = Math.max(0, oy); y < Math.min(H, oy + TILE); y++) {
      for (let x = Math.max(0, ox); x < Math.min(W, ox + TILE); x++) {
        const si = ((y - oy) * t.width + (x - ox)) * 4, di = (y * W + x) * 4;
        out.data[di] = t.data[si]; out.data[di + 1] = t.data[si + 1]; out.data[di + 2] = t.data[si + 2]; out.data[di + 3] = 255;
      }
    }
  });

  // the pin, with its tip on the truck's position: white outline, red body, white dot
  const px = W / 2, py = H / 2;
  for (let y = py - 40; y <= py + 3; y++) {
    for (let x = px - 17; x <= px + 17; x++) {
      const dx = x - px, dy = y - py;
      let rgb: number[] | null = null;
      if (inPin(dx, dy, 0)) rgb = dx * dx + (dy + 22) ** 2 <= 16 ? [255, 255, 255] : [224, 49, 49];
      else if (inPin(dx, dy, 2.5)) rgb = [255, 255, 255];
      if (rgb) out.data.set([...rgb, 255], (y * W + x) * 4);
    }
  }
  return new Uint8Array(PNG.sync.write(out));
}

/** What a map is of: one truck and where it is. */
export interface TruckMap { lat: number; lng: number; plate: string; where: string }

export const mapCaption = (m: TruckMap) =>
  `📍 *FCL Fleet* · *${m.plate}* · ${m.where}\nhttps://maps.google.com/?q=${m.lat.toFixed(5)},${m.lng.toFixed(5)}\n_Map © OpenStreetMap contributors_`;
