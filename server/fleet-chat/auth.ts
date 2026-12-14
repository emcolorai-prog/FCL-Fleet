/* Who may use the WhatsApp assistant.
   FLEET_CHAT_KEY    shared secret that n8n sends in the x-fleet-chat-key header (required).
   Allowed numbers   are managed in the app: Users & access → WhatsApp access (table chat_users).
                     Each has a role: manager (an administrator: all data, incl. finance), ops (operations + creating
                     records) or viewer (read-only), and can be blocked. The table is read on every
                     message, so a change applies to the next message.
   FLEET_CHAT_PHONES optional fallback, e.g. "255712345678:manager,255754000111:ops". Needed only in
                     demo mode (no Supabase), where the app has no database the server can read.
   Numbers on neither list get "unauthorized". */
import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

export type Role = 'manager' | 'ops' | 'viewer';
const ROLES: Role[] = ['manager', 'ops', 'viewer'];
/** A role as written: an administrator ("admin", "owner") has all access, as a manager. Unknown: ops. */
const roleOfName = (r: unknown): Role => {
  const n = String(r || '').trim().toLowerCase();
  if (/^(admin|administrator|owner|manager)$/.test(n)) return 'manager';
  return ROLES.includes(n as Role) ? (n as Role) : 'ops';
};

export const digits = (p: string) => String(p || '').replace(/\D/g, '');
// Compare on the last 9 digits so 0712…, 255712… and +255 712… all match.
const same = (a: string, b: string) => digits(a).length >= 9 && digits(a).slice(-9) === digits(b).slice(-9);

export function keyOk(given: string | null): boolean {
  const want = process.env.FLEET_CHAT_KEY || '';
  if (!want || !given) return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(want).digest();
  return crypto.timingSafeEqual(a, b);
}

/** Role from the in-app list (chat_users). A blocked number is refused even if FLEET_CHAT_PHONES lists it. */
async function roleFromDb(sb: SupabaseClient, phone: string): Promise<Role | null | 'blocked'> {
  const { data, error } = await sb.from('chat_users').select('id,phone,role,status');
  if (error) { console.error('chat_users', error.message); return null; }
  const hit = (data || []).find((r) => same(phone, String(r.phone)));
  if (!hit) return null;
  if (hit.status !== 'Active') return 'blocked';
  // Shown as "Last message" in the app; a failed write must not stop the answer.
  await sb.from('chat_users').update({ last_used: new Date().toISOString() }).eq('id', hit.id).then(() => undefined, () => undefined);
  return roleOfName(hit.role);
}

function roleFromEnv(phone: string): Role | null {
  for (const entry of (process.env.FLEET_CHAT_PHONES || '').split(',')) {
    const [num, role] = entry.trim().split(':');
    if (num && same(phone, num)) return roleOfName(role);
  }
  return null;
}

export async function roleOf(phone: string, sb: SupabaseClient | null): Promise<Role | null> {
  if (digits(phone).length < 9) return null;
  const fromDb = sb ? await roleFromDb(sb, phone) : null;
  if (fromDb === 'blocked') return null;
  return fromDb || roleFromEnv(phone);
}

/** HMAC-signed, expiring token for report file links (WhatsApp fetches the file from this link). */
export function signToken(payload: object, ttlMin = 15): string {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + ttlMin * 60e3 })).toString('base64url');
  const mac = crypto.createHmac('sha256', process.env.FLEET_CHAT_KEY || '').update(body).digest('base64url');
  return body + '.' + mac;
}

export function readToken<T>(token: string): T | null {
  const [body, mac] = String(token || '').split('.');
  if (!body || !mac || !process.env.FLEET_CHAT_KEY) return null;
  const want = crypto.createHmac('sha256', process.env.FLEET_CHAT_KEY).update(body).digest('base64url');
  if (want.length !== mac.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(mac))) return null;
  const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  return data.exp > Date.now() ? (data as T) : null;
}
