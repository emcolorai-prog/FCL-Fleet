/* Integrations → Excel trackers: staff choose (or drop) FCL's Excel workbooks; the browser reads them
   (lib/excel), the server says what will change (a dry run), and Sync writes it (api/excel-sync).
   Then the workspace is read again so every page shows the new data. Supabase mode only. */
import { useEffect, useRef, useState } from 'react';
import { Badge, Card, Icon } from '../components/ui';
import { toast } from '../components/overlays/toast';
import { refreshWorkspace } from '../app/session';
import { readXlsx } from '../lib/excel/readXlsx';
import { BOOK_LABEL, readFclBook, type ParsedBook } from '../lib/excel/fclExcel';
import type { SyncReport } from '../lib/excel/excelSync';
import { date, num } from '../lib/format';
import { supabase } from '../lib/supabase';
import { useStore } from '../store/store';

/** Other cards ask the Excel card to open its file picker. */
export const pickExcel = () => window.dispatchEvent(new Event('fcl:excel-pick'));

interface Read { file: string; book?: ParsedBook; error?: string }
const MAX_BODY = 3.5 * 1024 * 1024; // Vercel takes 4.5 MB a request: larger syncs go in parts

async function post(books: ParsedBook[], dry: boolean): Promise<SyncReport[]> {
  const token = supabase ? (await supabase.auth.getSession()).data.session?.access_token || '' : '';
  // one request per part, each under the limit (a workbook is never split)
  const parts: ParsedBook[][] = [];
  let cur: ParsedBook[] = [], size = 0;
  for (const b of books) {
    const s = JSON.stringify(b).length;
    if (cur.length && size + s > MAX_BODY) { parts.push(cur); cur = []; size = 0; }
    cur.push(b); size += s;
  }
  if (cur.length) parts.push(cur);
  const out: SyncReport[] = [];
  for (const p of parts) {
    const res = await fetch('./api/excel-sync', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ books: p, dry }) });
    let j: { report?: SyncReport; error?: string } = {};
    try { j = await res.json(); } catch { j = { error: res.status === 404 ? 'The server API is not available here (run the app on Vercel or with vercel dev)' : 'Server error ' + res.status }; }
    if (!res.ok || !j.report) throw new Error(j.error || 'Server error ' + res.status);
    out.push(j.report);
  }
  return out;
}

const changeText = (rs: SyncReport[]) => {
  const t: Record<string, { added: number; updated: number; removed: number }> = {};
  rs.forEach((r) => Object.entries(r.changes).forEach(([k, c]) => { const x = (t[k] ??= { added: 0, updated: 0, removed: 0 }); x.added += c.added; x.updated += c.updated; x.removed += c.removed; }));
  return Object.entries(t).filter(([, c]) => c.added + c.updated + c.removed).map(([k, c]) => ({ k, text: [c.added && c.added + ' added', c.updated && c.updated + ' updated', c.removed && c.removed + ' removed'].filter(Boolean).join(' · ') }));
};

export function ExcelCard() {
  const mode = useStore((s) => s.mode);
  const meta = useStore((s) => s.F?.meta);
  const input = useRef<HTMLInputElement>(null);
  const [reads, setReads] = useState<Read[]>([]);
  const [plan, setPlan] = useState<SyncReport[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [over, setOver] = useState(false);

  useEffect(() => {
    const on = () => input.current?.click();
    window.addEventListener('fcl:excel-pick', on);
    return () => window.removeEventListener('fcl:excel-pick', on);
  }, []);

  const books = reads.map((r) => r.book).filter((b): b is ParsedBook => !!b);
  const choose = async (files: File[]) => {
    const xs = files.filter((f) => /\.xlsx$/i.test(f.name) && !f.name.startsWith('~$'));
    if (!xs.length) { toast('Choose Excel (.xlsx) files', 'FCL\'s trackers and registers', 'info'); return; }
    setErr(null); setPlan(null); setBusy('Reading ' + xs.length + ' file' + (xs.length > 1 ? 's' : '') + '…');
    const out: Read[] = [];
    for (const f of xs) {
      try { out.push({ file: f.name, book: readFclBook(f.name, await readXlsx(await f.arrayBuffer())) }); }
      catch (e) { out.push({ file: f.name, error: (e as Error).message.replace(f.name + ': ', '') }); }
    }
    setReads(out);
    const ok = out.map((r) => r.book).filter((b): b is ParsedBook => !!b);
    if (!ok.length) { setBusy(null); return; }
    setBusy('Checking what will change…');
    try { setPlan(await post(ok, true)); } catch (e) { setErr((e as Error).message); }
    setBusy(null);
  };
  const sync = async () => {
    setErr(null); setBusy('Syncing ' + books.length + ' workbook' + (books.length > 1 ? 's' : '') + '…');
    try {
      const rs = await post(books, false);
      const n = changeText(rs).length;
      setBusy('Loading the new data…');
      await refreshWorkspace();
      toast('Excel files synced', n ? changeText(rs).map((c) => c.k + ': ' + c.text).slice(0, 3).join(' · ') : 'Everything was already up to date');
      setReads([]); setPlan(null);
    } catch (e) { setErr((e as Error).message); toast('Excel sync failed', (e as Error).message, 'error'); }
    setBusy(null);
  };

  const synced = Object.entries((meta?.excel || {}) as Record<string, { file: string; asOf: string; synced: string; savedBy?: string | null }>).sort((a, b) => (a[1].synced < b[1].synced ? 1 : -1));
  const kindLabel = (k: string) => (k.startsWith('costs:') ? BOOK_LABEL.costs + ' (' + k.slice(6) + ')' : BOOK_LABEL[k as keyof typeof BOOK_LABEL] || k);
  const supa = mode === 'supabase';
  const changes = plan ? changeText(plan) : [];

  return (
    <Card title="Excel trackers (SharePoint files)" sub="FCL's Trip Tracker, Breakdown, Fines and Insurance claims trackers, Finance's Fleet_Operations and the truck trip cost ledgers"
      actions={<button className="btn sm primary" disabled={!supa || !!busy} onClick={() => input.current?.click()}><Icon name="upload" size={14} />Choose Excel files</button>}>
      <input ref={input} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" multiple hidden onChange={(e) => { const fs = [...(e.target.files || [])]; e.target.value = ''; void choose(fs); }} />
      {!supa ? <div className="small muted">Syncing Excel files needs the database (Supabase mode). This copy of the app runs on the saved snapshot.</div> : (
        <div className={'xl-drop' + (over ? ' over' : '')} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); if (!busy) void choose([...e.dataTransfer.files]); }}
          style={{ border: '1px dashed var(--border)', borderRadius: 10, padding: 12, background: over ? 'var(--bg-2)' : undefined }}>
          {!reads.length && !busy ? <div className="small muted">Drop the latest copies here, or choose them. Each file is recognised by its sheets, so names do not matter. Records keep FCL's own refs (Trip Ref, BD-, FN-, IC-), so syncing again updates them; nothing made in the app or from WhatsApp is touched.</div> : null}
          {reads.map((r) => (
            <div key={r.file} className="row-between small" style={{ padding: '4px 0', gap: 10 }}>
              <span><Icon name={r.book ? 'check' : 'alert'} size={13} /> <b>{r.book ? BOOK_LABEL[r.book.kind] : 'Not used'}</b> <span className="muted">· {r.file}</span></span>
              <span className="muted" style={{ textAlign: 'right' }}>{r.book ? 'as of ' + date(r.book.asOf) + ' · ' + Object.entries(r.book.counts).filter(([, v]) => typeof v === 'number').slice(0, 3).map(([k, v]) => num(v as number) + ' ' + k).join(', ') + (r.book.skipped.length ? ' · ' + r.book.skipped.length + ' left out' : '') : <span className="tx-red">{r.error}</span>}</span>
            </div>
          ))}
          {busy ? <div className="row small" style={{ gap: 8, marginTop: 8 }}><span className="spinner" style={{ width: 16, height: 16, borderWidth: 2 }} />{busy}</div> : null}
          {err ? <div className="small tx-red strong" style={{ marginTop: 8 }}>{err}</div> : null}
          {plan && !busy ? (
            <div style={{ marginTop: 10 }}>
              <div className="small strong" style={{ marginBottom: 4 }}>What the sync will change</div>
              {changes.length ? changes.map((c) => <div key={c.k} className="small">{c.k}: {c.text}</div>) : <div className="small muted">Nothing: the app already has these figures.</div>}
              {plan.flatMap((p) => p.notes).map((n) => <div key={n} className="small" style={{ color: 'var(--text-2)', marginTop: 4 }}><Icon name="info" size={12} /> {n}</div>)}
              <div className="row" style={{ gap: 6, marginTop: 10 }}>
                <button className="btn sm primary" onClick={sync}><Icon name="refresh" size={14} />Sync {books.length} workbook{books.length > 1 ? 's' : ''}</button>
                <button className="btn sm" onClick={() => { setReads([]); setPlan(null); setErr(null); }}>Cancel</button>
              </div>
            </div>
          ) : null}
        </div>
      )}
      {synced.length ? (
        <div style={{ marginTop: 12 }}>
          <div className="small strong" style={{ marginBottom: 4 }}>In the app now</div>
          {synced.map(([k, v]) => (
            <div key={k} className="row-between small" style={{ padding: '3px 0', gap: 10 }}>
              <span>{kindLabel(k)} <span className="muted">· {v.file}</span></span>
              <span className="muted">as of {date(v.asOf)}{v.savedBy ? ' (' + v.savedBy + ')' : ''} · synced {date(v.synced, true)} {Date.now() - Date.parse(v.asOf) > 3 * 864e5 ? <Badge tone="amber">older than 3 days</Badge> : <Badge tone="green">current</Badge>}</span>
            </div>
          ))}
        </div>
      ) : null}
    </Card>
  );
}
