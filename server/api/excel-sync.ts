/* POST /api/excel-sync — puts FCL's Excel workbooks into the database (Integrations → Excel trackers).
   The browser reads the .xlsx files itself (src/lib/excel/fclExcel) and sends what it read, so the
   request stays small; the server applies them (server/excel/sync.ts) with the service role, as it
   writes the FCL snapshot too, which staff can only read.
   Request:  header Authorization: Bearer <the signed-in user's Supabase access token>
             body { books: ParsedBook[], dry?: boolean }   dry: say what would change, write nothing
   Response: { status: 'ok', report } | { error } (401 not signed in, 400 bad body, 503 no database)
   Supabase mode only: in demo mode there is no database to sync into. */
import { supabaseAdmin } from '../fleet-chat/data';
import { staffUser } from '../whatsapp/staff';
import { reportLines, syncExcel } from '../excel/sync';
import { BOOK_LABEL, type ParsedBook } from '../../src/lib/excel/fclExcel';

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function POST(req: Request): Promise<Response> {
  const sb = supabaseAdmin();
  if (!sb) return json({ error: 'The database is not connected (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY on the server)' }, 503);
  const user = await staffUser(req, sb);
  if (!user) return json({ error: 'Sign in to FCL Fleet first' }, 401);
  let body: { books?: ParsedBook[]; dry?: boolean };
  try { body = (await req.json()) as typeof body; } catch { return json({ error: 'Body must be JSON' }, 400); }
  const books = Array.isArray(body.books) ? body.books.filter((b) => b && typeof b === 'object' && b.kind in BOOK_LABEL && b.data && typeof b.asOf === 'string') : [];
  if (!books.length) return json({ error: 'No FCL workbook in the request' }, 400);
  try {
    const report = await syncExcel(sb, books, { by: 'Excel sync · ' + (user.email || 'staff'), dry: !!body.dry });
    console.log('excel-sync', user.email, body.dry ? '(dry)' : '', '\n' + reportLines(report).join('\n'));
    return json({ status: 'ok', report });
  } catch (e) {
    console.error('excel-sync', e);
    return json({ error: (e as Error).message }, 500);
  }
}
