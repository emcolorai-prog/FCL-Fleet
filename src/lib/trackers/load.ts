/* Reads what the trackers need beyond the workspace: the saved site visits and the group messages they quote. */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Visit } from '../siteVisits';
import type { WaMsg } from './messages';

interface VisitRow { plate: string; place: string; arrived_at: string; seen_at: string; left_at: string | null; still_min: number; early: boolean }
const iso = (t: string) => new Date(t).toISOString();

/** A round trip takes 44 days or more: this covers the trip each truck is on. */
const DAYS = 120;

/** The visits of the last months; null when the table is not there yet (migration 0007). */
export async function loadVisits(sb: SupabaseClient): Promise<Visit[] | null> {
  const since = new Date(Date.now() - DAYS * 864e5).toISOString(), out: Visit[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('site_visits').select('plate,place,arrived_at,seen_at,left_at,still_min,early').gte('arrived_at', since).order('arrived_at').order('plate').order('place').range(from, from + 999);
    if (error) {
      if (error.code === 'PGRST205' || error.code === '42P01') return null;
      throw new Error('site_visits: ' + error.message);
    }
    out.push(...(data as VisitRow[]).map((r) => ({ plate: r.plate, place: r.place, arrived: iso(r.arrived_at), seen: iso(r.seen_at), left: r.left_at ? iso(r.left_at) : null, still: r.still_min, stopAt: null, early: r.early })));
    if (data.length < 1000) return out;
  }
}

/** Only the messages lib/trackers/messages.ts can read: loading orders and collected PODs. */
export async function loadTrackerMessages(sb: SupabaseClient): Promise<WaMsg[]> {
  const since = new Date(Date.now() - DAYS * 864e5).toISOString();
  const { data, error } = await sb.from('wa_messages').select('id,group_name,sender_name,text,sent_at').gte('sent_at', since).or('text.ilike.*load return*,text.ilike.*collected*').order('sent_at', { ascending: false }).limit(1000);
  if (error) throw new Error('wa_messages: ' + error.message);
  return (data || []).map((m) => ({ id: m.id, t: Date.parse(m.sent_at), group: m.group_name || '', who: m.sender_name || '', text: m.text || '' }));
}
