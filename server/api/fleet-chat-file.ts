/* GET /api/fleet-chat-file?t=<token> — the Excel file behind a WhatsApp report reply.
   The token is signed with FLEET_CHAT_KEY and expires after 15 minutes, so the link only works for
   the WhatsApp delivery it was made for. The workbook is rebuilt from the data on each request,
   with the live GPS history for its period (fleet-chat/liveReports). */
import { readToken } from '../fleet-chat/auth';
import { workspace } from '../fleet-chat/data';
import { bookFor, type FileReq } from '../fleet-chat/reports';
import { buildXlsx } from '../../src/lib/xlsx';

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const r = readToken<FileReq>(url.searchParams.get('t') || '');
  if (!r) return new Response('This report link is invalid or has expired. Ask the FCL assistant again.', { status: 403 });
  const w = await workspace(url.origin);
  if (!w.F) return new Response('No FCL data on the server', { status: 404 });
  const b = await bookFor(w, r);
  return new Response(buildXlsx(b.sheets) as BodyInit, {
    headers: {
      'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition': `attachment; filename="${b.file.replace(/["\\]/g, '')}"`,
      'cache-control': 'no-store',
    },
  });
}
