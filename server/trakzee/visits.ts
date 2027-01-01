/* site_visits rows (supabase/migrations/0007_site_visits.sql) for the visits lib/siteVisits works out. */
import type { Visit } from '../../src/lib/siteVisits';

export const visitRow = (v: Visit) => ({ plate: v.plate, place: v.place, arrived_at: v.arrived, seen_at: v.seen, left_at: v.left, still_min: v.still, early: !!v.early, updated_at: new Date().toISOString() });
