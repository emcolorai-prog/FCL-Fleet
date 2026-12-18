/* Pulls FCL's workbooks from SharePoint and syncs them (server/excel/sync.ts), when one has changed.
   The workbooks are the items FCL's IT opened to the app (DEFAULT_ITEMS below). Each run lists them, and
   only when a workbook's eTag differs from the last sync are the workbooks downloaded and synced
   (all of them, as one sync, the way npm run sync:excel does it). The last run is kept in
   workspace_settings key sharepoint_state: { checkedAt, syncedAt, files: { <item id>: eTag }, error }.
   Called by /api/excel-sync?action=pull (Supabase's schedule) and npm run sync:sharepoint. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { readXlsx } from '../../src/lib/excel/readXlsx';
import { readFclBook, type ParsedBook } from '../../src/lib/excel/fclExcel';
import type { SyncReport } from '../../src/lib/excel/excelSync';
import { download, filesIn, itemOf, msConfig, msToken, type DriveFile } from '../sharepoint/graph';
import { syncExcel } from './sync';

/** What FCL's IT opened to the app (Files.SelectedOperations.Selected): one folder and three files,
    each opened by drive and item id (no site calls or searches with this access). A folder is read
    two levels down. workspace_settings key sharepoint_items (the same shape) replaces this list. */
export const DEFAULT_ITEMS: SpItem[] = [
  { label: 'TRACKING folder (KwikOperations)', drive: 'b!Mz0NmiVde0qN3VYaxoQxPUAGe6LgnVBKnyx-9xvR2t-5sKK8sfoQQpn68GzIXV-J', item: '01SURLX3NPD5EKP5KMZ5BJGB6475N4JT6L' },
  { label: 'Fleet_Operations 2026.xlsx (Finance)', drive: 'b!HMf9-EafyU-2cmtpDk7aYrBUUu4FedREoOLcaYfWSZhWg9hbytoiRp2FaYYNCync', item: '01XV3VFUSQEQOIAQLSKFF35GQ7WG3HXCFO' },
  { label: '02 FCL Truck Trip Costs.xlsx (Finance)', drive: 'b!HMf9-EafyU-2cmtpDk7aYrBUUu4FedREoOLcaYfWSZhWg9hbytoiRp2FaYYNCync', item: '01XV3VFUXM2C7TAGYPIBHJDBKGYRNX6OMJ' },
  { label: 'KHL Truck Trip Cost.xlsx', drive: 'b!tUNSbGims0K4vkt05mPLtY-EK1mX8b1Nnod6SmhLcC1WIF0kBt0pTrFY9t5GXYBb', item: '01UUWEPZFM23IYCACLGZB2I3FOF4ALHIH4' },
];
export type SpItem = { label: string; drive: string; item: string };

/** The workbook names FCL uses. In a folder only the newest file of each is taken, so older copies kept
    in it are left alone; a file IT opened on its own is always taken. */
const WANT = [/trip tracker/i, /breakdown tracker/i, /fines and penalties/i, /insurance claims/i, /fleet_operations/i, /truck trip cost/i];
const isXlsx = (name: string) => /\.xls[xm]$/i.test(name) && !name.startsWith('~$');

type State = { checkedAt?: string; syncedAt?: string; files?: Record<string, string>; error?: string | null; seen?: { name: string; folder: string; modified: string }[] };
export type PullResult = { status: 'unchanged' | 'synced' | 'dry'; files: { name: string; folder: string; modified: string; by?: string; changed: boolean }[]; notes: string[]; report?: SyncReport };

async function items(sb: SupabaseClient): Promise<SpItem[]> {
  const { data } = await sb.from('workspace_settings').select('value').eq('key', 'sharepoint_items').maybeSingle();
  const v = data?.value;
  return Array.isArray(v) && v.length ? (v as SpItem[]) : DEFAULT_ITEMS;
}

async function saveState(sb: SupabaseClient, patch: State) {
  const { data } = await sb.from('workspace_settings').select('value').eq('key', 'sharepoint_state').maybeSingle();
  const value = { ...((data?.value || {}) as State), ...patch };
  await sb.from('workspace_settings').upsert({ key: 'sharepoint_state', value });
}

/** Lists FCL's workbooks on SharePoint (and what was left out), without downloading them. */
export async function listSharePoint(sb: SupabaseClient): Promise<{ token: string; files: DriveFile[]; notes: string[] }> {
  const cfg = await msConfig(sb);
  if (!cfg) throw new Error('Microsoft access is not set up (MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET)');
  const token = await msToken(cfg);
  const notes: string[] = [];
  const files: DriveFile[] = [];
  for (const it of await items(sb)) {
    try {
      const f = await itemOf(token, it.drive, it.item);
      if (f.file) {
        if (isXlsx(f.name)) files.push(f.file);
        else notes.push(it.label + ': not an Excel workbook');
        continue;
      }
      const all = (await filesIn(token, it.drive, it.item, f.name, 2)).filter((x) => isXlsx(x.name));
      const pick = WANT.map((re) => all.filter((x) => re.test(x.name)).sort((a, b) => b.modified.localeCompare(a.modified))[0]).filter(Boolean) as DriveFile[];
      files.push(...pick);
      const other = all.length - pick.length;
      if (other) notes.push(f.name + ': ' + other + ' other workbook' + (other > 1 ? 's' : '') + ' left alone (older copies or not FCL trackers)');
      if (!pick.length) notes.push(f.name + ': no FCL tracker found in it');
    } catch (e) { notes.push(it.label + ': ' + (e as Error).message); }
  }
  return { token, files, notes };
}

export async function pullSharePoint(sb: SupabaseClient, opts: { dry?: boolean; force?: boolean } = {}): Promise<PullResult> {
  const checkedAt = new Date().toISOString();
  try {
    const { token, files, notes } = await listSharePoint(sb);
    if (!files.length) throw new Error('No FCL workbook found on SharePoint. ' + notes.join(' · '));
    const { data } = await sb.from('workspace_settings').select('value').eq('key', 'sharepoint_state').maybeSingle();
    const last = ((data?.value || {}) as State).files || {};
    const rows = files.map((f) => ({ name: f.name, folder: f.folder, modified: f.modified, by: f.by, changed: last[f.id] !== f.eTag }));
    const seen = files.map((f) => ({ name: f.name, folder: f.folder, modified: f.modified }));
    if (!opts.force && !rows.some((r) => r.changed)) {
      if (!opts.dry) await saveState(sb, { checkedAt, error: null, seen });
      return { status: 'unchanged', files: rows, notes };
    }
    const books: ParsedBook[] = [];
    await Promise.all(files.map(async (f) => {
      try { books.push(readFclBook(f.name, await readXlsx(await download(token, f)))); }
      catch (e) { notes.push(f.name + ': ' + (e as Error).message); }
    }));
    const report = await syncExcel(sb, books, { by: 'SharePoint sync', dry: opts.dry });
    if (!opts.dry) await saveState(sb, { checkedAt, syncedAt: checkedAt, error: null, seen, files: Object.fromEntries(files.map((f) => [f.id, f.eTag])) });
    return { status: opts.dry ? 'dry' : 'synced', files: rows, notes, report };
  } catch (e) {
    if (!opts.dry) await saveState(sb, { checkedAt, error: (e as Error).message.slice(0, 400) }).catch(() => {});
    throw e;
  }
}
