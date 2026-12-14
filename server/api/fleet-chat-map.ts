/* GET /api/fleet-chat-map?t=<token> — the map snapshot behind a WhatsApp answer about one truck
   (fleet-chat/mapImage). The token is signed with FLEET_CHAT_KEY and expires after 15 minutes, so the
   link only works for the WhatsApp delivery it was made for. */
import { readToken } from '../fleet-chat/auth';
import { mapSnapshot, type TruckMap } from '../fleet-chat/mapImage';

export async function GET(req: Request): Promise<Response> {
  const r = readToken<TruckMap>(new URL(req.url).searchParams.get('t') || '');
  if (!r || typeof r.lat !== 'number' || typeof r.lng !== 'number') return new Response('This map link is invalid or has expired. Ask the FCL assistant again.', { status: 403 });
  const pic = await mapSnapshot({ ...r, plate: r.plate || '', where: r.where || '' });
  if (!pic) return new Response('The map could not be drawn right now', { status: 502 });
  return new Response(pic.data as BodyInit, { headers: { 'content-type': pic.mime, 'cache-control': 'private, max-age=900' } });
}
