/* Who may use the WhatsApp assistant.
   FLEET_CHAT_KEY    shared secret that n8n sends in the x-fleet-chat-key header (required).
   FLEET_CHAT_PHONES comma-separated allowlist of WhatsApp numbers, each optionally with a role:
                     "255712345678:manager, 255754000111:ops, 255765000222"
                     Roles: manager (everything, incl. finance), ops (default: operations + creating
                     records), viewer (read-only). Numbers not on the list get "unauthorized". */
import crypto from 'node:crypto';

export type Role = 'manager' | 'ops' | 'viewer';

export const digits = (p: string) => String(p || '').replace(/\D/g, '');

export function keyOk(given: string | null): boolean {
  const want = process.env.FLEET_CHAT_KEY || '';
  if (!want || !given) return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(want).digest();
  return crypto.timingSafeEqual(a, b);
}

export function roleOf(phone: string): Role | null {
  const me = digits(phone);
  if (!me) return null;
  for (const entry of (process.env.FLEET_CHAT_PHONES || '').split(',')) {
    const [num, role] = entry.trim().split(':');
    // Compare on the last 9 digits so 0712…, 255712… and +255 712… all match.
    if (num && digits(num).slice(-9) === me.slice(-9)) return (['manager', 'ops', 'viewer'].includes(role) ? role : 'ops') as Role;
  }
  return null;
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
