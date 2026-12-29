/* "Found in the WhatsApp groups": expenses picked up automatically from FCL's four ops groups
   (allowances, border and parking fees, fines, repairs, M-Pesa payments). One click adds a message to
   Receipts & expenses for checking; "Not an expense" hides it for good (in this browser). */
import { useMemo, useState } from 'react';
import { Chips, Empty, Icon, type IconName } from '../components/ui';
import { confirm } from '../components/overlays/Overlays';
import { toast } from '../components/overlays/toast';
import { openVehicle } from '../actions/fleet';
import { TYPES, TYPE_META, normPlate, receiptsNow, saveReceipt, saveReceipts, totalsByCur, useReceipts, type RType, type Receipt } from '../lib/receipts';
import { setDismissed, shortGroup, toReceipt, useDismissed, waExpenses, type WxItem } from '../lib/waExpenses';
import { setUi, useStore } from '../store/store';
import { reviewed } from '../lib/moneyCheck';

const GROUP_COLORS = ['#25D366', '#2E90FA', '#F79009', '#8B5CF6', '#EE46BC', '#06AED4'];
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const when = (t: number) => {
  const d = new Date(t);
  return { day: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Africa/Dar_es_Salaam' }), time: d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dar_es_Salaam' }) };
};
const lineTotal = (x: WxItem) => {
  const t: Record<string, number> = {};
  x.lines.forEach((l) => { const k = l.currency || '?'; t[k] = (t[k] || 0) + l.amount * (l.each && l.plates.length > 1 ? l.plates.length : 1); });
  return Object.entries(t).sort((a, b) => b[1] - a[1]);
};
const curText = (pairs: [string, number][]) => pairs.map(([c, v]) => (c === '?' ? '' : c + ' ') + fmt(v)).join(' · ');

type Tab = 'new' | 'added' | 'hidden';

export function WaInbox({ open }: { open: (id: string) => void }) {
  const F = useStore((s) => s.F);
  const ui = useStore((s) => s.ui);
  const all = useReceipts();
  const dismissed = useDismissed();
  const items = useMemo(() => (F ? waExpenses(F) : []), [F]);
  const [more, setMore] = useState(1);
  const [shown, setShown] = useState<Set<string>>(new Set());

  const tab: Tab = ui.wxTab || 'new';
  const range: string = ui.wxRange || '30';
  const group: string = ui.wxGroup || 'all';
  const type: string = ui.wxType || 'all';
  const q: string = ui.wxQ || '';
  const truckOnly: boolean = ui.wxTruck ?? true;

  const added = useMemo(() => new Map(all.filter((r) => r.wa).map((r) => [r.wa!.id, r] as [string, Receipt])), [all]);
  const newest = items[0]?.msg.t || Date.now();
  const groups = useMemo(() => [...new Set(items.map((x) => x.msg.g))], [items]);
  const gColor = (g: string) => GROUP_COLORS[groups.indexOf(g) % GROUP_COLORS.length];

  const inRange = (x: WxItem) => range === 'all' || x.msg.t >= newest - +range * 864e5;
  const base = items.filter((x) => inRange(x) && (group === 'all' || x.msg.g === group) && (!truckOnly || x.plates.length));
  const stateOf = (x: WxItem): Tab => (added.has(x.id) ? 'added' : dismissed.has(x.id) ? 'hidden' : 'new');
  const counts = { new: 0, added: 0, hidden: 0 } as Record<Tab, number>;
  base.forEach((x) => { counts[stateOf(x)]++; });
  const qq = q.trim().replace(/\s+/g, '').toUpperCase();
  const list = base.filter((x) => stateOf(x) === tab && (type === 'all' || x.lines.some((l) => l.type === type))
    && (!qq || x.plates.some((p) => p.replace(/\s/g, '').includes(qq)) || x.msg.text.toUpperCase().replace(/\s+/g, '').includes(qq)));
  const page = list.slice(0, more * 12);

  /* numbers for the header: everything in range that is not hidden */
  const live = base.filter((x) => stateOf(x) !== 'hidden');
  const flat = live.flatMap((x) => x.lines.flatMap((l) => {
    const ps = l.plates.length ? l.plates : [''];
    const share = l.each ? l.amount : l.amount / ps.length;
    return ps.map((p) => ({ plate: p, type: l.type, cur: l.currency || '?', n: share }));
  }));
  const tot = totalsByCur(flat.map((f) => ({ id: '', type: f.type, plate: f.plate, amount: f.n, currency: f.cur === '?' ? '' : f.cur, litres: 0, description: '', payee: '' })));
  const main = tot[0]?.[0] || 'TZS';
  const reqs = live.filter((x) => x.kind === 'request');
  const paid = reqs.filter((x) => x.paid).length;
  const byTruck = Object.entries(flat.filter((f) => f.plate && f.cur === main).reduce<Record<string, number>>((a, f) => { a[f.plate] = (a[f.plate] || 0) + f.n; return a; }, {})).sort((a, b) => b[1] - a[1]);
  const byType = TYPES.map((t) => [t, flat.filter((f) => f.type === t && f.cur === main).reduce((a, f) => a + f.n, 0)] as const).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const maxT = byTruck[0]?.[1] || 1, maxY = byType[0]?.[1] || 1;

  const add = async (x: WxItem) => {
    const r = toReceipt(x, false);
    await saveReceipt(r);
    open(r.id);
  };
  const addAll = () => {
    const todo = list.filter((x) => x.plates.length && x.lines.every((l) => l.currency));
    if (!todo.length) { toast('Nothing to add', 'Every message shown needs a truck or a currency picked by hand. Open them one by one.', 'info'); return; }
    confirm({
      title: 'Add ' + todo.length + ' expenses from WhatsApp?',
      text: 'Each message becomes an expense on its truck, as the app read it. Those that look right are approved; the rest wait for Finance or ops. Messages without a truck or currency are left for you to open one by one. You can still open and correct any of them later.',
      yes: 'Add ' + todo.length,
      onYes: () => {
        // one by one, so a message posted twice is caught against the one just before it
        const fleet = new Set(useStore.getState().db.vehicles.map((v) => normPlate(v.plate)));
        const out: Receipt[] = [];
        todo.forEach((x) => out.push(reviewed(toReceipt(x, false), fleet, [...receiptsNow(), ...out])));
        const held = out.filter((r) => !r.checked).length;
        void saveReceipts(out).then(() => toast('Added ' + todo.length + ' expenses', held ? held + ' flagged for Finance or ops, under Needs checking' : 'All approved · see Saved receipts below', 'success'));
      },
    });
  };
  const hide = (x: WxItem) => { setDismissed([x.id], true); toast('Hidden', 'Marked as not an expense. Find it under “Not expenses”.', 'info'); };
  const toggle = (id: string) => setShown((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  if (!items.length) return null;
  const last = when(newest);

  return (
    <section className="card wx">
      <div className="wx-head">
        <div className="wx-ic"><Icon name="whatsapp" size={22} /></div>
        <div style={{ minWidth: 0 }}>
          <h3>Found in the WhatsApp groups <span className="wx-auto"><Icon name="sparkles" size={12} />Automatic</span></h3>
          <div className="small muted">Payments, allowances, fees and fines the team wrote in {groups.length} FCL groups, read into expenses per truck and matched to their M-Pesa confirmations. Newest message {last.day}, {last.time}.</div>
        </div>
        <div className="grow" />
        <Chips active={range} onPick={(x) => { setUi({ wxRange: x }); setMore(1); }} items={[{ id: '7', label: '7 days' }, { id: '30', label: '30 days' }, { id: '90', label: '90 days' }, { id: 'all', label: 'All' }]} />
      </div>

      <div className="wx-stats">
        <div><span>Payment requests</span><b>{fmt(reqs.length)}</b><i>{live.length > reqs.length ? fmt(live.length - reqs.length) + ' more M-Pesa payments with no request' : 'each with its trucks and amounts'}</i></div>
        <div><span>Amount asked</span><b>{tot[0] ? (main === '?' ? '' : main + ' ') + fmt(tot[0][1]) : '—'}</b><i>{tot.length > 1 ? 'also ' + curText(tot.slice(1) as [string, number][]) : 'all in one currency'}</i></div>
        <div><span>Payment confirmed</span><b>{fmt(paid)}<small> of {fmt(reqs.length)}</small></b><i>matched to an M-Pesa or bank message</i></div>
        <div><span>Trucks</span><b>{fmt(byTruck.length)}</b><i>with costs in these messages</i></div>
      </div>

      <div className="wx-body">
        <div className="wx-main">
          <div className="wx-bar">
            <div className="wx-tabs" role="tablist">
              {([['new', 'To review'], ['added', 'Added'], ['hidden', 'Not expenses']] as [Tab, string][]).map(([id, label]) => (
                <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => { setUi({ wxTab: id }); setMore(1); }}>{label}<span>{counts[id]}</span></button>
              ))}
            </div>
            <div className="grow" />
            <div className="search-box sm wx-q"><Icon name="search" size={14} /><input className="input sm" value={q} placeholder="Truck or word…" onChange={(e) => { setUi({ wxQ: e.target.value }); setMore(1); }} aria-label="Search messages" />{q ? <button className="icon-btn" aria-label="Clear" onClick={() => setUi({ wxQ: '' })}><Icon name="x" size={12} /></button> : null}</div>
            <select className="input sm" value={group} onChange={(e) => { setUi({ wxGroup: e.target.value }); setMore(1); }} aria-label="Group"><option value="all">All groups</option>{groups.map((g) => <option key={g} value={g}>{shortGroup(g)}</option>)}</select>
            <select className="input sm" value={type} onChange={(e) => { setUi({ wxType: e.target.value }); setMore(1); }} aria-label="Type"><option value="all">All types</option>{TYPES.map((t) => <option key={t}>{t}</option>)}</select>
            <label className="wx-check"><input type="checkbox" checked={truckOnly} onChange={(e) => { setUi({ wxTruck: e.target.checked }); setMore(1); }} />Only with a truck</label>
          </div>

          {tab === 'new' && list.length ? (
            <div className="wx-bulk"><Icon name="info" size={14} /><span>{list.length} messages to review. Open one to check it against the message, or add them all as read.</span><div className="grow" /><button className="btn sm" onClick={addAll}><Icon name="check" size={14} />Add all {list.length}</button></div>
          ) : null}

          {page.length ? (
            <div className="wx-list">
              {page.map((x) => {
                const w = when(x.msg.t);
                const st = stateOf(x);
                const r = added.get(x.id);
                return (
                  <div key={x.id} className={'wx-row' + (st !== 'new' ? ' done' : '')}>
                    <div className="wx-when"><b>{w.day}</b><span>{w.time}</span></div>
                    <div className="wx-mid">
                      <div className="wx-meta">
                        <span className="wx-grp" style={{ ['--gc' as string]: gColor(x.msg.g) }}>{shortGroup(x.msg.g)}</span>
                        {x.msg.who ? <span className="faint xs lm-ell">{x.msg.who}</span> : null}
                        {x.paid ? <span className="wx-paid" title={'Confirmation ' + x.paid.ref + ' · ' + when(x.paid.t).day + ' ' + when(x.paid.t).time}><Icon name="checkCircle" size={12} />Paid · {x.paid.ref}{x.paid.to ? ' · ' + x.paid.to : ''}</span>
                          : x.kind === 'payment' ? <span className="wx-mpesa"><Icon name="smartphone" size={12} />Payment confirmation</span>
                          : <span className="wx-unpaid">No payment confirmation seen</span>}
                      </div>
                      <div className="wx-lines">
                        {x.lines.map((l) => (
                          <div key={l.key} className="wx-line">
                            <span className="rc-tag" style={{ ['--tc' as string]: TYPE_META[l.type].color }}><Icon name={TYPE_META[l.type].icon as IconName} size={11} />{l.type}</span>
                            <span className="wx-lbl lm-ell">{l.label}</span>
                            <span className="wx-pl">{l.plates.slice(0, 3).map((p) => <button key={p} className="plate-chip" onClick={() => openVehicle(p)}>{p}</button>)}{l.plates.length > 3 ? <span className="xs muted">+{l.plates.length - 3}</span> : null}</span>
                            <b className="wx-amt" title={l.guessCur ? 'Currency not written: ' + (l.currency || 'pick one') + ' assumed for this group' : ''}>{l.currency || '?'} {fmt(l.amount)}{l.guessCur ? <sup>*</sup> : null}{l.plates.length > 1 ? <em title={l.each ? "Each truck got this amount" : "Shared equally between " + l.plates.length + " trucks"}>{l.each ? "each truck" : "shared by " + l.plates.length}</em> : null}</b>
                          </div>
                        ))}
                      </div>
                      {shown.has(x.id) ? <div className="ag-bubble wx-msg">{x.msg.text}</div> : null}
                    </div>
                    <div className="wx-act">
                      <div className="wx-total">{curText(lineTotal(x) as [string, number][])}</div>
                      <div className="row" style={{ gap: 6 }}>
                        {st === 'new' ? <>
                          <button className="btn sm primary" onClick={() => void add(x)}><Icon name="plus" size={14} />Add</button>
                          <button className="btn sm ghost" title="Not an expense" aria-label="Not an expense" onClick={() => hide(x)}><Icon name="x" size={14} /></button>
                        </> : st === 'added' && r ? <button className="btn sm" onClick={() => open(r.id)}><Icon name={r.checked ? 'checkCircle' : 'edit'} size={14} />{r.checked ? 'Saved' : 'Check'}</button>
                          : <button className="btn sm" onClick={() => setDismissed([x.id], false)}><Icon name="refresh" size={14} />Restore</button>}
                      </div>
                      <button className="wx-view" onClick={() => toggle(x.id)}><Icon name="message" size={12} />{shown.has(x.id) ? 'Hide message' : 'View message'}</button>
                    </div>
                  </div>
                );
              })}
              {list.length > page.length ? <button className="btn wx-more" onClick={() => setMore(more + 1)}>Show more ({list.length - page.length} left)</button> : null}
            </div>
          ) : (
            <Empty sm icon="whatsapp" title={tab === 'new' ? 'All caught up' : tab === 'added' ? 'Nothing added yet' : 'Nothing hidden'} text={tab === 'new' ? 'No new payment messages for these filters. Try a longer period or All groups.' : tab === 'added' ? 'Messages you add show here, with a link to the saved expense.' : 'Messages marked “not an expense” show here and can be restored.'} />
          )}
        </div>

        <aside className="wx-side">
          <div className="wx-side-h">By truck <span className="xs faint">{main}</span></div>
          {byTruck.slice(0, 8).map(([p, v]) => (
            <button key={p} className={'wx-bar-row' + (qq && p.replace(/\s/g, '') === qq ? ' on' : '')} onClick={() => setUi({ wxQ: qq && p.replace(/\s/g, '') === qq ? '' : p, wxTab: 'new' })} title={'Show messages for ' + p}>
              <span className="mono">{p}</span><i><s style={{ width: (v / maxT) * 100 + '%' }} /></i><b>{fmtShort(v)}</b>
            </button>
          ))}
          {!byTruck.length ? <div className="xs muted">No truck costs in this period.</div> : null}
          <div className="wx-side-h" style={{ marginTop: 16 }}>By type <span className="xs faint">{main}</span></div>
          {byType.slice(0, 8).map(([t, v]) => (
            <button key={t} className={'wx-bar-row' + (type === t ? ' on' : '')} onClick={() => setUi({ wxType: type === t ? 'all' : t })} style={{ ['--tc' as string]: TYPE_META[t as RType].color }}>
              <span>{t}</span><i><s style={{ width: (v / maxY) * 100 + '%', background: TYPE_META[t as RType].color }} /></i><b>{fmtShort(v)}</b>
            </button>
          ))}
          <div className="wx-foot xs muted"><Icon name="lock" size={12} />Read in this browser from FCL's copy of the groups. Photos posted in the groups need the live WhatsApp link.</div>
        </aside>
      </div>
    </section>
  );
}

const fmtShort = (n: number) => (n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : fmt(n));

/** On a truck's file: what the groups say was spent on this truck and is not yet in Receipts & expenses. */
export function useTruckWa(plate: string) {
  const F = useStore((s) => s.F);
  const all = useReceipts();
  const dismissed = useDismissed();
  return useMemo(() => {
    if (!F) return { n: 0, text: '' };
    const have = new Set(all.filter((r) => r.wa).map((r) => r.wa!.id));
    const mine = waExpenses(F).filter((x) => x.plates.includes(plate) && !have.has(x.id) && !dismissed.has(x.id));
    const t: Record<string, number> = {};
    mine.forEach((x) => x.lines.filter((l) => l.plates.includes(plate)).forEach((l) => { const k = l.currency || '?'; t[k] = (t[k] || 0) + (l.each ? l.amount : l.amount / l.plates.length); }));
    return { n: mine.length, text: curText(Object.entries(t).sort((a, b) => b[1] - a[1])) };
  }, [F, all, dismissed, plate]);
}
