/* The seven trackers for the page: the workspace, plus site visits and group messages read when it opens and
   again every few minutes, so arrivals show while it stays open. */
import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../../store/store';
import { useReceipts } from '../receipts';
import type { Visit } from '../siteVisits';
import { supabase } from '../supabase';
import { buildTrackers, type Tracker } from './index';
import { loadTrackerMessages, loadVisits } from './load';
import type { WaMsg } from './messages';

const EVERY = 5 * 60e3;
export interface TrackersState {
  trackers: Tracker[]; visits: Visit[];
  /** ready · setup: site_visits is not in the database yet · error: reading failed, the rest still shows. */
  state: 'loading' | 'ready' | 'setup' | 'error'; error: string;
}

export function useTrackers(): TrackersState {
  const db = useStore((s) => s.db), F = useStore((s) => s.F), receipts = useReceipts();
  const [live, setLive] = useState<{ visits: Visit[]; msgs: WaMsg[]; state: TrackersState['state']; error: string; at: number }>({ visits: [], msgs: [], state: supabase ? 'loading' : 'ready', error: '', at: Date.now() });
  useEffect(() => {
    const sb = supabase;
    if (!sb) return;
    let gone = false;
    const read = () => void Promise.all([loadVisits(sb), loadTrackerMessages(sb)])
      .then(([v, msgs]) => { if (!gone) setLive({ visits: v || [], msgs, state: v ? 'ready' : 'setup', error: '', at: Date.now() }); })
      .catch((e) => { if (!gone) setLive((was) => ({ ...was, state: 'error', error: e instanceof Error ? e.message : String(e), at: Date.now() })); });
    read();
    const t = setInterval(read, EVERY);
    return () => { gone = true; clearInterval(t); };
  }, []);
  const trackers = useMemo(() => (F ? buildTrackers({ db, F, visits: live.visits, msgs: live.msgs, receipts, now: live.at }) : []), [db, F, live, receipts]);
  return { trackers, visits: live.visits, state: live.state, error: live.error };
}
