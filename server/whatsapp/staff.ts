/* The app's signed-in staff calling the server: the browser sends its Supabase session token
   (Authorization: Bearer <access token>), checked here with Supabase Auth. */
import type { SupabaseClient } from '@supabase/supabase-js';

export async function staffUser(req: Request, sb: SupabaseClient): Promise<{ id: string; email: string } | null> {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) return null;
  return { id: data.user.id, email: data.user.email || '' };
}
