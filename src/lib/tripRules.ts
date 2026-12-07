/* Trip rules without any React, so server code (the WhatsApp assistant) can use them too.
   lib/trips.tsx re-exports these for the app. */
import type { Trip } from '../data/types';

/** Trip statuses that count as an active trip. */
export const ACTIVE = ['Loading', 'In transit', 'At border'];
export const isActive = (t: Trip) => ACTIVE.includes(t.status);
