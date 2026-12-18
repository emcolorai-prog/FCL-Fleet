/* Microsoft Graph, app-only (client credentials), for reading FCL's workbooks on SharePoint.
   The app registration (Entra ID) is FCL's: tenant id, application (client) id and a client secret.
   They come from the server's environment (MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET) or, when
   those are not set, from gps_private (keys ms_tenant_id, ms_client_id, ms_client_secret): that table
   has no policies, so only the server (service role) reads it.
   FCL's IT granted Files.SelectedOperations.Selected: a few folders and files, read-only, each opened
   by drive and item id. Site calls and searches are refused with that access, so none are made. */
import type { SupabaseClient } from '@supabase/supabase-js';

const GRAPH = 'https://graph.microsoft.com/v1.0';

export type MsConfig = { tenant: string; client: string; secret: string };

export async function msConfig(sb: SupabaseClient | null): Promise<MsConfig | null> {
  let tenant = process.env.MS_TENANT_ID || '', client = process.env.MS_CLIENT_ID || '', secret = process.env.MS_CLIENT_SECRET_VALUE || process.env.MS_CLIENT_SECRET || '';
  if ((!tenant || !client || !secret) && sb) {
    const { data } = await sb.from('gps_private').select('key, value').in('key', ['ms_tenant_id', 'ms_client_id', 'ms_client_secret']);
    const v = Object.fromEntries((data || []).map((r) => [r.key as string, String(r.value || '')]));
    tenant ||= v.ms_tenant_id || ''; client ||= v.ms_client_id || ''; secret ||= v.ms_client_secret || '';
  }
  return tenant && client && secret ? { tenant, client, secret } : null;
}

let cached: { key: string; token: string; until: number } | null = null;

export async function msToken(c: MsConfig): Promise<string> {
  const key = c.tenant + '|' + c.client;
  if (cached && cached.key === key && cached.until > Date.now() + 60e3) return cached.token;
  const r = await fetch('https://login.microsoftonline.com/' + encodeURIComponent(c.tenant) + '/oauth2/v2.0/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: c.client, client_secret: c.secret, scope: 'https://graph.microsoft.com/.default' }),
  });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!r.ok || !j.access_token) throw new Error('Microsoft sign-in failed: ' + (j.error_description || j.error || r.status).toString().split('\r\n')[0]);
  cached = { key, token: j.access_token, until: Date.now() + (j.expires_in || 3600) * 1e3 };
  return j.access_token;
}

export class GraphError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export async function graph<T = any>(token: string, path: string): Promise<T> {
  const r = await fetch(path.startsWith('http') ? path : GRAPH + path, { headers: { authorization: 'Bearer ' + token } });
  if (!r.ok) {
    const j = (await r.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
    throw new GraphError(r.status, (j.error?.code ? j.error.code + ': ' : '') + (j.error?.message || 'HTTP ' + r.status));
  }
  return (await r.json()) as T;
}

export type DriveFile = { id: string; driveId: string; name: string; eTag: string; modified: string; size: number; webUrl: string; by?: string; folder: string };
type Item = { id: string; name: string; eTag?: string; cTag?: string; lastModifiedDateTime: string; size: number; webUrl: string; file?: unknown; folder?: { childCount: number }; parentReference?: { driveId: string; path?: string }; lastModifiedBy?: { user?: { displayName?: string } } };

const SELECT = '$select=id,name,eTag,lastModifiedDateTime,size,webUrl,file,folder,lastModifiedBy,parentReference';
const toFile = (it: Item, driveId: string, folder: string): DriveFile => ({ id: it.id, driveId, name: it.name, eTag: it.eTag || it.lastModifiedDateTime, modified: it.lastModifiedDateTime, size: it.size, webUrl: it.webUrl, by: it.lastModifiedBy?.user?.displayName, folder });

/** One item by drive and item id: its name, and the file when it is one (folder access opens nothing else). */
export async function itemOf(token: string, driveId: string, itemId: string): Promise<{ name: string; file: DriveFile | null }> {
  const it = await graph<Item>(token, '/drives/' + driveId + '/items/' + itemId + '?' + SELECT);
  const folder = decodeURIComponent((it.parentReference?.path || '').replace(/^.*root:\/?/, '')) || '(library)';
  return { name: it.name, file: it.file ? toFile(it, driveId, folder) : null };
}

/** The files in a folder, and in its subfolders down to `depth` levels. */
export async function filesIn(token: string, driveId: string, itemId: string, folder: string, depth = 2): Promise<DriveFile[]> {
  const out: DriveFile[] = [];
  let next: string | undefined = '/drives/' + driveId + '/items/' + itemId + '/children?$top=200&' + SELECT;
  while (next) {
    const page: { value: Item[]; '@odata.nextLink'?: string } = await graph(token, next);
    for (const it of page.value) {
      if (it.file) out.push(toFile(it, driveId, folder));
      else if (it.folder && depth > 0) out.push(...(await filesIn(token, driveId, it.id, folder + '/' + it.name, depth - 1)));
    }
    next = page['@odata.nextLink'];
  }
  return out;
}

/** A file's bytes (Graph answers with a redirect to a short-lived download link). */
export async function download(token: string, f: DriveFile): Promise<Uint8Array> {
  const r = await fetch(GRAPH + '/drives/' + f.driveId + '/items/' + f.id + '/content', { headers: { authorization: 'Bearer ' + token } });
  if (!r.ok) throw new GraphError(r.status, f.name + ': download failed (HTTP ' + r.status + ')');
  return new Uint8Array(await r.arrayBuffer());
}
