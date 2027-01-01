/* The kept originals on the WhatsApp groups page (server/whatsapp/originals.ts): how many messages and files
   are kept, what is still waiting or failed, and "Process again". Needs the database. */
import { useCallback, useEffect, useState } from 'react';
import { Badge, Btn, Card, Icon, SrcNote } from '../components/ui';
import { openForm } from '../components/overlays/Overlays';
import { toast } from '../components/overlays/toast';
import { date, num } from '../lib/format';
import { loadOriginal, loadOriginals, originalUrl, processAgain, type Original, type OriginalsState } from '../lib/waGroups';

const plural = (n: number, one: string, many = one + 's') => num(n) + ' ' + (n === 1 ? one : many);

export function OriginalsCard({ onDone }: { onDone: () => void }) {
  const [s, setS] = useState<OriginalsState | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => void loadOriginals().then(setS), []);
  useEffect(load, [load]);
  if (!s) return null;

  const again = () => openForm({
    title: 'Process messages again', icon: 'refresh', size: 'sm',
    intro: <SrcNote>Only messages nothing came of are processed. Records, expenses and documents already made stay as they are, and so do messages a person recorded or dismissed. Nothing is posted in the groups.</SrcNote>,
    fields: [{ name: 'days', label: 'Posted in the last', type: 'select', value: '7', options: [{ value: '1', label: '24 hours' }, { value: '7', label: '7 days' }, { value: '30', label: '30 days' }] }],
    submit: 'Process again',
    onSubmit: (d) => {
      setBusy(true);
      void (async () => {
        const t = { looked: 0, processed: 0, made: 0, failed: 0 };
        try {
          let after: string | undefined;
          for (let i = 0; i < 200; i++) {
            const r = await processAgain({ days: Number(d.days), after });
            t.looked += r.looked; t.processed += r.processed; t.made += r.made; t.failed += r.failed;
            if (!r.next || r.next === after) break;
            after = r.next;
            if (i % 3 === 2) toast('Processing again…', num(t.looked) + ' messages looked at', 'info');
          }
          toast(plural(t.processed, 'message') + ' processed again', num(t.made) + ' gave something new · ' + num(t.looked - t.processed) + ' left as they were' + (t.failed ? ' · ' + num(t.failed) + ' failed, tried again automatically' : ''), t.failed ? 'info' : 'success');
        } catch (e) { toast('Could not finish', (e as Error).message + '. ' + plural(t.processed, 'message') + ' done so far.', 'error'); } finally { setBusy(false); load(); onDone(); }
      })();
    },
  });

  return (
    <div style={{ marginTop: 16 }}>
      <Card title={<span className="row" style={{ gap: 8 }}><Icon name="shield" size={18} />Original messages</span>}
        sub="Every message and file from the marked groups is kept as it arrived, so it can be processed again. What fails is tried again every 10 minutes, and each group is compared with WhatsApp every hour."
        actions={<Btn icon="refresh" disabled={busy} onClick={again}>{busy ? 'Processing…' : 'Process again'}</Btn>}>
        <div className="row wrap" style={{ gap: 8 }}>
          <Badge tone="green">{plural(s.kept, 'message')} kept</Badge>
          <Badge tone="green">{plural(s.files, 'file')} kept</Badge>
          {s.waiting ? <Badge tone="blue">{num(s.waiting)} waiting</Badge> : null}
          {s.failed ? <Badge tone="red">{num(s.failed)} failed</Badge> : null}
          {s.lost ? <Badge tone="amber">{plural(s.lost, 'file')} could not be kept</Badge> : null}
          {s.unread ? <Badge tone="gray">{plural(s.unread, 'photo or other file', 'photos and other files')} kept, not read yet</Badge> : null}
        </div>
        <div className="small faint" style={{ marginTop: 10 }}>
          {s.checkedAt ? 'Last compared with WhatsApp ' + date(s.checkedAt, true) : 'Not compared with WhatsApp yet'}
          {s.foundAt ? ' · ' + plural(s.found, 'missed message') + ' found ' + date(s.foundAt, true) : ''}
        </div>
        {s.error ? <div className="wg-warn" style={{ marginTop: 10 }}><Icon name="alert" size={16} /><span>The last comparison did not finish: {s.error}</span></div> : null}
      </Card>
    </div>
  );
}

/** In a message's drawer: its file, whether it failed, and "Process again" for this one. */
export function OriginalPart({ id, onDone }: { id: string; onDone: () => void }) {
  const [o, setO] = useState<Original | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { let on = true; void loadOriginal(id).then((x) => { if (on) setO(x); }); return () => { on = false; }; }, [id]);
  if (!o) return null;
  const open = async () => {
    // opened first: a browser blocks a window opened after waiting
    const w = window.open('', '_blank');
    if (w) w.opener = null;
    try { const u = await originalUrl(o.file_key!); if (w) w.location.href = u; else window.location.href = u; } catch (e) { w?.close(); toast('Could not open the file', (e as Error).message, 'error'); }
  };
  const again = async () => {
    setBusy(true);
    try {
      const r = await processAgain({ ids: [id] });
      toast(r.failed ? 'It failed again' : r.processed ? 'Processed again' : 'Left as it is', r.failed ? 'It is tried again automatically' : r.processed ? (r.made ? 'It gave something new' : 'Nothing new came of it') : 'This message already gave something, or a person settled it', r.failed ? 'error' : 'success');
      onDone();
    } catch (e) { toast('Not processed', (e as Error).message, 'error'); setBusy(false); }
  };
  const file = { none: '', saved: '', waiting: 'The file is still being fetched' + (o.file_error ? ' (' + o.file_error + ')' : '') + '.', too_big: 'The file is over 25 MB and was not kept.', failed: 'The file could not be fetched: ' + o.file_error + '.' }[o.file_status];
  return (
    <div className="drawer-section">
      <h4>Original</h4>
      {o.status === 'failed' ? <div className="small tx-red" style={{ marginBottom: 8 }}>Processing failed: {o.error}</div> : null}
      {file ? <div className="small" style={{ marginBottom: 8 }}>{file}</div> : null}
      <div className="row wrap" style={{ gap: 8 }}>
        {o.file_status === 'saved' && o.file_key ? <Btn icon="file" onClick={() => void open()}>Open the file</Btn> : null}
        <Btn icon="refresh" disabled={busy || o.status === 'working'} onClick={() => void again()}>{busy ? 'Processing…' : 'Process again'}</Btn>
      </div>
    </div>
  );
}
