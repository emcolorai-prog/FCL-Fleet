/* Status → badge colour (ported from UI.tone). */
export type Tone = 'green' | 'blue' | 'amber' | 'red' | 'purple' | 'gray';

const TONES: Record<Tone, string[]> = {
  green: ['Active', 'Available', 'Valid', 'Paid', 'Approved', 'Cleared', 'Delivered', 'Online', 'Live', 'Connected', 'OK', 'Settled', 'Completed', 'On time', 'In stock', 'Filled', 'Released', 'Won', 'Enabled', 'Received', 'Done', 'Invoiced', 'Accepted', 'Early'],
  blue: ['Snapshot', 'On trip', 'In transit', 'Sent', 'Confirmed', 'In repair', 'Assigned', 'Scheduled', 'Invited', 'Ready', 'Running', 'Ordered', 'Truck assigned', 'Open'],
  amber: ['Requested', 'Ready · not sending', 'Loading', 'Pending', 'Pending approval', 'Awaiting approval', 'Review', 'Expiring', 'Due', 'Waiting parts', 'Diagnosed', 'Retrying', 'Low stock', 'Watch', 'Draft', 'Quotation', 'Resting', 'Assessor visit', 'With insurer', 'At risk', 'Partially paid', 'Rotate', 'Check alignment', 'Medium', 'Reorder'],
  red: ['Breakdown', 'Stopped', 'Expired', 'Overdue', 'Flagged', 'On hold', 'Rejected', 'Investigating', 'Late', 'Offline', 'Blocked', 'Replace', 'Critical', 'High', 'Failed', 'Out of stock', 'Suspended', 'Lost'],
  purple: ['At border', 'QC & release', 'Customs', 'Planned'],
  gray: ['Idle', 'On leave', 'Not connected', 'Inactive', 'Disabled', 'Low', 'Reported', 'Cancelled', 'Archived', 'Paused'],
};

export const toneOf = (s: string | null | undefined): Tone => {
  const v = String(s ?? '');
  for (const t in TONES) if (TONES[t as Tone].includes(v)) return t as Tone;
  if (/^Query/.test(v) || /late/i.test(v)) return 'red';
  return 'gray';
};
export const scoreTone = (n: number) => (n >= 85 ? 'tone-green' : n >= 70 ? 'tone-amber' : 'tone-red');
