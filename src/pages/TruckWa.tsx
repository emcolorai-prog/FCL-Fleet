/* Truck file: what FCL's WhatsApp groups say about this truck, sorted (lib/truckNotes.ts).
   Reads the FCL export and, with Supabase, the live group messages the WhatsApp feed stores
   (wa_messages). Read only: nothing is sent to WhatsApp. */
import { useState, useSyncExternalStore } from 'react';
import { Badge, Empty, Icon } from '../components/ui';
import { setUi, useStore } from '../store/store';
import { supabase } from '../lib/supabase';
import { KIND_META, notesByTruck, truckSummary, type NoteKind, type NoteMsg, type TruckNote } from '../lib/truckNotes';

/* ---------- live messages (Supabase mode): newest 5,000 from the WhatsApp feed ---------- */
let live: NoteMsg[] = [];
let asked = false;
const subs = new Set<() => void>();
async function loadLive() {
  if (!supabase || asked) return;
  asked = true;
  const { data, error } = await supabase.from('wa_messages').select('id,group_name,sender_name,sender,text,sent_at').order('sent_at', { ascending: false }).limit(5000);
  if (error || !data) { asked = false; return; }
  live = data.filter((m) => m.text).map((m) => ({ id: 'w' + m.id, g: String(m.group_name || ''), t: Date.parse(m.sent_at as string), who: String(m.sender_name || m.sender || ''), text: String(m.text) }));
  subs.forEach((f) => f());
}
const useLive = () => useSyncExternalStore((f) => { subs.add(f); void loadLive(); return () => { subs.delete(f); }; }, () => live);

export function useTruckNotes(plate: string): TruckNote[] {
  const F = useStore((s) => s.F);
  const extra = useLive();
  if (!F) return [];
  return notesByTruck(F, extra).get(plate) || [];
}

const when = (t: number) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dar_es_Salaam' });
const day = (t: number) => new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Dar_es_Salaam' });
const short = (g: string) => g.replace(/^FCL\s*-\s*/i, '').trim();

function Meta({ n }: { n: TruckNote }) {
  const bits = [n.place, n.amount, n.litres ? n.litres + ' L' : '', n.days ? 'day ' + n.days : ''].filter(Boolean);
  return (
    <div className="tw-meta">
      {n.booking ? <Badge tone={n.booking === 'booked' ? 'green' : 'gray'} nodot>{n.booking === 'booked' ? 'Booked' : 'Unbooked'}</Badge> : null}
      {bits.map((b) => <span key={b} className="tw-bit">{b}</span>)}
      {n.seen > 1 ? <span className="tw-bit faint" title="The same line in later daily lists">mentioned {n.seen}× since {day(n.first).replace(/^\w+ /, '')}</span> : null}
    </div>
  );
}

function NoteRow({ n }: { n: TruckNote }) {
  const [open, setOpen] = useState(false);
  const m = KIND_META[n.kind];
  return (
    <div className={'tw-row k-' + n.kind}>
      <span className={'tw-ic tone-' + m.tone}><Icon name={m.icon} size={15} /></span>
      <div className="grow">
        <div className="tw-top"><b>{m.label}</b><span className="faint small">{when(n.t)} · {short(n.g)}{n.who ? ' · ' + n.who : ''}</span></div>
        <div className="tw-text">{n.text}</div>
        <Meta n={n} />
        <button className="linklike small" onClick={() => setOpen(!open)}><Icon name="message" size={13} />{open ? 'Hide message' : 'View message'}</button>
        {open ? <div className="ag-bubble tw-msg">{n.msg.text}</div> : null}
      </div>
    </div>
  );
}

const FILTERS: (NoteKind | 'all')[] = ['all', 'issue', 'fixed', 'location', 'receipt', 'insurance', 'money', 'payment', 'driver', 'docs', 'police', 'update'];

/** The WhatsApp tab of the truck file. */
export function TruckNotes({ plate }: { plate: string }) {
  const notes = useTruckNotes(plate);
  const [f, setF] = useState<NoteKind | 'all'>('all');
  const [n, setN] = useState(30);
  if (!notes.length) return <Empty icon="whatsapp" title="Not mentioned on WhatsApp" text={'No message in FCL’s WhatsApp groups names ' + plate + ' or its number.'} sm />;
  const count = (k: NoteKind) => notes.filter((x) => x.kind === k).length;
  const list = f === 'all' ? notes : notes.filter((x) => x.kind === f);
  const shown = list.slice(0, n);
  const byDay: [string, TruckNote[]][] = [];
  shown.forEach((x) => { const d = day(x.t); const last = byDay[byDay.length - 1]; if (last && last[0] === d) last[1].push(x); else byDay.push([d, [x]]); });
  return (
    <>
      <TruckWaSummary plate={plate} full />
      <div className="tw-chips">
        {FILTERS.map((k) => {
          const c = k === 'all' ? notes.length : count(k);
          if (k !== 'all' && !c) return null;
          return <button key={k} className={'chip' + (f === k ? ' active' : '')} onClick={() => { setF(k); setN(30); }}>{k === 'all' ? 'All' : KIND_META[k].label}<span className="tw-c">{c}</span></button>;
        })}
      </div>
      {byDay.map(([d, xs]) => (
        <div key={d} className="tw-day">
          <div className="tw-dayh">{d}</div>
          {xs.map((x) => <NoteRow key={x.key} n={x} />)}
        </div>
      ))}
      {list.length > n ? <div style={{ textAlign: 'center', marginTop: 10 }}><button className="btn sm" onClick={() => setN(n + 40)}>Show more ({list.length - n} left)</button></div> : null}
      <div className="small faint" style={{ marginTop: 12 }}><Icon name="lock" size={13} /> Read from FCL&rsquo;s WhatsApp groups (English and Swahili). The app only reads the groups and never posts in them.</div>
    </>
  );
}

/** The top of the WhatsApp tab, and a short version on the truck's Overview. */
export function TruckWaSummary({ plate, full }: { plate: string; full?: boolean }) {
  const notes = useTruckNotes(plate);
  if (!notes.length) return null;
  const s = truckSummary(notes);
  const open = () => setUi({ vehTab: 'wa' });
  const box = (label: string, value: string, sub: string, tone: string, icon: Parameters<typeof Icon>[0]['name'], items: TruckNote[] = []) => (
    <div className={'tw-box tone-' + tone}>
      <div className="tw-boxh"><Icon name={icon} size={14} />{label}</div>
      <div className="tw-boxv">{value}</div>
      <div className="tw-boxs">{sub}</div>
      {full && items.length ? <ul className="tw-boxl">{items.slice(0, 4).map((x) => <li key={x.key} title={x.text}>{x.text}{x.days ? ' · day ' + x.days : ''}</li>)}</ul> : null}
    </div>
  );
  const paid = s.money.filter((x) => x.kind === 'payment');
  return (
    <div className="tw-sum">
      {!full ? <div className="tw-sumh"><b><Icon name="whatsapp" size={15} /> From the WhatsApp groups</b><button className="linklike small" onClick={open}>Open all {notes.length} →</button></div> : null}
      <div className="tw-boxes">
        {box('Where', s.where ? s.where.place || s.where.text : '—', s.where ? when(s.where.t) + (s.where.booking ? ' · ' + s.where.booking : '') : 'not said', 'blue', 'pin')}
        {box('Open issues', String(s.open.length), s.open.length ? 'since the last “sorted”' + (s.lastFix ? ' (' + when(s.lastFix.t) + ')' : '') : s.lastFix ? 'sorted ' + when(s.lastFix.t) : 'none reported', s.open.length ? 'red' : 'green', 'wrench', s.open)}
        {box('Receipts pending', String(s.receipts.length), s.receipts.length ? s.receipts.map((x) => x.litres ? x.litres + ' L' : x.amount || '').filter(Boolean).join(' · ') || 'see list' : 'none in 3 weeks', s.receipts.length ? 'amber' : 'gray', 'receipt', s.receipts)}
        {box('Insurance claims', String(s.insurance.length), s.insurance.length ? 'latest ' + when(s.insurance[0].t) : 'none', s.insurance.length ? 'purple' : 'gray', 'shield', s.insurance)}
        {box('Money messages (30 d)', String(s.money.length), paid.length ? paid.length + ' paid by M-Pesa' : 'asked in the groups', 'green', 'dollar', s.money)}
      </div>
      {!full && s.open.length ? <div className="tw-open"><Icon name="alert" size={14} /> {s.open.slice(0, 3).map((x) => x.text).join(' · ')}</div> : null}
    </div>
  );
}

