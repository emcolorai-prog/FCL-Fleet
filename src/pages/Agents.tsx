/* WhatsApp agents: rules the client can read and change that pick fuel, money, breakdowns,
   documents, border, police and accident news out of FCL's WhatsApp ops groups, truck by truck. */
import { useMemo, useState, type ReactNode } from 'react';
import { Badge, Btn, Card, Chips, Empty, Icon, Kpis, PageHead, Switch } from '../components/ui';
import { TableCard } from '../components/ui/DataTable';
import { openDrawer } from '../components/overlays/overlayStore';
import { confirm, openForm } from '../components/overlays/Overlays';
import { toast } from '../components/overlays/toast';
import { openVehicle } from '../actions/fleet';
import type { FclRaw } from '../data/types';
import { ago, date, num, time } from '../lib/format';
import { xlsx } from '../lib/xlsx';
import { BUILTIN, fmtVal, loadAgents, runAgents, saveAgents, searchMessages, waMessages, wordsRe, type Agent, type Finding, type WaMsg } from '../lib/waAgents';
import { isFcl, setUi, useStore } from '../store/store';

type Row = Finding & { agents: string[] };
const RANGES = [{ id: '7', label: 'Last 7 days' }, { id: '30', label: 'Last 30 days' }, { id: '90', label: 'Last 90 days' }, { id: 'all', label: 'Everything' }];
const COLORS = ['#2E90FA', '#12B76A', '#F04438', '#7A5AF8', '#F79009', '#06AED4', '#EE46BC', '#667085'];

/** Message text for a table cell: blank lines and padding removed. */
const tidy = (t: string) => t.replace(/[ \t]+\n/g, '\n').replace(/\n{2,}/g, '\n').trim();

/** Message text with the agent's words highlighted. */
function Marked({ text, re, max }: { text: string; re: RegExp | null; max?: number }) {
  const t = max && text.length > max ? text.slice(0, max).trimEnd() + '…' : text;
  if (!re) return <>{t}</>;
  const g = new RegExp(re.source, 'giu');
  const out: ReactNode[] = [];
  let last = 0, k = 0;
  for (const m of t.matchAll(g)) {
    const s = (m.index ?? 0) + m[1].length;
    out.push(t.slice(last, s), <mark key={k++}>{m[2]}</mark>);
    last = s + m[2].length;
  }
  out.push(t.slice(last));
  return <>{out}</>;
}

/** Totals an agent picked out: litres, or money by currency. */
function sums(list: Finding[]) {
  const by: Record<string, number> = {};
  list.forEach((f) => f.vals.forEach((v) => { if (v.unit === 'L' && !v.plate) return; by[v.unit] = (by[v.unit] || 0) + v.n; }));
  return by;
}
const short = (n: number) => (n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'm' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : num(Math.round(n)));
const sumText = (by: Record<string, number>) => {
  const order = ['L', 'TZS', 'TZS?', 'USD', 'ZMW'];
  const parts = order.filter((u) => by[u]).map((u) => (u === 'L' ? short(by[u]) + ' litres' : (u === 'TZS?' ? 'TZS ' : u + ' ') + short(by[u]) + (u === 'TZS?' ? '*' : '')));
  return parts.slice(0, 2).join(' · ');
};

export function Agents() {
  const db = useStore((s) => s.db);
  const F = useStore((s) => s.F);
  const ui = useStore((s) => s.ui);
  const [agents, setAgents] = useState<Agent[]>(() => loadAgents());
  const sel: string = ui.agSel || 'all';
  const range: string = ui.agRange || '30';
  const [q, setQ] = useState('');

  const all = useMemo(() => (F ? runAgents(F, agents) : []), [F, agents]);
  const base = useMemo(() => (F ? waMessages(F) : { msgs: [] as WaMsg[], fleet: new Set<string>() }), [F]);
  if (!isFcl(db) || !F || !base.msgs.length) {
    return <><PageHead title="WhatsApp agents" /><div className="card"><Empty icon="whatsapp" title="No WhatsApp messages loaded" text="The agents read FCL's WhatsApp ops groups from the data file. Load the FCL data to use them." /></div></>;
  }

  const newest = base.msgs[0].t, oldest = base.msgs[base.msgs.length - 1].t;
  const from = range === 'all' ? 0 : newest - Number(range) * 864e5;
  const inRange = all.filter((f) => f.msg.t >= from);
  const groups = [...new Set(base.msgs.map((m) => m.g))];
  const agentOf = (id: string) => agents.find((a) => a.id === id);

  const persist = (list: Agent[]) => { saveAgents(list); setAgents(loadAgents()); };
  const toggle = (a: Agent, on: boolean) => persist(agents.map((x) => (x.id === a.id ? { ...x, on } : x)));

  const edit = (a?: Agent) => {
    const isNew = !a;
    const cur: Agent = a || { id: 'my-' + Date.now().toString(36), name: '', about: '', color: COLORS[agents.length % COLORS.length], words: [], skip: [], needTruck: true, extract: 'none', groups: [], on: true };
    openForm({
      title: isNew ? 'New WhatsApp agent' : 'Edit agent · ' + cur.name, icon: 'whatsapp', size: 'lg',
      intro: <div className="ag-help">Tell the agent which words to look for. A word also finds longer words that start with it, so <b>tyre</b> finds <b>tyres</b>. It reads every message in the groups you choose and lists the ones that match, with the truck and any litres or money it can see.</div>,
      fields: [
        { name: 'name', label: 'Agent name', required: true, value: cur.name, placeholder: 'e.g. Tyre changes' },
        { name: 'about', label: 'What it looks for (shown on the card)', value: cur.about, placeholder: 'e.g. New tyres fitted and punctures' },
        { name: 'words', label: 'Words to pick up (comma separated)', type: 'textarea', full: true, required: true, value: cur.words.join(', '), placeholder: 'tyre, puncture, burst, rim' },
        { name: 'skip', label: 'Ignore messages with these words', full: true, value: cur.skip.join(', '), placeholder: 'optional, e.g. tyre pressure' },
        { name: 'extract', label: 'Pick out', type: 'select', value: cur.extract, options: [{ value: 'none', label: 'Nothing, just list the messages' }, { value: 'litres', label: 'Litres (fuel)' }, { value: 'money', label: 'Money amounts (TZS, USD, Kwacha)' }] },
        { name: 'group', label: 'Read which group', type: 'select', value: cur.groups[0] || '', options: [{ value: '', label: 'All groups' }, ...groups.map((g) => ({ value: g, label: g }))] },
        { name: 'needTruck', label: 'Only messages that name a truck', type: 'checkbox', value: cur.needTruck, text: 'Skip messages without a truck number (e.g. T939EQK)' },
      ],
      submit: isNew ? 'Create agent' : 'Save agent',
      secondary: isNew ? undefined : cur.builtin ? 'Reset to default' : 'Delete agent',
      onSubmit: (d, second) => {
        if (second) {
          if (cur.builtin) { persist(agents.map((x) => (x.id === cur.id ? { ...BUILTIN.find((b) => b.id === cur.id)! } : x))); toast('Agent reset', cur.name + ' is back to its original words', 'info'); return; }
          confirm({ title: 'Delete ' + cur.name + '?', text: 'The agent and its rules are removed. Messages are not changed.', yes: 'Delete', danger: true, onYes: () => { persist(agents.filter((x) => x.id !== cur.id)); setUi({ agSel: 'all' }); toast('Agent deleted', cur.name, 'info'); } });
          return;
        }
        const split = (s: string) => String(s || '').split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
        const next: Agent = { ...cur, name: d.name, about: d.about || split(d.words).slice(0, 4).join(', '), words: split(d.words), skip: split(d.skip), extract: d.extract, groups: d.group ? [d.group] : [], needTruck: !!d.needTruck };
        if (!next.words.length) { toast('Add at least one word', 'The agent needs words to look for', 'error'); return false; }
        const list = isNew ? [...agents, next] : agents.map((x) => (x.id === cur.id ? next : x));
        persist(list);
        const n = runAgents(F, [next]).length;
        setUi({ agSel: next.id });
        toast(isNew ? 'Agent created' : 'Agent saved', next.name + ' found ' + num(n) + ' messages');
      },
    });
  };

  const exp = () => {
    const rows = shown;
    const label = sel === 'all' ? 'All agents' : agentOf(sel)?.name || sel;
    xlsx('WhatsApp - ' + label + '.xlsx', [{
      name: 'Findings', title: 'WHATSAPP AGENT FINDINGS · ' + label.toUpperCase(), sub: RANGES.find((r) => r.id === range)?.label + ' · FCL WhatsApp ops groups up to ' + date(newest),
      cols: [{ label: 'S/No.', width: 6 }, { label: 'Date', width: 17 }, { label: 'Agent', width: 18, align: 'left' }, { label: 'Group', width: 26, align: 'left' }, { label: 'Trucks', width: 22, align: 'left' }, { label: 'Picked out', width: 26, align: 'left' }, { label: 'Message', width: 80, align: 'left' }],
      rows: rows.map((f, i) => [i + 1, date(new Date(f.msg.t).toISOString(), true), f.agents.map((id) => agentOf(id)?.name || id).join(', '), f.msg.g, f.plates.join(', '), f.vals.map((v) => fmtVal(v) + (v.plate ? ' (' + v.plate + ')' : '')).join('; '), f.msg.text.replace(/\s+/g, ' ').slice(0, 900)]),
      note: '* TZS assumed where the message gives no currency · picked out by rule from the message text; check the message before paying or booking · generated by FCL Fleet',
    }]);
    toast('Excel downloaded', num(rows.length) + ' messages');
  };

  const searching = q.trim().length >= 2;
  const hits = searching ? searchMessages(F, q) : [];
  // one row per message, newest first; in the all-agents view a message keeps every agent that picked it up
  const shown: Row[] = (() => {
    if (sel !== 'all') return inRange.filter((f) => f.agent === sel).map((f) => ({ ...f, agents: [f.agent] })).sort((a, b) => b.msg.t - a.msg.t);
    const by = new Map<number, Row>();
    inRange.forEach((f) => {
      const r = by.get(f.msg.i);
      if (!r) { by.set(f.msg.i, { ...f, id: 'm' + f.msg.i, agents: [f.agent], vals: [...f.vals] }); return; }
      r.agents.push(f.agent);
      f.vals.forEach((v) => { if (!r.vals.some((x) => x.raw === v.raw && x.plate === v.plate && x.unit === v.unit)) r.vals.push(v); });
    });
    return [...by.values()].sort((a, b) => b.msg.t - a.msg.t);
  })();
  const sa = sel === 'all' ? null : agentOf(sel);

  // top trucks for the selection
  const truckTop = (() => {
    const by: Record<string, { n: number; vals: Record<string, number> }> = {};
    shown.forEach((f) => {
      f.plates.forEach((p) => { (by[p] ??= { n: 0, vals: {} }).n++; });
      f.vals.forEach((v) => { if (v.plate) { const b = (by[v.plate] ??= { n: 0, vals: {} }); b.vals[v.unit] = (b.vals[v.unit] || 0) + v.n; } });
    });
    return Object.entries(by).sort((a, b) => b[1].n - a[1].n).slice(0, 10);
  })();
  const tmax = Math.max(1, ...truckTop.map(([, b]) => b.n));
  const trucksHit = new Set(inRange.flatMap((f) => f.plates)).size;
  const fuelL = inRange.filter((f) => f.agent === 'fuel').flatMap((f) => f.vals).filter((v) => v.plate).reduce((a, v) => a + v.n, 0);
  const bdN = inRange.filter((f) => f.agent === 'breakdown').length;

  return (
    <>
      <PageHead title="WhatsApp agents"
        sub={<>Agents read FCL's {groups.length} WhatsApp groups and pull out what matters, truck by truck · {num(base.msgs.length)} messages, {date(new Date(oldest).toISOString())} – {date(new Date(newest).toISOString())}</>}
        actions={<><Btn icon="download" onClick={exp}>Export Excel</Btn><Btn icon="plus" cls="primary" onClick={() => edit()}>New agent</Btn></>} />

      <div className="ag-ask">
        <Icon name="search" size={18} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask WhatsApp about a truck or a word — e.g. T939EQK, e-seal, Kasumbalesa, allowance" aria-label="Search WhatsApp messages" />
        {q ? <button className="icon-btn" onClick={() => setQ('')} aria-label="Clear search"><Icon name="x" size={16} /></button> : null}
      </div>

      {searching ? (
        <TableCard<WaMsg & { id: string }> id="ag-search" title={'Messages for “' + q.trim() + '”'} sub={num(hits.length) + ' messages · newest first'}
          rows={hits.map((m) => ({ ...m, id: String(m.i) }))} tools={false} pageSize={15}
          onRow={(m) => openMessage(F, m, null, agents, all)}
          empty={{ icon: 'search', title: 'Nothing found', text: 'Try a truck number like T939EQK, or a shorter word.' }}
          columns={[
            { key: 't', label: 'When', render: (m) => <div className="ag-when"><b>{date(new Date(m.t).toISOString(), true)}</b><span>{ago(new Date(m.t).toISOString())}</span></div> },
            { key: 'g', label: 'Group', render: (m) => <span className="ag-grp">{m.g}</span> },
            { key: 'plates', label: 'Trucks', sortVal: (m) => m.plates.length, render: (m) => <Plates list={m.plates} /> },
            { key: 'text', label: 'Message', sort: false, render: (m) => <div className="ag-msg"><Marked text={tidy(m.text)} re={wordsRe(q.trim().split(/\s+/))} max={220} /></div> },
          ]} />
      ) : (
        <>
          <Kpis items={[
            { label: 'Messages picked up', value: num(new Set(inRange.map((f) => f.msg.i)).size), icon: 'whatsapp', tone: 'green', sub: RANGES.find((r) => r.id === range)?.label.toLowerCase() + ' · ' + agents.filter((a) => a.on).length + ' agents on' },
            { label: 'Trucks mentioned', value: num(trucksHit), icon: 'truck', tone: 'blue', sub: 'of ' + base.fleet.size + ' in the fleet' },
            { label: 'Fuel issued on WhatsApp', value: num(Math.round(fuelL)) + ' L', icon: 'fuel', tone: 'amber', sub: 'litres next to a named truck', onClick: () => setUi({ agSel: 'fuel' }) },
            { label: 'Breakdown messages', value: num(bdN), icon: 'wrench', tone: 'red', sub: 'tyres, mechanics, repairs', onClick: () => setUi({ agSel: 'breakdown' }) },
          ]} />

          <div className="ag-grid">
            {agents.map((a) => {
              const list = all.filter((f) => f.agent === a.id && f.msg.t >= from);
              const tr = new Set(list.flatMap((f) => f.plates)).size;
              const s = sumText(sums(list));
              return (
                <div key={a.id} className={'ag-card' + (sel === a.id ? ' active' : '') + (a.on ? '' : ' off')} style={{ ['--ag' as string]: a.color }}
                  role="button" tabIndex={0} onClick={() => setUi({ agSel: sel === a.id ? 'all' : a.id })} onKeyDown={(e) => e.key === 'Enter' && setUi({ agSel: sel === a.id ? 'all' : a.id })}>
                  <div className="ag-top">
                    <span className="ag-dot" />
                    <b>{a.name}</b>
                    {!a.builtin ? <Badge tone="blue" nodot>Yours</Badge> : null}
                    <span className="grow" />
                    <span onClick={(e) => e.stopPropagation()}><Switch on={a.on} onChange={(v) => toggle(a, v)} label={'Switch ' + a.name + (a.on ? ' off' : ' on')} /></span>
                  </div>
                  <div className="ag-about">{a.about}</div>
                  <div className="ag-num">{a.on ? num(list.length) : '—'}<span>{a.on ? ' messages · ' + tr + ' trucks' : ' switched off'}</span></div>
                  <div className="ag-foot">
                    <span className="ag-sum">{a.on && s ? s : a.words.slice(0, 4).join(', ') + (a.words.length > 4 ? '…' : '')}</span>
                    <button className="ag-edit" onClick={(e) => { e.stopPropagation(); edit(a); }}><Icon name="edit" size={13} />Edit</button>
                  </div>
                </div>
              );
            })}
            <button className="ag-card ag-new" onClick={() => edit()}>
              <Icon name="plus" size={20} />
              <b>New agent</b>
              <span>Pick up anything else from WhatsApp — tyres, parking, a customer's name…</span>
            </button>
          </div>

          <div className="row" style={{ margin: '18px 0 12px', gap: 10, flexWrap: 'wrap' }}>
            <Chips active={range} onPick={(x) => setUi({ agRange: x })} items={RANGES} />
            {sel !== 'all' ? <button className="chip active" onClick={() => setUi({ agSel: 'all' })}>{sa?.name || sel}<Icon name="x" size={12} /></button> : null}
          </div>

          <div className="ag-split">
            <TableCard<Row> id="ag-found" title={sa ? 'What “' + sa.name + '” found' : 'Everything the agents found'}
              sub={num(shown.length) + ' messages · newest first · click one to read it in full'}
              rows={shown} pageSize={12} exportable={false}
              search={[(f) => f.msg.text, (f) => f.plates.join(' '), (f) => f.msg.g]} searchPlaceholder="Filter these messages…"
              onRow={(f) => openMessage(F, f.msg, f, agents, all)}
              empty={{ icon: 'whatsapp', title: 'Nothing in this period', text: 'Pick a longer period, or switch the agent on.' }}
              columns={[
                { key: 'when', label: 'When', sortVal: (f) => f.msg.t, render: (f) => <div className="ag-when"><b>{date(new Date(f.msg.t).toISOString(), true)}</b><span>{f.msg.g}</span></div> },
                ...(sa ? [] : [{ key: 'agent', label: 'Picked up by', sortVal: (f: Row) => f.agents.length, render: (f: Row) => <div className="ag-tags">{f.agents.map((id) => { const a = agentOf(id); return <span key={id} className="ag-tag" style={{ ['--ag' as string]: a?.color }}>{a?.name}</span>; })}</div> }]),
                { key: 'plates', label: 'Trucks', sortVal: (f) => f.plates.length, render: (f) => <Plates list={f.plates} /> },
                { key: 'vals', label: 'Picked out', sortVal: (f) => f.vals.reduce((a, v) => a + v.n, 0), render: (f) => (f.vals.length ? <div className="ag-vals">{f.vals.slice(0, 3).map((v, i) => <span key={i}>{fmtVal(v)}{v.plate && f.plates.length > 1 ? <em> · {v.plate}</em> : null}</span>)}{f.vals.length > 3 ? <span className="faint">+{f.vals.length - 3} more</span> : null}</div> : <span className="faint">—</span>) },
                { key: 'text', label: 'Message', sort: false, render: (f) => <div className="ag-msg"><Marked text={tidy(f.msg.text)} re={wordsRe(f.agents.flatMap((id) => agentOf(id)?.words || []))} max={180} /></div> },
              ]} />
            <Card title={sa ? 'Trucks ' + sa.name.toLowerCase() + ' mentions most' : 'Trucks mentioned most'} sub={RANGES.find((r) => r.id === range)?.label}>
              {truckTop.length ? (
                <div className="ag-top-list">
                  {truckTop.map(([p, b]) => (
                    <button key={p} className="ag-trk" onClick={() => openVehicle(p)}>
                      <span className="mono">{p}</span>
                      <span className="ag-bar"><i style={{ width: (b.n / tmax) * 100 + '%', background: sa?.color }} /></span>
                      <span className="ag-trk-n">{b.n}{sumText(b.vals) ? <em>{sumText(b.vals)}</em> : null}</span>
                    </button>
                  ))}
                </div>
              ) : <Empty sm icon="truck" title="No trucks named" />}
            </Card>
          </div>
          <div className="ag-honest"><Icon name="info" size={15} /><span>Agents are rules, not guesses: they show exactly which words matched, and every figure links back to the message it came from. Amounts marked * had no currency in the message and are assumed TZS. The groups are a copy up to {date(new Date(newest).toISOString())}; new messages come in with each data update. Nothing is sent from here.</span></div>
        </>
      )}
    </>
  );
}

function Plates({ list }: { list: string[] }) {
  if (!list.length) return <span className="faint">—</span>;
  return (
    <div className="ag-plates">
      {list.slice(0, 3).map((p) => <button key={p} className="plate-chip" onClick={(e) => { e.stopPropagation(); openVehicle(p); }}>{p}</button>)}
      {list.length > 3 ? <span className="faint">+{list.length - 3}</span> : null}
    </div>
  );
}

/** One message in full: what each agent picked out, the trucks, and the conversation around it. */
export function openMessage(F: FclRaw, m: WaMsg, f: Finding | null, agents: Agent[], all: Finding[]) {
  const tags = all.filter((x) => x.msg.i === m.i);
  const vals = (f ? [f] : tags).flatMap((x) => x.vals);
  const thread = waMessages(F).msgs.filter((x) => x.g === m.g && Math.abs(x.t - m.t) < 6 * 3600e3).sort((a, b) => a.t - b.t);
  const at = thread.findIndex((x) => x.i === m.i);
  const near = thread.slice(Math.max(0, at - 5), at + 6);
  const iso = new Date(m.t).toISOString();
  openDrawer({
    kicker: 'WhatsApp · ' + m.g, title: date(iso, true), sub: (m.who ? m.who + ' · ' : '') + ago(iso),
    body: (
      <div className="ag-drawer">
        {tags.length ? <div className="row wrap" style={{ gap: 6 }}>{tags.map((t) => { const a = agents.find((x) => x.id === t.agent); return <span key={t.id} className="ag-tag" style={{ ['--ag' as string]: a?.color }}>{a?.name}</span>; })}</div> : null}
        <div className="ag-bubble">{m.text}</div>
        {vals.length ? (
          <div className="drawer-section">
            <h4>Picked out</h4>
            <table className="mini-table"><tbody>{vals.map((v, i) => <tr key={i}><td><b>{fmtVal(v)}</b></td><td className="faint">“{v.raw}”</td><td>{v.plate ? <button className="plate-chip" onClick={() => openVehicle(v.plate!)}>{v.plate}</button> : <span className="faint">truck not clear</span>}</td></tr>)}</tbody></table>
          </div>
        ) : null}
        {m.plates.length ? (
          <div className="drawer-section">
            <h4>Trucks in this message</h4>
            <div className="row wrap" style={{ gap: 6 }}>{m.plates.map((p) => <button key={p} className="plate-chip" onClick={() => openVehicle(p)}>{p}</button>)}</div>
          </div>
        ) : null}
        {near.length > 1 ? (
          <div className="drawer-section">
            <h4>Around it in the group</h4>
            <div className="ag-thread">{near.map((x) => (
              <div key={x.i} className={'ag-line' + (x.i === m.i ? ' me' : '')}>
                <span className="ag-line-t">{time(new Date(x.t).toISOString())}</span>
                <span>{x.text.length > 260 ? x.text.slice(0, 260) + '…' : x.text}</span>
              </div>
            ))}</div>
          </div>
        ) : null}
      </div>
    ),
  });
}
