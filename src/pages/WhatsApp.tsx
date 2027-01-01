/* WhatsApp groups: pick which of the Whapi channel's groups the group agent reads, and see what it
   stored from them (breakdowns, back on road, job cards, accidents; fuel, money and fines kept as
   notes). Only marked groups are read. Works in both modes (see src/lib/waGroups.ts): with Supabase
   the server's webhook runs the agent; in demo mode it runs in this browser, every minute while the
   app is open, and marks and records stay in this browser. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Btn, Icon, Kpis, PageHead, SrcNote, Switch } from '../components/ui';
import { TableCard } from '../components/ui/DataTable';
import { closeAll, openDrawer } from '../components/overlays/overlayStore';
import { openForm } from '../components/overlays/Overlays';
import { toast } from '../components/overlays/toast';
import { openVehicle } from '../actions/fleet';
import { openBreakdown, openJob } from '../actions/ops';
import { openFuel } from '../actions/fuel';
import { go } from '../app/nav';
import { refreshWorkspace } from '../app/session';
import { KIND_LABEL, type Kind, type RecRef, type Status } from '../lib/groupAgentRules';
import { date, num } from '../lib/format';
import type { Tone } from '../lib/tone';
import { isSupabase } from '../lib/supabase';
import { WA_EVENT, decide, loadGroups, loadMessages, pullGroup, readAgain, rereadPdfs, setMarked, syncGroupsFromWhapi, type WaGroup, type WaMessage } from '../lib/waGroups';
import { setUi, useStore } from '../store/store';
import { TYPE_META, totalsText, useReceipts, type Receipt } from '../lib/receipts';
import { isIncome } from '../lib/spend';
import { openReview } from './Receipts';
import { SpendCard } from './Spend';
import { WaBotCard } from './WaBotCard';
import { OriginalPart, OriginalsCard } from './WaOriginals';
import type { IconName } from '../components/ui';

const STATUS: Record<Status, { label: string; tone: Tone }> = {
  recorded: { label: 'Recorded', tone: 'green' }, updated: { label: 'Updated', tone: 'green' }, linked: { label: 'Added to record', tone: 'blue' },
  noted: { label: 'Noted', tone: 'gray' }, review: { label: 'Needs a look', tone: 'amber' }, dismissed: { label: 'Dismissed', tone: 'gray' },
  skipped: { label: 'Nothing to read', tone: 'gray' }, pending: { label: 'Reading…', tone: 'purple' },
};
const REC_LABEL: Record<RecRef['type'], string> = { breakdown: 'Breakdown', jobCard: 'Job card', incident: 'Incident', fuel: 'Fuel request', document: 'Document' };
const DONE: Status[] = ['recorded', 'updated', 'linked'];
const tidy = (t: string) => t.replace(/[ \t]+\n/g, '\n').replace(/\n{2,}/g, '\n').trim();
const clip = (t: string, n: number) => (t.length > n ? t.slice(0, n).trimEnd() + '…' : t);
/** "5 min ago" against the real clock (format's ago() counts from the snapshot date in demo mode). */
function ago(t: string) {
  const s = Math.round((Date.now() - Date.parse(t)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' d ago';
}

function openRecord(r: RecRef) {
  closeAll();
  if (r.type === 'breakdown') openBreakdown(r.id);
  else if (r.type === 'jobCard') openJob(r.id);
  else if (r.type === 'fuel') openFuel(r.id);
  else if (r.type === 'document') { setUi({ compTab: 'wa' }); go('compliance'); }
  else go('compliance');
}

function Records({ list }: { list: RecRef[] }) {
  if (!list?.length) return null;
  return <div className="row wrap" style={{ gap: 6 }}>{list.map((r) => <button key={r.type + r.id} className="plate-chip" title={'Open ' + REC_LABEL[r.type].toLowerCase()} onClick={(e) => { e.stopPropagation(); openRecord(r); }}>{r.id}</button>)}</div>;
}

/** What happened to the agent's answer in the group, short. */
function ReplyNote({ r }: { r?: string }) {
  if (!r) return null;
  if (r === 'sent') return <span className="tx-green small">↩ replied in group</span>;
  return <span className={(r.startsWith('failed') ? 'tx-red' : 'faint') + ' small'} title={r}>↩ {r.startsWith('failed') ? 'reply failed' : r}</span>;
}

/** The money the server picked up from a message (receipts.wa.id = "live-" + message id). */
function usePicked() {
  const all = useReceipts();
  return useMemo(() => new Map(all.filter((r) => r.wa?.id.startsWith('live-')).map((r) => [r.wa!.id.slice(5), r] as [string, Receipt])), [all]);
}
const pickLabel = (r: Receipt) => (!r.checked ? 'Picked up · needs checking' : isIncome(r) ? 'Picked up · money in' : 'Picked up · saved to truck');

/** Amount, "picked up" and category, as Hassan asked to see them. */
function Money({ r }: { r?: Receipt }) {
  if (!r) return <span className="faint">—</span>;
  const types = isIncome(r) ? [] : [...new Set(r.lines.filter((l) => l.amount > 0).map((l) => l.type))];
  return (
    <div className="wa-money">
      <span className={'wa-pick' + (r.checked ? '' : ' wait')}><Icon name={r.checked ? 'checkCircle' : 'info'} size={12} />{pickLabel(r)}</span>
      <b className={'nowrap' + (isIncome(r) ? ' rc-amt-in' : '')}>{isIncome(r) ? '+ ' : ''}{r.lines.some((l) => l.amount > 0) ? totalsText(r.lines) : 'amount not read'}</b>
      <div className="row">{isIncome(r) ? <span className="rc-tag in"><Icon name="arrowDown" size={11} />Money in</span> : types.map((t) => <span key={t} className="rc-tag" style={{ ['--tc' as string]: TYPE_META[t].color }}><Icon name={TYPE_META[t].icon as IconName} size={11} />{t}</span>)}</div>
    </div>
  );
}

function Plates({ list }: { list: string[] }) {
  if (!list?.length) return <span className="faint">—</span>;
  return <div className="ag-plates">{list.slice(0, 3).map((p) => <button key={p} className="plate-chip" onClick={(e) => { e.stopPropagation(); openVehicle(p); }}>{p}</button>)}{list.length > 3 ? <span className="faint">+{list.length - 3}</span> : null}</div>;
}

/* Last list seen, shown at once on the next visit while it is read again. */
let seen: { groups: WaGroup[]; msgs: WaMessage[] } | null = null;
/* The groups the server allows (WHAPI_GROUPS), remembered so the list is filtered before Whapi answers. */
const ONLY_KEY = 'fcl.wa.allowedGroups';
const savedOnly = (): string[] | null => { try { return JSON.parse(localStorage.getItem(ONLY_KEY) || 'null'); } catch { return null; } };

export function WhatsApp() {
  const db = useStore((s) => s.db);
  const [groups, setGroups] = useState<WaGroup[] | null>(seen?.groups ?? null);
  const [stored, setMsgs] = useState<WaMessage[]>(seen?.msgs ?? []);
  const msgs = useMemo(() => readAgain(stored, db.vehicles.map((v) => v.plate)), [stored, db.vehicles]);
  const [lastAt, setLastAt] = useState<Record<string, string | null>>({});
  const [apiError, setApiError] = useState<string | null>(null);
  const [dbError, setDbError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [only, setOnly] = useState<string[] | null>(savedOnly);
  const picked = usePicked();

  const reload = useCallback(async () => {
    try {
      const [g, m] = await Promise.all([loadGroups(), loadMessages()]);
      setGroups(g); setMsgs(m); setDbError(null); seen = { groups: g, msgs: m };
    } catch (e) { setDbError((e as Error).message); setGroups([]); }
  }, []);

  const syncWhapi = useCallback(async (quietOk = true) => {
    setBusy('whapi');
    try {
      const r = await syncGroupsFromWhapi();
      setLastAt(Object.fromEntries(r.groups.map((g) => [g.id, g.lastAt])));
      const allowed = (r as { only?: string[] | null }).only || null;
      setOnly(allowed);
      try { if (allowed) localStorage.setItem(ONLY_KEY, JSON.stringify(allowed)); else localStorage.removeItem(ONLY_KEY); } catch { /* private mode */ }
      setApiError(null);
      await reload();
      if (!quietOk) toast('Groups refreshed from Whapi', num(r.groups.length) + ' groups on the channel');
    } catch (e) { setApiError((e as Error).message); } finally { setBusy(null); }
  }, [reload]);

  useEffect(() => { void reload().then(() => syncWhapi()); }, [reload, syncWhapi]);
  // demo mode: the minute-by-minute check (or a decision) changed the log
  useEffect(() => { const on = () => void reload(); window.addEventListener(WA_EVENT, on); return () => window.removeEventListener(WA_EVENT, on); }, [reload]);

  // records written by the agent since the workspace was loaded: read the tables again once
  const missing = useMemo(() => msgs.some((m) => m.records?.some((r) => (r.type === 'breakdown' ? !db.breakdowns.some((b) => b.id === r.id) : r.type === 'jobCard' ? !db.jobCards.some((j) => j.id === r.id) : r.type === 'fuel' ? !(db.lpos || []).some((l) => l.id === r.id) : r.type === 'document' ? !db.documents.some((x) => x.id === r.id) : !db.incidents.some((x) => x.id === r.id)))), [msgs, db]);
  const [refreshed, setRefreshed] = useState(false);
  useEffect(() => { if (missing && !refreshed) { setRefreshed(true); void refreshWorkspace().catch(() => undefined); } }, [missing, refreshed]);

  const toggle = async (g: WaGroup, on: boolean) => {
    setGroups((list) => list?.map((x) => (x.jid === g.jid ? { ...x, marked: on } : x)) || null);
    try {
      await setMarked(g, on, db.me.name || db.me.email || 'staff');
      toast(on ? 'Marked · ' + g.name : 'Unmarked · ' + g.name, on ? 'The group agent now reads new messages from this group' : 'New messages from this group are no longer read', on ? 'success' : 'info');
    } catch (e) {
      toast('Not saved', (e as Error).message, 'error');
      void reload();
    }
  };

  const pull = (g: WaGroup) => openForm({
    title: 'Read recent messages · ' + g.name, icon: 'whatsapp', size: 'sm',
    intro: <SrcNote>The group agent reads the group's messages from Whapi and records what it finds. Messages it already read are skipped.</SrcNote>,
    fields: [{ name: 'hours', label: 'Read back', type: 'select', value: '24', options: [{ value: '6', label: 'Last 6 hours' }, { value: '24', label: 'Last 24 hours' }, { value: '72', label: 'Last 3 days' }, { value: '168', label: 'Last 7 days' }] }],
    submit: 'Read messages',
    onSubmit: (d) => {
      setBusy(g.jid);
      pullGroup(g.jid, Number(d.hours))
        .then(async (r) => {
          toast('Read ' + num(r.processed) + ' new messages · ' + g.name, num(r.recorded) + ' recorded · ' + num(r.review) + ' need a look' + (r.received > r.processed ? ' · ' + num(r.received - r.processed) + ' already read' : ''), r.recorded ? 'success' : 'info');
          await reload();
          if (r.recorded && isSupabase) await refreshWorkspace();
        })
        .catch((e: Error) => toast('Could not read ' + g.name, e.message, 'error'))
        .finally(() => setBusy(null));
    },
  });

  // PDFs read before the app could read scans and documents: read again, a batch a call, until none left
  const reread = () => openForm({
    title: 'Re-read old PDFs', icon: 'file', size: 'sm',
    intro: <SrcNote>PDFs the app could not read before (phone scans, truck and driver papers, totals it missed) are fetched from WhatsApp again and read; Gemini reads what the app cannot. Money goes to Needs checking, papers to Insurance & fines › From WhatsApp. A file posted twice is kept once.</SrcNote>,
    fields: [{ name: 'days', label: 'Posted in the last', type: 'select', value: '30', options: [{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }] }],
    submit: 'Re-read',
    onSubmit: (d) => {
      setBusy('reread');
      void (async () => {
        let done = 0, left = 0;
        try {
          for (let i = 0; i < 40; i++) {
            const r = await rereadPdfs(Number(d.days));
            done += r.done; left = r.left;
            if (!r.done || !r.left) break;
            toast('Re-reading PDFs…', num(done) + ' read · ' + num(left) + ' left', 'info');
          }
          toast(done ? 'Re-read ' + num(done) + ' PDF' + (done > 1 ? 's' : '') : 'No old PDFs to re-read', left ? num(left) + ' left: run it again' : 'Everything the app could not read before has been read again', done ? 'success' : 'info');
          await reload();
          if (done && isSupabase) await refreshWorkspace();
        } catch (e) { toast('Could not re-read the PDFs', (e as Error).message, 'error'); } finally { setBusy(null); }
      })();
    },
  });

  const act = (m: WaMessage, as: Kind | 'dismiss') => {
    const run = (plate: string) => decide(m.id, as, plate, db.me.name || 'staff')
      .then(async (r) => {
        toast(as === 'dismiss' ? 'Dismissed' : STATUS[r.outcome.status].label, r.outcome.note, as === 'dismiss' ? 'info' : 'success');
        closeAll();
        await reload();
        if (r.outcome.records.length && isSupabase) await refreshWorkspace();
      })
      .catch((e: Error) => toast('Not done', e.message, 'error'));
    if (as === 'dismiss') return void run('');
    const plates = [...db.vehicles].map((v) => v.plate).sort();
    openForm({
      title: 'Record as ' + KIND_LABEL[as].toLowerCase(), icon: 'whatsapp', size: 'sm',
      intro: <div className="ag-bubble" style={{ maxHeight: 160, overflow: 'auto' }}>{clip(tidy(m.text), 600)}</div>,
      fields: [{ name: 'plate', label: 'Truck', type: 'select', required: true, value: m.plates[0] || '', options: [{ value: '', label: 'Pick the truck…' }, ...plates.map((p) => ({ value: p, label: p }))] }],
      submit: 'Record',
      onSubmit: (d) => { if (!d.plate) { toast('Pick a truck', '', 'error'); return false; } void run(d.plate); },
    });
  };

  const openMsg = (m: WaMessage) => { const rc = picked.get(m.id); openDrawer({
    kicker: 'WhatsApp · ' + m.group_name, title: date(m.sent_at, true), sub: (m.sender_name || m.sender || 'Unknown sender') + ' · ' + ago(m.sent_at),
    body: (
      <div className="ag-drawer">
        <div className="row wrap" style={{ gap: 6 }}><Badge tone={STATUS[m.status]?.tone || 'gray'}>{STATUS[m.status]?.label || m.status}</Badge><Badge tone="gray" nodot>{KIND_LABEL[m.kind] || m.kind}</Badge></div>
        <div className="ag-bubble">{m.text}</div>
        {rc ? (
          <div className="drawer-section">
            <h4>Money picked up</h4>
            <div style={{ marginBottom: 8 }}><Money r={rc} /></div>
            <table className="mini-table"><tbody>{rc.lines.filter((l) => l.amount > 0 || l.plate).map((l) => (
              <tr key={l.id}>
                <td>{l.plate ? <button className="plate-chip" onClick={() => { closeAll(); openVehicle(l.plate); }}>{l.plate}</button> : <span className="faint">no truck</span>}</td>
                <td>{isIncome(rc) ? 'Money in' : l.type}</td>
                <td className="small">{l.description}</td>
                <td className="nowrap" style={{ textAlign: 'right' }}><b>{(l.currency || '?') + ' ' + Math.round(l.amount).toLocaleString('en-US')}</b></td>
              </tr>
            ))}</tbody></table>
            <div className="row wrap" style={{ gap: 8, marginTop: 10 }}>
              <Btn icon={rc.source === 'pdf' ? 'file' : 'receipt'} onClick={() => { closeAll(); openReview(rc.id); }}>{rc.checked ? 'Open the expense' : 'Check and save it'}{rc.source === 'pdf' && rc.files.length ? ' (with the PDF)' : ''}</Btn>
            </div>
          </div>
        ) : null}
        {isSupabase ? <OriginalPart id={m.id} onDone={() => { closeAll(); void reload().then(() => refreshWorkspace()).catch(() => undefined); }} /> : null}
        {m.note ? <div className="drawer-section"><h4>What the agent did</h4><div className="small">{m.note}</div></div> : null}
        <div className="drawer-section small faint">The bot answers only in the groups ticked under WhatsApp bot replies; every other group is only read.</div>
        {m.records?.length ? <div className="drawer-section"><h4>Records</h4><table className="mini-table"><tbody>{m.records.map((r) => <tr key={r.id}><td>{REC_LABEL[r.type]}</td><td><button className="plate-chip" onClick={() => openRecord(r)}>{r.id}</button></td></tr>)}</tbody></table></div> : null}
        {m.plates?.length ? <div className="drawer-section"><h4>Trucks</h4><Plates list={m.plates} /></div> : null}
        {!DONE.includes(m.status) ? (
          <div className="drawer-section">
            <h4>Record it by hand</h4>
            <div className="row wrap" style={{ gap: 8 }}>
              <Btn icon="wrench" onClick={() => act(m, 'breakdown')}>Breakdown</Btn>
              <Btn icon="check" onClick={() => act(m, 'fixed')}>Back on road</Btn>
              <Btn icon="clipboard" onClick={() => act(m, 'job')}>Job card</Btn>
              <Btn icon="alert" onClick={() => act(m, 'accident')}>Accident</Btn>
              {m.status !== 'dismissed' ? <Btn icon="x" onClick={() => act(m, 'dismiss')}>Dismiss</Btn> : null}
            </div>
          </div>
        ) : null}
      </div>
    ),
  }); };

  if (groups === null) return <><PageHead title="WhatsApp groups" /><div className="page-loading" aria-label="Loading" /></>;

  const shown = only ? groups.filter((g) => only.includes(g.jid)) : groups;
  const marked = shown.filter((g) => g.marked);
  const byGroup: Record<string, number> = {};
  msgs.forEach((m) => { byGroup[m.group_jid] = (byGroup[m.group_jid] || 0) + 1; });
  const week = Date.now() - 7 * 864e5;
  const recent = msgs.filter((m) => Date.parse(m.sent_at) >= week);
  const recCount = recent.reduce((a, m) => a + (DONE.includes(m.status) ? m.records.length : 0), 0);
  const reviewN = msgs.filter((m) => m.status === 'review').length;
  const sorted = [...shown].sort((a, b) => Number(b.marked) - Number(a.marked) || a.name.localeCompare(b.name));

  return (
    <>
      <PageHead title="WhatsApp groups"
        sub={<>Mark the groups the group agent reads. Only marked groups are read; it turns breakdowns, back-on-road news, repairs and accidents into records in FCL Fleet.</>}
        actions={<>
          {isSupabase ? <Btn icon="file" onClick={reread} disabled={busy === 'reread'}>{busy === 'reread' ? 'Re-reading PDFs…' : 'Re-read old PDFs'}</Btn> : null}
          <Btn icon="refresh" onClick={() => syncWhapi(false)} disabled={busy === 'whapi'}>{busy === 'whapi' ? 'Asking Whapi…' : 'Refresh groups'}</Btn>
        </>} />

      {!isSupabase ? <div className="wg-warn"><Icon name="info" size={16} /><span><b>Demo mode (no database).</b> Marks and the records the agent makes are saved in this browser only. While FCL Fleet is open, it checks the marked groups for new messages every minute.</span></div> : null}
      {dbError ? <div className="wg-warn"><Icon name="alert" size={16} /><span><b>WhatsApp groups could not be loaded.</b> Please try again later. ({dbError})</span></div> : null}
      {apiError ? <div className="wg-warn"><Icon name="alert" size={16} /><span><b>Could not reach Whapi:</b> {apiError}. The groups below are the ones saved earlier; marking still works.</span></div> : null}

      <Kpis items={[
        { label: 'Marked groups', value: num(marked.length), icon: 'whatsapp', tone: 'green', sub: 'of ' + num(shown.length) + (only ? ' allowed' : ' on the channel') },
        { label: 'Messages read', value: num(recent.length), icon: 'message', tone: 'blue', sub: 'last 7 days, from marked groups' },
        { label: 'Records made', value: num(recCount), icon: 'wrench', tone: 'amber', sub: 'breakdowns, job cards, incidents · 7 days' },
        { label: 'Need a look', value: num(reviewN), icon: 'alert', tone: reviewN ? 'red' : 'gray', sub: 'several trucks, unknown truck or a question', onClick: () => setFilter('review') },
      ]} />

      <div style={{ marginTop: 16 }}>
        <WaBotCard groups={shown} onSaved={() => void reload()} />
      </div>

      {isSupabase ? <OriginalsCard onDone={() => void reload().then(() => refreshWorkspace()).catch(() => undefined)} /> : null}

      <div style={{ marginTop: 16 }}>
        <TableCard<WaGroup & { id: string }> id="wg-groups" title="Groups on the WhatsApp channel" sub={num(marked.length) + ' marked · switch a group on to have the agent read it'}
          rows={sorted.map((g) => ({ ...g, id: g.jid }))} pageSize={12} exportable={false}
          search={['name']} searchPlaceholder="Find a group…"
          filter={{ options: [{ id: 'all', label: 'All groups' }, { id: 'marked', label: 'Marked' }, { id: 'unmarked', label: 'Not marked' }], fn: (g, f) => (f === 'marked' ? g.marked : f === 'unmarked' ? !g.marked : true) }}
          empty={{ icon: 'whatsapp', title: apiError ? 'No groups yet' : 'The channel is in no groups', text: apiError ? 'Set WHAPI_TOKEN on the server, then press Refresh groups.' : 'Add the Fleet Ai number (+44 7752 229541) to the ops groups on WhatsApp, then press Refresh groups.' }}
          columns={[
            { key: 'marked', label: 'Read', sortVal: (g) => Number(g.marked), render: (g) => <span onClick={(e) => e.stopPropagation()}><Switch on={g.marked} onChange={(v) => void toggle(g, v)} label={(g.marked ? 'Stop reading ' : 'Read ') + g.name} /></span> },
            { key: 'name', label: 'Group', render: (g) => <div className="wg-name"><b>{g.name}</b><span className="faint mono">{g.jid}</span></div> },
            { key: 'participants', label: 'Members', align: 'right', render: (g) => (g.participants != null ? num(g.participants) : '—') },
            { key: 'last', label: 'Last message', sortVal: (g) => lastAt[g.jid] || g.last_message_at || '', render: (g) => { const t = lastAt[g.jid] || g.last_message_at; return t ? <span title={date(t, true)}>{ago(t)}</span> : <span className="faint">—</span>; } },
            { key: 'read', label: 'Read by agent', sortVal: (g) => byGroup[g.jid] || 0, render: (g) => (g.marked || byGroup[g.jid] ? <span>{num(byGroup[g.jid] || 0)}{g.last_synced_at ? <em className="faint"> · pulled {ago(g.last_synced_at)}</em> : null}</span> : <span className="faint">—</span>) },
            { key: 'act', label: '', sort: false, render: (g) => (g.marked ? <Btn cls="sm" icon="download" disabled={busy === g.jid} onClick={() => pull(g)}>{busy === g.jid ? 'Reading…' : 'Read recent'}</Btn> : null) },
          ]} />
      </div>

      <div style={{ marginTop: 16 }}>
        <SpendCard only="groups" title="Money picked up from the groups" sub="Approved automatically onto the truck files; what does not look right waits for Finance or ops. Today, this week and this month, per category and truck." />
      </div>

      <Activity msgs={msgs} onOpen={openMsg} picked={picked} />
    </>
  );
}

/* the activity table's filter lives in the table state, so the KPI can set it */
function setFilter(f: string) {
  useStore.setState((s) => ({ tables: { ...s.tables, 'wg-activity': { ...(s.tables['wg-activity'] || { q: '', sort: null, dir: 'asc', page: 1, sel: [] }), filter: f, page: 1 } } }));
  document.getElementById('wg-activity')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function Activity({ msgs, onOpen, picked }: { msgs: WaMessage[]; onOpen: (m: WaMessage) => void; picked: Map<string, Receipt> }) {
  return (
    <div id="wg-activity" style={{ marginTop: 16 }}>
      <TableCard<WaMessage> id="wg-activity" title="What the agent read" sub={num(msgs.length) + ' newest messages from marked groups · click one to read it or record it by hand'}
        rows={msgs} pageSize={15} exportable={false}
        search={['text', 'group_name', 'sender_name', (m) => m.plates.join(' '), (m) => m.records.map((r) => r.id).join(' ')]} searchPlaceholder="Search messages, trucks, record numbers…"
        filter={{ options: [{ id: 'all', label: 'Everything' }, { id: 'money', label: 'Money picked up' }, { id: 'records', label: 'Made a record' }, { id: 'review', label: 'Needs a look' }, { id: 'noted', label: 'Noted' }], fn: (m, f) => (f === 'money' ? picked.has(m.id) : f === 'records' ? DONE.includes(m.status) : f === 'review' ? m.status === 'review' : f === 'noted' ? m.status === 'noted' : true) }}
        onRow={onOpen}
        empty={{ icon: 'whatsapp', title: 'Nothing read yet', text: 'Mark a group, then press Read recent on it, or wait for new messages to arrive through the webhook.' }}
        columns={[
          { key: 'sent_at', label: 'When', render: (m) => <div className="ag-when"><b>{date(m.sent_at, true)}</b><span>{m.group_name}</span></div> },
          { key: 'kind', label: 'About', render: (m) => (m.kind === 'other' ? <span className="faint">—</span> : <Badge tone="gray" nodot>{KIND_LABEL[m.kind] || m.kind}</Badge>) },
          { key: 'plates', label: 'Trucks', sortVal: (m) => m.plates.length, render: (m) => <Plates list={picked.get(m.id) ? [...new Set([...m.plates, ...picked.get(m.id)!.lines.map((l) => l.plate).filter(Boolean)])] : m.plates} /> },
          { key: 'money', label: 'Money', sortVal: (m) => picked.get(m.id)?.lines.reduce((a, l) => a + l.amount, 0) || 0, render: (m) => <Money r={picked.get(m.id)} /> },
          { key: 'status', label: 'Outcome', render: (m) => <div className="wg-out"><Badge tone={STATUS[m.status]?.tone || 'gray'}>{STATUS[m.status]?.label || m.status}</Badge><Records list={m.records} />{m.note && !m.records?.length ? <span className="faint small">{clip(m.note, 70)}</span> : null}<ReplyNote r={m.reply} /></div> },
          { key: 'text', label: 'Message', sort: false, render: (m) => <div className="ag-msg">{m.sender_name ? <b>{m.sender_name}: </b> : null}{clip(tidy(m.text), 180)}</div> },
        ]} />
    </div>
  );
}
