/* WhatsApp groups page data (Supabase mode): the groups (wa_groups) and what the group agent did
   with each message (wa_messages) are read straight from the tables; the Whapi group list, reading
   a group's recent messages and by-hand decisions go through the server (/api/whatsapp-groups),
   which holds the Whapi token. */
import type { Kind, RecRef, Status } from './groupAgentRules';
import { supabase } from './supabase';

export interface WaGroup {
  jid: string; name: string; marked: boolean; marked_by: string | null; marked_at: string | null;
  participants: number | null; last_message_at: string | null; last_synced_at: string | null;
}
export interface WaMessage {
  id: string; group_jid: string; group_name: string; sender: string; sender_name: string; text: string; sent_at: string;
  kind: Kind; status: Status; plates: string[]; records: RecRef[]; note: string; processed_at: string | null;
}
export interface PullResult { received: number; marked: number; processed: number; recorded: number; review: number; hours: number }

const sb = () => {
  if (!supabase) throw new Error('Supabase is not connected');
  return supabase;
};

async function api<T>(method: 'GET' | 'POST', body?: object): Promise<T> {
  const { data } = await sb().auth.getSession();
  const r = await fetch('./api/whatsapp-groups', {
    method,
    headers: { authorization: 'Bearer ' + (data.session?.access_token || ''), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let j: { error?: string } & Record<string, unknown> = {};
  try { j = await r.json(); } catch { /* not JSON: the API is not deployed here (e.g. vite dev) */ }
  if (!r.ok || j.error) throw new Error(j.error || (r.status === 404 ? 'The server API is not available here (run on Vercel or with `vercel dev`)' : 'Server error ' + r.status));
  return j as T;
}

/** Asks Whapi for the channel's groups; the server adds new ones to wa_groups. */
export const syncGroupsFromWhapi = () => api<{ groups: { id: string; lastAt: string | null }[] }>('GET');
export const pullGroup = (jid: string, hours: number) => api<PullResult>('POST', { action: 'pull', jid, hours });
export const decide = (id: string, as: Kind | 'dismiss', plate = '') => api<{ outcome: { status: Status; note: string; records: RecRef[] } }>('POST', { action: 'decide', id, as, plate });

export async function loadGroups(): Promise<WaGroup[]> {
  const { data, error } = await sb().from('wa_groups').select('*').order('name');
  if (error) throw new Error('wa_groups: ' + error.message);
  return (data || []) as WaGroup[];
}

export async function setMarked(jid: string, marked: boolean, by: string) {
  const { error } = await sb().from('wa_groups').update({ marked, marked_by: by, marked_at: new Date().toISOString() }).eq('jid', jid);
  if (error) throw new Error('wa_groups: ' + error.message);
}

/** The newest messages the agent read (all statuses), newest first. */
export async function loadMessages(limit = 500): Promise<WaMessage[]> {
  const { data, error } = await sb().from('wa_messages').select('*').order('sent_at', { ascending: false }).limit(limit);
  if (error) throw new Error('wa_messages: ' + error.message);
  return (data || []) as WaMessage[];
}
