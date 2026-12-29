/* Receipts & expenses: snap or drop a fuel slip, police fine, border receipt or workshop bill (or paste a
   WhatsApp payment message); the reader fills in truck, amount, currency and type. What looks right is
   approved automatically; what is flagged (lib/moneyCheck.ts) waits for Finance or ops. Lines are tied to the truck and the trip it was on that day. Stored in this browser for now. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Btn, Card, Chips, Empty, Icon, Kpis, PageHead, type IconName } from '../components/ui';
import { TableCard } from '../components/ui/DataTable';
import { confirm, openForm } from '../components/overlays/Overlays';
import { closeAll, closeOverlay, openDrawer } from '../components/overlays/overlayStore';
import { go } from '../app/nav';
import { toast } from '../components/overlays/toast';
import { openTrip } from '../actions/trips';
import { openVehicle } from '../actions/fleet';
import { date } from '../lib/format';
import { xlsx } from '../lib/xlsx';
import { reviewed } from '../lib/moneyCheck';
import {
  CURRENCIES, TYPES, TYPE_META, blankReceipt, deleteReceipts, findDuplicate, getFile, newLine, normPlate, putFile, readWithAi, receiptsShared,
  receiptsNow, saveReceipt, shrinkImage, totalsByCur, totalsText, tripFor, useReceipts, type RLine, type RType, type Receipt,
} from '../lib/receipts';
import { setUi, useStore } from '../store/store';
import { WaInbox, useTruckWa } from './ReceiptsWa';
import { shortGroup } from '../lib/waExpenses';
import { isIncome } from '../lib/spend';
import { SpendCard } from './Spend';

/* receipts being read right now (id → true), shared by every view */
const reading = new Set<string>();
const readingSubs = new Set<() => void>();
const setReading = (id: string, on: boolean) => { if (on) reading.add(id); else reading.delete(id); readingSubs.forEach((f) => f()); };
function useReading() { const [, f] = useState(0); useEffect(() => { const s = () => f((n) => n + 1); readingSubs.add(s); return () => { readingSubs.delete(s); }; }, []); return reading; }

const icon = (t: RType) => TYPE_META[t].icon as IconName;
const MAX_PDF = 4 * 1024 * 1024;

/** Turns dropped / chosen / pasted files or text into receipts, reads them, and opens the first for checking. */
export async function addReceipts(input: { files?: File[]; text?: string }, plates: string[], openFirst = true) {
  const jobs: { r: Receipt; blobs: Blob[] }[] = [];
  for (const f of input.files || []) {
    try {
      if (f.type === 'application/pdf') {
        if (f.size > MAX_PDF) { toast('PDF too large', f.name + ' is over 4 MB. Take a photo of the page instead.', 'error'); continue; }
        const key = 'f-' + Math.random().toString(36).slice(2);
        await putFile(key, f);
        jobs.push({ r: blankReceipt({ source: 'pdf', files: [{ key, type: f.type, name: f.name }] }), blobs: [f] });
      } else if (f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name)) {
        const img = await shrinkImage(f);
        const key = 'f-' + Math.random().toString(36).slice(2);
        await putFile(key, img);
        jobs.push({ r: blankReceipt({ source: 'photo', files: [{ key, type: img.type, name: f.name }] }), blobs: [img] });
      } else toast('Not a photo or PDF', f.name + ' was skipped.', 'error');
    } catch (e) { toast('Could not open ' + f.name, (e as Error).message, 'error'); }
  }
  if (input.text && input.text.trim()) jobs.push({ r: blankReceipt({ source: 'text', text: input.text.trim(), kind: 'payment_request' }), blobs: [] });
  if (!jobs.length) return;
  for (const j of jobs) { await saveReceipt(j.r); setReading(j.r.id, true); }
  if (openFirst && jobs.length === 1) openReview(jobs[0].r.id);
  else toast(jobs.length + ' receipts added', 'Reading them now. Any that do not look right stay under “Needs checking”.', 'info');
  await Promise.all(jobs.map(async (j) => {
    const res = await readWithAi(j.blobs, j.r.text, plates);
    const known = new Set(plates);
    let r: Receipt;
    if (res.status === 'ok' && res.receipt) {
      const x = res.receipt;
      r = { ...j.r, ...x, ai: 'read', aiMsg: '', lines: (x.lines || []).map((l) => { const p = normPlate(l.plate); return newLine({ ...l, plate: known.has(p) ? p : l.plate ? p : '' }); }) };
      // approved when nothing is flagged; the reader's own doubts are flags too
      r = reviewed(r, known, receiptsNow(), [x.confidence === 'high' ? '' : 'the reader was not sure of it', x.notes]);
      if (!r.lines.length) r.lines = [newLine()];
    } else r = { ...j.r, ai: res.status === 'no_ai' ? 'manual' : 'failed', aiMsg: res.message || '', lines: j.r.lines.length ? j.r.lines : [newLine()] };
    await saveReceipt(r);
    setReading(j.r.id, false);
  }));
}

/* ---------- the page ---------- */
export function Receipts() {
  const all = useReceipts();
  const db = useStore((s) => s.db);
  const ui = useStore((s) => s.ui);
  useReading();
  const plates = useMemo(() => db.vehicles.map((v) => v.plate), [db.vehicles]);
  const [drag, setDrag] = useState(false);
  const pick = useRef<HTMLInputElement>(null);
  const cam = useRef<HTMLInputElement>(null);

  /* paste a photo or a WhatsApp message anywhere on the page */
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const files = [...(e.clipboardData?.files || [])];
      const text = e.clipboardData?.getData('text') || '';
      if (files.length) { e.preventDefault(); void addReceipts({ files }, plates); }
      else if (text.trim().length > 15) { e.preventDefault(); void addReceipts({ text }, plates); }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [plates]);

  const pasteMessage = () => openForm({
    title: 'Paste a WhatsApp payment message', icon: 'whatsapp', submit: 'Read message', size: 'lg',
    intro: <div className="small muted">Copy the message from WhatsApp (for example a border or offloading payment request) and paste it here. Each truck and cost becomes its own line.</div>,
    fields: [{ name: 'text', label: 'Message', type: 'textarea', required: true, full: true, placeholder: 'NAKONDE BORDER:\nT204ERQ\nT207ERQ\nNakonde parking : 100 kwacha\ngatepass n docs : 20,000 …' }],
    onSubmit: (d) => { void addReceipts({ text: String(d.text || '') }, plates); },
  });

  const range: string = ui.rcRange || 'month';
  const type: string = ui.rcType || 'all';
  const now = new Date();
  const inRange = (r: Receipt) => {
    const d = r.date || r.created.slice(0, 10);
    if (range === 'month') return d.slice(0, 7) === now.toISOString().slice(0, 7);
    if (range === '90') return Date.parse(d) >= Date.now() - 90 * 864e5;
    return true;
  };
  const todo = all.filter((r) => !r.checked);
  const done = all.filter((r) => r.checked && inRange(r));
  // money in (FCL's own receipts to customers) is listed, never counted as spent
  const spent = done.filter((r) => !isIncome(r));
  const incomes = done.filter(isIncome);
  const lines = spent.flatMap((r) => r.lines.map((l) => ({ ...l, r })));
  const shown = done.filter((r) => type === 'all' || (!isIncome(r) && r.lines.some((l) => l.type === type)));
  const fuel = lines.filter((l) => l.type === 'Fuel');
  const fines = lines.filter((l) => l.type === 'Police fine');
  const byType = TYPES.map((t) => [t, lines.filter((l) => l.type === t)] as const).filter(([, ls]) => ls.length);
  const rangeLabel = range === 'month' ? 'this month' : range === '90' ? 'last 90 days' : 'all time';

  const exportX = () => {
    const rows = shown.filter((r) => !isIncome(r)).flatMap((r) => r.lines.filter((l) => type === 'all' || l.type === type).map((l) => ({ r, l })));
    const ins = type === 'all' ? incomes.flatMap((r) => r.lines.map((l) => ({ r, l }))) : [];
    xlsx('FCL receipts - ' + rangeLabel + '.xlsx', [{
      name: 'Expenses', title: 'FCL RECEIPTS & EXPENSES · ' + rangeLabel.toUpperCase(), sub: 'From receipts, fines and payment messages checked in FCL Fleet',
      cols: [{ label: 'S/No.', width: 6 }, { label: 'Date', width: 12 }, { label: 'Truck', width: 12 }, { label: 'Trip', width: 16 }, { label: 'Type', width: 18, align: 'left' }, { label: 'Description', width: 34, align: 'left' }, { label: 'Litres', width: 9 }, { label: 'Currency', width: 9 }, { label: 'Amount', width: 13 }, { label: 'Vendor / payee', width: 26, align: 'left' }, { label: 'Place', width: 18, align: 'left' }, { label: 'Doc no.', width: 16, align: 'left' }, { label: 'Receipt', width: 14, align: 'left' }],
      rows: rows.map(({ r, l }, i) => [i + 1, r.date || r.created.slice(0, 10), l.plate || '—', tripFor(db.trips, l.plate, r.date)?.id || '', l.type, l.description, l.litres || null, l.currency || '?', +l.amount || 0, l.payee || r.vendor, [r.place, r.country].filter(Boolean).join(', '), r.docNo, r.id]),
      note: 'Totals are per currency; amounts were read from the document and approved by the app’s checks or by a person · generated by FCL Fleet',
    }, ...(ins.length ? [{
      name: 'Money in', title: 'FCL MONEY IN · ' + rangeLabel.toUpperCase(), sub: 'FCL’s own legal receipts to customers, picked up from the WhatsApp groups (not expenses)',
      cols: [{ label: 'S/No.', width: 6 }, { label: 'Date', width: 12 }, { label: 'Truck', width: 12 }, { label: 'Description', width: 34, align: 'left' as const }, { label: 'Currency', width: 9 }, { label: 'Amount', width: 15 }, { label: 'Customer', width: 30, align: 'left' as const }, { label: 'Receipt no.', width: 14, align: 'left' as const }, { label: 'Record', width: 22, align: 'left' as const }],
      rows: ins.map(({ r, l }, i) => [i + 1, r.date || r.created.slice(0, 10), l.plate || '—', l.description, l.currency || '?', +l.amount || 0, l.payee, r.docNo, r.id]),
      note: 'Totals are per currency · generated by FCL Fleet',
    }] : [])]);
    toast('Excel downloaded', rows.length + ' expense lines' + (ins.length ? ' · ' + ins.length + ' money-in lines' : ''));
  };

  const onDrop = (e: React.DragEvent) => { e.preventDefault(); setDrag(false); const files = [...e.dataTransfer.files]; const text = e.dataTransfer.getData('text'); if (files.length) void addReceipts({ files }, plates); else if (text) void addReceipts({ text }, plates); };

  return (
    <>
      <PageHead section="Money" title="Receipts & expenses" sub="Snap a fuel slip, fine or border receipt. The app reads it, you check it, and it lands on the right truck and trip."
        actions={<>
          <Btn icon="whatsapp" onClick={pasteMessage}>Paste WhatsApp message</Btn>
          <Btn icon="download" onClick={exportX}>Excel</Btn>
        </>} />

      <div className={'rc-drop' + (drag ? ' on' : '')} onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={onDrop}>
        <div className="rc-drop-ic"><Icon name="camera" size={30} /></div>
        <div className="rc-drop-t">Add a receipt</div>
        <div className="rc-drop-s">Drop photos or PDFs here, or paste a screenshot or WhatsApp message (Ctrl + V). Several at once is fine.</div>
        <div className="row" style={{ gap: 10, justifyContent: 'center', flexWrap: 'wrap', marginTop: 14 }}>
          <button className="btn primary" onClick={() => cam.current?.click()}><Icon name="camera" size={16} />Take photo</button>
          <button className="btn" onClick={() => pick.current?.click()}><Icon name="upload" size={16} />Choose files</button>
          <button className="btn" onClick={pasteMessage}><Icon name="whatsapp" size={16} />Paste message</button>
        </div>
        <div className="rc-kinds">{(['Fuel', 'Police fine', 'Border & permits', 'Repairs & parts', 'Driver & allowances'] as RType[]).map((t) => <span key={t}><Icon name={icon(t)} size={13} />{t}</span>)}</div>
        <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { const f = [...(e.target.files || [])]; e.target.value = ''; void addReceipts({ files: f }, plates); }} />
        <input ref={pick} type="file" accept="image/*,application/pdf" multiple hidden onChange={(e) => { const f = [...(e.target.files || [])]; e.target.value = ''; void addReceipts({ files: f }, plates); }} />
      </div>

      {todo.length ? (
        <Card title={<>Needs checking <span className="muted" style={{ fontWeight: 500 }}>({todo.length})</span></>} sub="Flagged by the app, for Finance or ops · not counted until approved. Everything else is approved automatically.">
          <div className="rc-todo">
            {todo.map((r) => <TodoCard key={r.id} r={r} busy={reading.has(r.id)} />)}
          </div>
        </Card>
      ) : null}

      <SpendCard title="Spent today, this week and this month" sub="Every saved expense: receipts added here and money picked up from the WhatsApp groups. Each currency is counted on its own." />

      <WaInbox open={openReview} />

      <div className="row-between" style={{ margin: '18px 0 12px', flexWrap: 'wrap', gap: 10 }}>
        <Chips active={range} onPick={(x) => setUi({ rcRange: x })} items={[{ id: 'month', label: 'This month' }, { id: '90', label: 'Last 90 days' }, { id: 'all', label: 'Everything' }]} />
      </div>
      <Kpis items={[
        { label: 'Receipts approved', value: done.length, icon: 'checkCircle', tone: 'green', sub: (todo.length ? todo.length + ' waiting to be checked' : rangeLabel) + (incomes.length ? ' · ' + incomes.length + ' money in' : '') },
        { label: 'Spent ' + rangeLabel, value: totalsByCur(lines.map((x) => x))[0] ? (totalsByCur(lines)[0][0] === '?' ? '' : totalsByCur(lines)[0][0] + ' ') + Math.round(totalsByCur(lines)[0][1]).toLocaleString('en-US') : '—', icon: 'dollar', tone: 'blue', sub: totalsByCur(lines).length > 1 ? 'also ' + totalsText(lines).split(' · ').slice(1).join(' · ') : 'all receipts' },
        { label: 'Fuel', value: fuel.reduce((a, l) => a + (+l.litres || 0), 0).toLocaleString('en-US') + ' L', icon: 'fuel', tone: 'amber', sub: fuel.length ? totalsText(fuel) : 'no fuel receipts' },
        { label: 'Police fines', value: fines.length, icon: 'shield', tone: 'red', sub: fines.length ? totalsText(fines) : 'none recorded' },
      ]} />

      {byType.length ? (
        <div className="rc-types">
          <button className={'rc-type' + (type === 'all' ? ' on' : '')} onClick={() => setUi({ rcType: 'all' })}><b>All</b><span>{lines.length} lines</span></button>
          {byType.map(([t, ls]) => (
            <button key={t} className={'rc-type' + (type === t ? ' on' : '')} onClick={() => setUi({ rcType: type === t ? 'all' : t })} style={{ ['--tc' as string]: TYPE_META[t].color }}>
              <i><Icon name={icon(t)} size={14} /></i><b>{t}</b><span>{totalsText(ls)}</span>
            </button>
          ))}
        </div>
      ) : null}

      <TableCard<Receipt> id="rc-list" title="Saved receipts" sub={shown.length + ' receipts · ' + rangeLabel + (type !== 'all' ? ' · ' + type : '')}
        rows={shown} pageSize={15} exportable={false}
        search={['vendor', 'docNo', 'place', 'driver', (r) => r.lines.map((l) => l.plate + ' ' + l.description + ' ' + l.payee).join(' ')]} searchPlaceholder="Search truck, vendor, place…"
        onRow={(r) => openReview(r.id)}
        bulk={[{ label: 'Delete', icon: 'trash', on: (ids) => confirm({ title: 'Delete ' + ids.length + ' receipts?', text: 'The photos and lines are removed from this browser.', yes: 'Delete', danger: true, onYes: () => { void deleteReceipts(ids); toast('Deleted', ids.length + ' receipts', 'info'); } }) }]}
        empty={{ icon: 'receipt', title: all.length ? 'Nothing saved in this period' : 'No receipts yet', text: all.length ? 'Pick “Everything” above to see older receipts.' : 'Add the first one above: a photo of a fuel slip or a fine is enough.' }}
        columns={[
          { key: 'date', label: 'Date', render: (r) => <span className="nowrap">{r.date ? date(r.date) : <span className="muted">{date(r.created)}</span>}</span>, sortVal: (r) => r.date || r.created },
          { key: 'trucks', label: 'Truck', render: (r) => <PlateChips lines={r.lines} />, sortVal: (r) => r.lines[0]?.plate || '' },
          { key: 'what', label: 'What', render: (r) => <What r={r} />, sort: false },
          { key: 'where', label: 'Where', render: (r) => <span className="small">{[r.place, r.country].filter(Boolean).join(', ') || <span className="muted">—</span>}</span>, sortVal: (r) => r.place },
          { key: 'amt', label: 'Amount', align: 'right', render: (r) => <b className={'nowrap' + (isIncome(r) ? ' rc-amt-in' : '')} title={isIncome(r) ? 'Money in, not an expense' : undefined}>{isIncome(r) ? '+ ' : ''}{totalsText(r.lines)}</b>, sortVal: (r) => r.lines.reduce((a, l) => a + (+l.amount || 0), 0) },
          { key: 'src', label: 'From', render: (r) => <SourceTag r={r} />, sortVal: (r) => r.source },
        ]} />

      <div className="rc-note"><Icon name="lock" size={14} /> {receiptsShared ? <>Receipts and photos are saved in FCL’s shared database: everyone signed in sees the same list. Use <b>Excel</b> to send them to Finance.</> : <>Receipts and photos are saved in this browser only, until shared storage is switched on. Use <b>Excel</b> to send them to Finance. Photos are read by an AI model and are not stored on the server.</>}</div>
    </>
  );
}

/* ---------- small pieces ---------- */
function TodoCard({ r, busy }: { r: Receipt; busy: boolean }) {
  return (
    <button className="rc-tcard" onClick={() => openReview(r.id)}>
      <Thumb r={r} />
      <div className="grow" style={{ minWidth: 0 }}>
        {busy ? <div className="rc-reading"><span className="rc-spin" />Reading…</div> : (
          <>
            <div className="strong lm-ell">{r.vendor || (r.wa ? (r.source === 'pdf' ? 'PDF' : 'Message') + ' from ' + shortGroup(r.wa.g) : r.source === 'text' ? 'WhatsApp message' : 'Receipt')}</div>
            <div className="small lm-ell">{r.lines.filter((l) => l.amount).length ? totalsText(r.lines) : 'Amount not read yet'}</div>
            <div className="xs faint lm-ell">{r.flags?.length ? <span className="tx-red" title={r.flags.join('; ')}>{r.flags[0].charAt(0).toUpperCase() + r.flags[0].slice(1)}{r.flags.length > 1 ? ' +' + (r.flags.length - 1) : ''}</span> : r.wa ? 'Picked up from the group · check against it' : r.ai === 'read' ? 'Read by the app · check it' : r.aiMsg || 'Fill in the details'}</div>
          </>
        )}
      </div>
      {!busy ? <span className="btn xs primary">Check</span> : null}
    </button>
  );
}

function Thumb({ r, big }: { r: Receipt; big?: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const f = r.files[0];
  useEffect(() => {
    let u: string | null = null;
    if (f && f.type.startsWith('image/')) void getFile(f.key).then((b) => { if (b) { u = URL.createObjectURL(b); setUrl(u); } });
    return () => { if (u) URL.revokeObjectURL(u); };
  }, [f?.key]);
  if (r.source === 'text') return <div className={'rc-thumb txt' + (big ? ' big' : '')}><Icon name="whatsapp" size={big ? 28 : 18} /></div>;
  if (f && f.type === 'application/pdf') return <div className={'rc-thumb txt' + (big ? ' big' : '')}><Icon name="file" size={big ? 28 : 18} /><span>PDF</span></div>;
  return <div className={'rc-thumb' + (big ? ' big' : '')} style={url ? { backgroundImage: `url(${url})` } : undefined} />;
}

function PlateChips({ lines }: { lines: RLine[] }) {
  const ps = [...new Set(lines.map((l) => l.plate).filter(Boolean))];
  if (!ps.length) return <span className="muted small">No truck</span>;
  return <div className="rc-plates">{ps.slice(0, 3).map((p) => <button key={p} className="plate-chip" onClick={(e) => { e.stopPropagation(); openVehicle(p); }}>{p}</button>)}{ps.length > 3 ? <span className="xs muted">+{ps.length - 3}</span> : null}</div>;
}

function What({ r }: { r: Receipt }) {
  const ts = [...new Set(r.lines.map((l) => l.type))];
  const d = r.lines.map((l) => l.description).filter(Boolean);
  if (isIncome(r)) return (
    <div style={{ minWidth: 0 }}>
      <div className="rc-tags"><span className="rc-tag in"><Icon name="arrowDown" size={11} />Money in</span></div>
      <div className="xs muted lm-ell" style={{ maxWidth: 340 }}>{[...new Set(d)].slice(0, 2).join(', ')}{r.lines[0]?.payee ? ' · from ' + r.lines[0].payee : ''}{r.docNo ? ' · receipt ' + r.docNo : ''}</div>
    </div>
  );
  return (
    <div style={{ minWidth: 0 }}>
      <div className="rc-tags">{ts.map((t) => <span key={t} className="rc-tag" style={{ ['--tc' as string]: TYPE_META[t].color }}><Icon name={icon(t)} size={11} />{t}</span>)}</div>
      <div className="xs muted lm-ell" style={{ maxWidth: 340 }}>{r.vendor ? r.vendor + ' · ' : ''}{[...new Set(d)].slice(0, 3).join(', ')}</div>
    </div>
  );
}

function SourceTag({ r }: { r: Receipt }) {
  const k = r.wa ? ['whatsapp', r.source === 'pdf' ? 'Group PDF' : 'Group'] : r.source === 'text' ? ['whatsapp', 'Message'] : r.source === 'pdf' ? ['file', 'PDF'] : ['camera', 'Photo'];
  return <span className="rc-src"><Icon name={k[0] as IconName} size={13} />{k[1]}{r.ai === 'read' && !r.wa ? <i title="Read by the app">AI</i> : null}</span>;
}

/* ---------- check & save ---------- */
export function openReview(id: string) {
  const did = openDrawer({ kicker: 'Receipt', title: 'Check and save', wide: true, body: <Review id={id} close={() => closeOverlay(did)} /> });
}

function Review({ id, close }: { id: string; close: () => void }) {
  const all = useReceipts();
  const db = useStore((s) => s.db);
  const busy = useReading().has(id);
  const src = all.find((r) => r.id === id);
  const [d, setD] = useState<Receipt | null>(src || null);
  const [zoom, setZoom] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const plates = useMemo(() => db.vehicles.map((v) => v.plate), [db.vehicles]);
  const known = useMemo(() => new Set(plates), [plates]);

  /* take the reader's result when it arrives, unless the person already started editing */
  const touched = useRef(false);
  useEffect(() => { if (src && (!touched.current || !d)) setD(src); }, [src?.updated]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let u: string | null = null;
    const f = src?.files[0];
    if (f) void getFile(f.key).then((b) => { if (b) { u = URL.createObjectURL(b); setUrl(u); } });
    return () => { if (u) URL.revokeObjectURL(u); };
  }, [src?.files[0]?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!src || !d) return <Empty icon="receipt" title="This receipt was deleted" sm />;
  const set = (p: Partial<Receipt>) => { touched.current = true; setD({ ...d, ...p }); };
  const setLine = (lid: string, p: Partial<RLine>) => set({ lines: d.lines.map((l) => (l.id === lid ? { ...l, ...p } : l)) });
  const dup = findDuplicate(all, d);
  const noCur = d.lines.some((l) => l.amount && !l.currency);
  const badPlate = d.lines.filter((l) => l.plate && !known.has(normPlate(l.plate)));
  const noPlate = d.lines.filter((l) => l.amount && !l.plate);
  const ready = d.lines.some((l) => +l.amount > 0);

  const save = async () => {
    const clean = { ...d, checked: true, approvedBy: d.checked ? d.approvedBy : db.me.name, lines: d.lines.filter((l) => +l.amount > 0 || l.description).map((l) => ({ ...l, plate: l.plate ? normPlate(l.plate) : '', amount: +l.amount || 0, litres: +l.litres || 0 })) };
    await saveReceipt(clean);
    toast(d.checked ? 'Receipt saved' : 'Receipt approved', totalsText(clean.lines) + (clean.lines[0]?.plate ? ' · ' + [...new Set(clean.lines.map((l) => l.plate).filter(Boolean))].join(', ') : ''), 'success');
    close();
  };
  const remove = () => confirm({ title: 'Delete this receipt?', text: 'The photo and its lines are removed from this browser.', yes: 'Delete', danger: true, onYes: () => { void deleteReceipts([d.id]); close(); toast('Receipt deleted', '', 'info'); } });

  return (
    <div className="rc-review">
      <div className="rc-photo">
        {d.source === 'text' ? <div className="ag-bubble" style={{ whiteSpace: 'pre-wrap' }}>{d.text}</div>
          : d.files[0]?.type === 'application/pdf' ? (url ? <iframe title="Receipt PDF" src={url} className="rc-pdf" /> : null)
          : url ? <img src={url} alt="Receipt" className={zoom ? 'zoom' : ''} onClick={() => setZoom(!zoom)} title={zoom ? 'Click to fit' : 'Click to zoom'} /> : <div className="rc-thumb big" />}
        {d.source !== 'text' && url ? <div className="xs faint" style={{ marginTop: 6 }}>{zoom ? 'Click the photo to fit it again' : 'Click the photo to zoom in'}</div> : null}
      </div>

      <div className="rc-form">
        {busy ? <div className="rc-banner info"><span className="rc-spin" />Reading the receipt… the fields fill in by themselves in a few seconds.</div> : null}
        {d.wa ? <div className="rc-banner wa"><Icon name="whatsapp" size={15} /><span>Picked up from <b>{shortGroup(d.wa.g)}</b>{d.wa.who ? ' · ' + d.wa.who : ''} · {new Date(d.wa.t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dar_es_Salaam' })}{d.wa.paid ? <> · <b>paid</b> ({d.wa.paid})</> : null}. {d.checked ? 'Correct a line here if it is wrong.' : 'Check each line against the ' + (d.source === 'pdf' ? 'PDF' : 'message') + ', then approve.'}</span></div> : null}
        {!busy && !d.wa && d.ai === 'read' && !d.checked ? <div className="rc-banner ok"><Icon name="sparkles" size={15} />Filled in by the app{d.confidence ? ' (' + d.confidence + ' confidence)' : ''}. Check each line against the {d.source === 'text' ? 'message' : 'document'}, then approve.</div> : null}
        {!busy && !d.checked && d.flags?.length ? <div className="rc-banner bad"><Icon name="alert" size={15} /><span><b>Flagged for Finance or ops:</b> {d.flags.join('; ')}.</span></div> : null}
        {d.checked && d.approvedBy ? <div className="rc-banner ok"><Icon name="checkCircle" size={15} />{d.approvedBy === 'auto' ? 'Approved automatically: nothing looked wrong.' : 'Approved by ' + d.approvedBy + (d.flags?.length ? ' (was flagged: ' + d.flags.join('; ') + ')' : '') + '.'}</div> : null}
        {!busy && d.ai !== 'read' && d.aiMsg ? <div className="rc-banner warn"><Icon name="info" size={15} />{d.aiMsg}</div> : null}
        {isIncome(d) ? <div className="rc-banner ok"><Icon name="arrowDown" size={15} /><span><b>Money in</b>, not an expense: FCL’s own receipt{d.lines[0]?.payee ? ' to ' + d.lines[0].payee : ''}. It shows on the truck’s file as money received and is never added to what was spent.</span></div> : null}
        {d.notes && !d.flags?.includes(d.notes) && !(isIncome(d) && d.checked) ? <div className={'rc-banner ' + (d.checked ? 'ok' : 'warn')}><Icon name={d.checked ? 'info' : 'alert'} size={15} />{d.notes}</div> : null}
        {dup ? <div className="rc-banner bad"><Icon name="copy" size={15} />Looks like a receipt already saved ({dup.vendor || dup.id}, {dup.date ? date(dup.date) : date(dup.created)}, {totalsText(dup.lines)}). <button className="link" onClick={() => openReview(dup.id)}>Open it</button></div> : null}

        <div className="rc-grid">
          <label>Date<input className="input sm" type="date" value={d.date} onChange={(e) => set({ date: e.target.value })} /></label>
          <label>Issued by<input className="input sm" value={d.vendor} placeholder="Fuel station, police, agent…" onChange={(e) => set({ vendor: e.target.value })} /></label>
          <label>Place<input className="input sm" value={d.place} placeholder="Town or border post" onChange={(e) => set({ place: e.target.value })} /></label>
          <label>Country<select className="input sm" value={d.country} onChange={(e) => set({ country: e.target.value })}><option value="">—</option>{['Tanzania', 'Zambia', 'DRC', 'Malawi', 'Kenya', 'Other'].map((c) => <option key={c}>{c}</option>)}</select></label>
          <label>Receipt / form no.<input className="input sm" value={d.docNo} onChange={(e) => set({ docNo: e.target.value })} /></label>
          <label>Driver<input className="input sm" value={d.driver} onChange={(e) => set({ driver: e.target.value })} /></label>
        </div>

        <div className="rc-lines-h"><b>{isIncome(d) ? 'Money in' : 'Expense lines'}</b><span className="xs muted">{isIncome(d) ? 'One line per truck · “Paid to” is the customer who paid' : 'One line per truck and cost'}</span></div>
        <datalist id="rc-plates">{plates.map((p) => <option key={p} value={p} />)}</datalist>
        {d.lines.map((l) => {
          const trip = tripFor(db.trips, normPlate(l.plate), d.date);
          const bad = l.plate && !known.has(normPlate(l.plate));
          return (
            <div key={l.id} className="rc-line" style={{ ['--tc' as string]: TYPE_META[l.type].color }}>
              <div className="rc-line-top">
                <select className="input sm rc-ltype" value={l.type} onChange={(e) => setLine(l.id, { type: e.target.value as RType })} aria-label="Type">{TYPES.map((t) => <option key={t}>{t}</option>)}</select>
                <input className={'input sm mono rc-lplate' + (bad ? ' bad' : '')} list="rc-plates" value={l.plate} placeholder="Truck" aria-label="Truck" onChange={(e) => setLine(l.id, { plate: e.target.value.toUpperCase() })} onBlur={(e) => setLine(l.id, { plate: e.target.value ? normPlate(e.target.value) : '' })} />
                <select className={'input sm rc-lcur' + (l.amount && !l.currency ? ' bad' : '')} value={l.currency} onChange={(e) => setLine(l.id, { currency: e.target.value })} aria-label="Currency"><option value="">Cur.</option>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>
                <input className="input sm rc-lamt" type="number" min={0} step="any" value={l.amount || ''} placeholder="Amount" aria-label="Amount" onChange={(e) => setLine(l.id, { amount: +e.target.value })} />
                <button className="icon-btn" aria-label="Remove line" title="Remove line" onClick={() => set({ lines: d.lines.filter((x) => x.id !== l.id) })}><Icon name="x" size={14} /></button>
              </div>
              <div className="rc-line-bot">
                <input className="input sm grow" value={l.description} placeholder="What for, e.g. Diesel 100 L, no spare tyre fine" aria-label="Description" onChange={(e) => setLine(l.id, { description: e.target.value })} />
                {l.type === 'Fuel' ? <input className="input sm rc-llit" type="number" min={0} step="any" value={l.litres || ''} placeholder="Litres" aria-label="Litres" onChange={(e) => setLine(l.id, { litres: +e.target.value })} /> : null}
                <input className="input sm rc-lpay" value={l.payee} placeholder="Paid to" aria-label="Paid to" onChange={(e) => setLine(l.id, { payee: e.target.value })} />
              </div>
              {trip ? <div className="xs rc-trip"><Icon name="route" size={12} />Trip <button className="link" onClick={() => openTrip(trip.id)}>{trip.id}</button> · {trip.direction} · {trip.route}</div>
                : bad ? <div className="xs tx-red">Not an FCL truck plate. Pick one from the list.</div> : null}
            </div>
          );
        })}
        <button className="btn sm" onClick={() => set({ lines: [...d.lines, newLine({ currency: d.lines[0]?.currency || '', type: d.lines[0]?.type || 'Other' })] })}><Icon name="plus" size={14} />Add line</button>

        <div className="rc-total"><span>Total</span><b>{totalsText(d.lines)}</b>{d.total ? <span className="xs muted">printed on receipt: {d.total.toLocaleString('en-US')}</span> : null}</div>
        {noCur || badPlate.length || noPlate.length ? (
          <div className="xs muted" style={{ marginTop: 6 }}>
            {noCur ? <div>• Pick the currency for every amount (the message did not say).</div> : null}
            {noPlate.length ? <div>• {noPlate.length} line{noPlate.length > 1 ? 's have' : ' has'} no truck. Fine for office costs, otherwise pick the truck.</div> : null}
          </div>
        ) : null}

        <div className="rc-foot">
          <button className="btn danger-ghost" onClick={remove}><Icon name="trash" size={14} />Delete</button>
          <div className="grow" />
          <button className="btn" onClick={close}>{d.checked ? 'Close' : 'Later'}</button>
          <button className="btn primary" disabled={busy || !ready} onClick={() => void save()}><Icon name="check" size={15} />{d.checked ? 'Save changes' : 'Approve'}</button>
        </div>
      </div>
    </div>
  );
}

/* ---------- on a truck's file ---------- */
export function TruckReceipts({ plate }: { plate: string }) {
  const all = useReceipts();
  const mine = all.filter((r) => r.checked && r.lines.some((l) => l.plate === plate));
  const lines = mine.filter((r) => !isIncome(r)).flatMap((r) => r.lines.filter((l) => l.plate === plate).map((l) => ({ l, r })));
  const ins = mine.filter(isIncome).flatMap((r) => r.lines.filter((l) => l.plate === plate).map((l) => ({ l, r })));
  const wa = useTruckWa(plate);
  return (
    <div className="drawer-section">
      <div className="row-between"><h4 style={{ margin: 0 }}>Receipts</h4><button className="btn xs" onClick={() => { closeAll(); go('receipts'); }}><Icon name="camera" size={13} />Add receipt</button></div>
      {wa.n ? (
        <button className="rc-wahint" onClick={() => { closeAll(); setUi({ wxQ: plate, wxTab: 'new', wxRange: 'all', wxGroup: 'all', wxType: 'all' }); go('receipts'); }}>
          <Icon name="whatsapp" size={15} /><span><b>{wa.n} payment messages</b> in the WhatsApp groups for this truck ({wa.text}) are not in expenses yet</span><Icon name="chevronRight" size={14} />
        </button>
      ) : null}
      {lines.length ? (
        <>
          <div className="small muted" style={{ margin: '4px 0 8px' }}>{lines.length} lines · {totalsText(lines.map((x) => x.l))}</div>
          {lines.slice(0, 12).map(({ l, r }) => (
            <div key={l.id} className="list-row" style={{ cursor: 'pointer' }} onClick={() => openReview(r.id)}>
              <span className="rc-tag" style={{ ['--tc' as string]: TYPE_META[l.type].color }}><Icon name={icon(l.type)} size={11} />{l.type}</span>
              <div className="grow small lm-ell">{l.description || r.vendor}<span className="faint"> · {r.date ? date(r.date) : date(r.created)}</span></div>
              <b className="small nowrap">{(l.currency || '?') + ' ' + Math.round(l.amount).toLocaleString('en-US')}</b>
            </div>
          ))}
        </>
      ) : <div className="small muted" style={{ marginTop: 6 }}>No expenses for this truck yet. Fuel slips, fines and border receipts added under Receipts & expenses show here.</div>}
      {ins.length ? (
        <>
          <div className="small" style={{ margin: '12px 0 6px' }}><b>Money in</b> <span className="muted">· {ins.length} FCL receipt{ins.length === 1 ? '' : 's'} to customers · {totalsText(ins.map((x) => x.l))} · not counted as spent</span></div>
          {ins.slice(0, 6).map(({ l, r }) => (
            <div key={l.id} className="list-row" style={{ cursor: 'pointer' }} onClick={() => openReview(r.id)}>
              <span className="rc-tag in"><Icon name="arrowDown" size={11} />Money in</span>
              <div className="grow small lm-ell">{l.description || r.vendor}{l.payee ? ' · ' + l.payee : ''}<span className="faint"> · {r.date ? date(r.date) : date(r.created)}</span></div>
              <b className="small nowrap rc-amt-in">+ {(l.currency || '?') + ' ' + Math.round(l.amount).toLocaleString('en-US')}</b>
            </div>
          ))}
        </>
      ) : null}
    </div>
  );
}

/** Badge used in menus etc. */
export const ReceiptCount = () => { const n = useReceipts().filter((r) => !r.checked).length; return n ? <Badge tone="amber">{n}</Badge> : null; };
