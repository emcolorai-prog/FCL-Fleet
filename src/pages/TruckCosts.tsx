/* Truck costs: how much each truck has cost and earned. Finance's trip register (cost lines per
   round trip), FCL's fines & penalties tracker and the breakdown register, per truck and year. */
import { useMemo } from 'react';
import { Badge, Btn, Card, Chips, Empty, Icon, Kpis, PageHead, SrcNote } from '../components/ui';
import { TableCard } from '../components/ui/DataTable';
import { openDrawer, openModal } from '../components/overlays/overlayStore';
import { toast } from '../components/overlays/toast';
import { openVehicle } from '../actions/fleet';
import { FCL_RULE } from '../data/buildFcl';
import type { Breakdown, FclRaw } from '../data/types';
import { date, money, num } from '../lib/format';
import { xlsx } from '../lib/xlsx';
import { COST_KEYS, finTrips, type FinTrip } from '../lib/tickets';
import { isFcl, setUi, useStore } from '../store/store';
import type { Ledger } from '../lib/excel/fclExcel';

export const COST_COL: Record<string, string> = { fuel: '#2E90FA', driver: '#7A5AF8', border: '#F79009', road: '#12B76A', repairs: '#F04438', tyres: '#06AED4', overweight: '#EE46BC', penalty: '#B42318', other: '#98A2B3', unsplit: '#667085' };
const YEARS = ['2026', '2025', '2024', 'all'];
const inYear = (d: string | null | undefined, y: string) => !!d && (y === 'all' || d.startsWith(y));

export interface TruckCost {
  id: string; plate: string; aid: string; owner: string; trips: FinTrip[]; n: number; days: number; rev: number; cost: number; profit: number;
  split: Record<string, number>; missing: number; unbooked: number; finesN: number; finesTzs: number; fines: any[]; bds: Breakdown[]; downH: number;
}

/** Everything spent on and earned by each truck in a year ('all' = every year). */
export function truckCosts(F: FclRaw, breakdowns: Breakdown[], owners: Record<string, string>, year: string): TruckCost[] {
  const by: Record<string, TruckCost> = {};
  const reg: Record<string, string> = {}; F.assets.forEach((a: any) => { reg[String(a.id)] = a.reg; });
  const get = (aid: string, plate: string) => (by[plate] ??= { id: plate, plate, aid, owner: owners[plate] || '', trips: [], n: 0, days: 0, rev: 0, cost: 0, profit: 0, split: Object.fromEntries(COST_KEYS.map(([k]) => [k, 0])), missing: 0, unbooked: 0, finesN: 0, finesTzs: 0, fines: [], bds: [], downH: 0 });
  finTrips(F).filter((x) => inYear(x.end || x.start, year) && x.plate !== '—').forEach((x) => {
    const r = get(x.truck, x.plate);
    r.trips.push(x); r.n++; r.days += x.days || 0; r.rev += x.rev;
    if (x.cost > 0) { r.cost += x.cost; r.profit += x.profit; COST_KEYS.forEach(([k]) => { r.split[k] += x.split[k] || 0; }); } else r.unbooked++;
    if (x.linesMissing) r.missing++;
  });
  (F.fines || []).filter((f: any) => inYear(f.date, year)).forEach((f: any) => {
    const plate = reg[String(f.truck)] || f.reg; if (!plate) return;
    const r = get(String(f.truck), plate); r.finesN++; r.finesTzs += f.tzs || 0; r.fines.push(f);
  });
  breakdowns.filter((b) => inYear(b.reported, year)).forEach((b) => {
    const r = by[b.plate]; if (!r) return; r.bds.push(b); r.downH += b.downH || 0;
  });
  return Object.values(by).sort((a, b) => b.cost - a.cost);
}

const otherOf = (r: { split: Record<string, number> }) => ['driver', 'overweight', 'penalty', 'other', 'unsplit'].reduce((a, k) => a + (r.split[k] || 0), 0);

export function TruckCosts() {
  const db = useStore((s) => s.db);
  const F = useStore((s) => s.F);
  const yr = useStore((s) => s.ui.tcYear) || '2026';
  const owners = useMemo(() => Object.fromEntries(db.vehicles.map((v) => [v.plate, v.owner || ''])), [db.vehicles]);
  const rows = useMemo(() => (F ? truckCosts(F, db.breakdowns || [], owners, yr) : []), [F, db.breakdowns, owners, yr]);
  if (!isFcl(db) || !F) return <><PageHead section="Money" title="Truck costs" /><div className="card"><Empty icon="receipt" title="No Finance data loaded" /></div></>;

  const costed = rows.filter((r) => r.cost > 0);
  const tot = (k: keyof TruckCost) => rows.reduce((a, r) => a + (r[k] as number), 0);
  const cost = tot('cost');
  // revenue of the trips that have costs, so the two figures compare like with like
  const rev = rows.reduce((a, r) => a + r.trips.filter((x) => x.cost > 0).reduce((s, x) => s + x.rev, 0), 0);
  const maint = rows.reduce((a, r) => a + r.split.repairs + r.split.tyres, 0);
  const missing = tot('missing'), unbooked = tot('unbooked');
  const top = costed.slice(0, 12);
  const mx = Math.max(1, ...top.map((r) => r.cost));
  const label = yr === 'all' ? 'all years' : yr;

  const exp = () => {
    xlsx('Truck Costs - ' + label + '.xlsx', [{
      name: 'Truck costs', title: 'COST PER TRUCK - ' + label.toUpperCase(), sub: 'Finance trip register (cost lines per round trip) · fines from the fines tracker in TZS · currency of Finance figures not stated (indicates USD)',
      cols: [{ label: 'S/No.', width: 6 }, { label: 'Truck No.', width: 12 }, { label: 'Owner', width: 18, align: 'left' }, { label: 'Round trips', width: 9 }, { label: 'Trip days', width: 9 }, { label: 'Revenue', width: 12 }, ...COST_KEYS.map(([, l]) => ({ label: l, width: 11 })), { label: 'Total cost', width: 12 }, { label: 'Cost per trip', width: 11 }, { label: 'Core profit', width: 12 }, { label: 'Margin %', width: 9 }, { label: 'Fines (TZS)', width: 13 }, { label: 'Breakdowns', width: 10 }, { label: 'Downtime (h)', width: 10 }],
      rows: rows.map((r, i) => [i + 1, r.plate, r.owner, r.n, r.days, Math.round(r.rev), ...COST_KEYS.map(([k]) => Math.round(r.split[k])), Math.round(r.cost), r.n - r.unbooked ? Math.round(r.cost / (r.n - r.unbooked)) : null, Math.round(r.profit), r.cost ? Math.round((r.profit / (r.profit + r.cost)) * 100) : null, Math.round(r.finesTzs), r.bds.length, Math.round(r.downH)]),
      total: ['', 'TOTAL', '', tot('n'), tot('days'), Math.round(tot('rev')), ...COST_KEYS.map(([k]) => Math.round(rows.reduce((a, r) => a + r.split[k], 0))), Math.round(cost), '', Math.round(tot('profit')), '', Math.round(tot('finesTzs')), rows.reduce((a, r) => a + r.bds.length, 0), Math.round(tot('downH'))],
      note: 'Not itemised = trips whose cost lines did not come across from Finance\'s workbook (total = revenue − core profit) · Finance last import ' + date(F.meta.financeLastImport) + ' · generated by FCL Fleet',
    }]);
    toast('Excel report downloaded', rows.length + ' trucks');
  };
  const compare = (ids: string[]) => {
    const pick = rows.filter((r) => ids.includes(r.id)).slice(0, 4);
    if (pick.length < 2) { toast('Pick two to four trucks', 'Tick the trucks you want to compare', 'info'); return; }
    openModal({ title: 'Compare trucks · ' + label, size: 'lg', icon: 'receipt', body: <Compare rows={pick} /> });
  };

  return (
    <>
      <PageHead section="Money" title="Truck costs" sub="What each truck has cost and earned · Finance trip register, fines tracker and breakdowns"
        actions={<><Btn icon="download" cls="primary" onClick={exp}>Export Excel</Btn></>} />
      <div className="row" style={{ marginBottom: 14, gap: 10 }}>
        <Chips active={yr} onPick={(x) => setUi({ tcYear: x })} items={YEARS.map((y) => ({ id: y, label: y === 'all' ? 'All years' : y }))} />
      </div>
      <Kpis items={[
        { label: 'Spent on trucks', value: money(cost, 'k'), icon: 'receipt', tone: 'amber', sub: costed.length + ' trucks · ' + money(costed.length ? cost / costed.length : 0, 'k') + ' each on average' },
        { label: 'Earned by these trips', value: money(rev, 'k'), icon: 'dollar', tone: 'green', sub: rev ? Math.round(((rev - cost) / rev) * 100) + '% left after trip costs' : '' },
        { label: 'Repairs & tyres', value: money(maint, 'k'), icon: 'wrench', tone: 'red', sub: cost ? Math.round((maint / cost) * 100) + '% of truck spend' : '' },
        { label: 'Most spent on', value: costed[0]?.plate || '—', icon: 'truck', tone: 'purple', sub: costed[0] ? money(costed[0].cost, 'k') + ' · ' + costed[0].n + ' trips' : '' },
        { label: 'Fines & penalties', value: 'TZS ' + num(Math.round(tot('finesTzs') / 1000)) + 'k', icon: 'alert', tone: 'gray', sub: tot('finesN') + ' incidents · fines tracker' },
      ]} />
      {missing || unbooked ? (
        <div className="tc-flag"><Icon name="info" size={16} /><div>
          {missing ? <><b>{missing} trips</b> in {label} have no cost lines in the export — Finance's workbook has their profit, so the total is shown as <b>Not itemised</b>. </> : null}
          {unbooked ? <><b>{unbooked} trips</b> have revenue but no costs at all yet and are left out of the cost totals. </> : null}
          Ask FCL Finance to re-send these rows of the Fleet_Operations workbook (Trip_Entry).
        </div></div>
      ) : null}
      <div className="grid g-main" style={{ marginBottom: 16 }}>
        <Card title="Who costs the most" sub={'Top ' + top.length + ' trucks by trip costs · ' + label + ' · click a truck for its breakdown'}>
          {top.length ? top.map((r) => (
            <div key={r.id} className="tc-rank" role="button" tabIndex={0} onClick={() => openTruckCost(r, label)} onKeyDown={(e) => { if (e.key === 'Enter') openTruckCost(r, label); }}>
              <span className="mono strong">{r.plate}</span>
              <span className="tc-stack" style={{ width: (r.cost / mx) * 100 + '%' }}>{COST_KEYS.filter(([k]) => r.split[k] > 0).map(([k, l]) => <i key={k} style={{ flex: r.split[k], background: COST_COL[k] }} title={l + ': ' + money(r.split[k])} />)}</span>
              <span className="num strong">{money(r.cost, 'k')}</span>
            </div>
          )) : <Empty icon="receipt" title={'No costed trips in ' + label} sm />}
          <div className="tk-costleg" style={{ marginTop: 12 }}>{COST_KEYS.map(([k, l]) => <span key={k}><i style={{ background: COST_COL[k] }} />{l}</span>)}</div>
        </Card>
        <Card title="Where the money goes" sub={'All trucks · ' + label}>
          {COST_KEYS.filter(([k]) => rows.some((r) => r.split[k] > 0)).map(([k, l]) => { const v = rows.reduce((a, r) => a + r.split[k], 0); return (
            <div key={k} className="hbar" style={{ gridTemplateColumns: '110px minmax(0,1fr) 96px' }}>
              <span className="small strong">{l}</span>
              <div className="track"><span style={{ width: (v / Math.max(1, cost)) * 100 + '%', background: COST_COL[k] }} /></div>
              <span className="right num small"><b>{money(v, 'k')}</b> <span className="muted">{cost ? Math.round((v / cost) * 100) : 0}%</span></span>
            </div>
          ); })}
        </Card>
      </div>
      <TableCard id="tc-trucks" rows={rows} pageSize={15} exportable={false} title="Cost per truck" sub="Tick two to four trucks and press Compare · click a row for the trip-by-trip breakdown"
        search={['plate', 'owner']} searchPlaceholder="Find a truck…" defaultSort="cost" defaultDir="desc" onRow={(r) => openTruckCost(r, label)}
        bulk={[{ label: 'Compare', icon: 'layers', on: compare }]}
        columns={[
          { key: 'plate', label: 'Truck', render: (r) => <><div className="mono strong">{r.plate}</div><div className="cell-sub">{r.owner || '—'}</div></> },
          { key: 'n', label: 'Trips', align: 'right', render: (r) => <>{r.n}{r.missing ? <div className="cell-sub" title="Trips whose cost lines did not come across">{r.missing} not itemised</div> : null}</> },
          { key: 'rev', label: 'Revenue', align: 'right', render: (r) => money(r.rev) },
          { key: 'fuel', label: 'Fuel', align: 'right', sortVal: (r) => r.split.fuel, render: (r) => money(r.split.fuel) },
          { key: 'border', label: 'Border', align: 'right', sortVal: (r) => r.split.border, render: (r) => money(r.split.border) },
          { key: 'road', label: 'Road', align: 'right', sortVal: (r) => r.split.road, render: (r) => money(r.split.road) },
          { key: 'maint', label: 'Repairs & tyres', align: 'right', sortVal: (r) => r.split.repairs + r.split.tyres, render: (r) => <span className={r.split.repairs + r.split.tyres > 1000 ? 'tx-red strong' : ''}>{money(r.split.repairs + r.split.tyres)}</span> },
          { key: 'oth', label: 'Driver & other', align: 'right', sortVal: otherOf, render: (r) => money(otherOf(r)) },
          { key: 'cost', label: 'Total cost', align: 'right', render: (r) => <><div className="strong">{money(r.cost)}</div><div className="cell-sub">{r.n - r.unbooked ? money(r.cost / (r.n - r.unbooked)) + ' / trip' : '—'}</div></> },
          { key: 'profit', label: 'Profit', align: 'right', render: (r) => (r.cost > 0 ? <><div className={'strong ' + (r.profit < 0 ? 'tx-red' : 'tx-green')}>{money(r.profit)}</div><div className="cell-sub">{Math.round((r.profit / (r.profit + r.cost)) * 100)}%</div></> : <span className="muted">—</span>) },
          { key: 'finesTzs', label: 'Fines (TZS)', align: 'right', render: (r) => (r.finesN ? <><div>{num(r.finesTzs)}</div><div className="cell-sub">{r.finesN} incidents</div></> : <span className="muted">—</span>) },
          { key: 'bdN', label: 'Breakdowns', align: 'right', sortVal: (r) => r.bds.length, render: (r) => (r.bds.length ? <><div>{r.bds.length}</div><div className="cell-sub">{Math.round(r.downH / 24)} d down</div></> : <span className="muted">—</span>) },
        ]} />
      <OtherLedgers F={F} />
      <div style={{ marginTop: 14 }}><SrcNote>{F.meta.currencyNote}{F.tripCosts ? ' Click a truck for its line-by-line trip cost ledger (TZS, from the truck trip cost workbooks).' : ''} Fines are in TZS from FCL's fines & penalties tracker. Trips are counted in the year they ended. FCL rule for a round trip: target {FCL_RULE.target} days, allowed {FCL_RULE.allowed}.</SrcNote></div>
    </>
  );
}

/* ---------- side-by-side comparison ---------- */
function Compare({ rows }: { rows: TruckCost[] }) {
  const lines: [string, (r: TruckCost) => number, (n: number) => string, 'low' | 'high' | ''][] = [
    ['Round trips', (r) => r.n, (n) => String(n), ''],
    ['Revenue', (r) => r.rev, (n) => money(n), 'high'],
    ['Total trip cost', (r) => r.cost, (n) => money(n), 'low'],
    ['Cost per trip', (r) => (r.n - r.unbooked ? r.cost / (r.n - r.unbooked) : 0), (n) => money(n), 'low'],
    ...COST_KEYS.filter(([k]) => rows.some((r) => r.split[k] > 0)).map(([k, l]) => ['  ' + l, (r: TruckCost) => r.split[k], (n: number) => money(n), 'low'] as [string, (r: TruckCost) => number, (n: number) => string, 'low']),
    ['Core profit', (r) => r.profit, (n) => money(n), 'high'],
    ['Average trip days', (r) => (r.n ? r.days / r.n : 0), (n) => (n ? Math.round(n) + ' d' : '—'), 'low'],
    ['Fines (TZS)', (r) => r.finesTzs, (n) => num(n), 'low'],
    ['Breakdowns', (r) => r.bds.length, (n) => String(n), 'low'],
    ['Downtime', (r) => r.downH, (n) => Math.round(n / 24) + ' d', 'low'],
  ];
  return (
    <div className="tbl-wrap"><table className="tbl compact tc-cmp">
      <thead><tr><th />{rows.map((r) => <th key={r.id} className="r mono">{r.plate}</th>)}</tr></thead>
      <tbody>{lines.map(([l, f, fmt, better]) => {
        const vals = rows.map(f); const best = better === 'low' ? Math.min(...vals) : Math.max(...vals); const worst = better === 'low' ? Math.max(...vals) : Math.min(...vals);
        return <tr key={l}><td className={l.startsWith('  ') ? 'muted' : 'strong'}>{l.trim()}</td>{vals.map((v, i) => <td key={i} className={'r ' + (better && vals.length > 1 && best !== worst ? (v === best ? 'tx-green strong' : v === worst ? 'tx-red strong' : '') : '')}>{fmt(v)}</td>)}</tr>;
      })}</tbody>
    </table><div className="cell-sub" style={{ marginTop: 8 }}>Green = best of the trucks compared, red = worst.</div></div>
  );
}

/* ---------- the truck's trip cost ledgers (Excel: 02 FCL / KHL Truck Trip Cost), line by line ---------- */
function Ledgers({ plate }: { plate: string }) {
  const ls = ((useStore.getState().F?.tripCosts || []) as Ledger[]).filter((l) => l.plate === plate);
  if (!ls.length) return null;
  const trips = ls.flatMap((l) => l.trips.map((t) => ({ l, t }))).sort((a, b) => ((a.t.from || '') < (b.t.from || '') ? 1 : -1));
  const books = [...new Set(ls.map((l) => l.book))].join(' and ');
  return (
    <div className="drawer-section" style={{ marginTop: 16 }}>
      <h4>Trip cost ledger · {trips.length} trips{ls.some((l) => l.kind === 'local') ? ' (local trips included)' : ''}</h4>
      <div className="cell-sub" style={{ marginBottom: 8 }}>Every line as typed in the {books} truck trip cost workbook{ls.length > 1 ? 's' : ''}, in TZS. Open a trip for its lines.</div>
      {trips.map(({ l, t }) => {
        const rep = t.repairs.reduce((a, x) => a + (x[2] || 0), 0);
        const litres = t.fuel.reduce((a, x) => a + x[1], 0);
        const L = t.local;
        const tz = (v: number | null | undefined) => (v != null ? 'TZS ' + num(Math.round(v)) : '—');
        const extra = t.extra || [];
        return (
          <details key={l.book + l.sheet + t.no} className="tc-ledger" style={{ borderTop: '1px solid var(--border)', padding: '6px 0' }}>
            <summary className="small" style={{ cursor: 'pointer' }}>
              <b>{(ls.length > 1 ? l.sheet + ' · ' : '') + (L ? 'Local trip ' : 'Trip ') + t.no}</b>{L ? <span> · {[L.client, L.dest].filter(Boolean).join(' → ')}</span> : null} <span className="muted">· {sd(t.from)} → {sd(t.to)} · {t.lines.length + t.repairs.length} lines</span> · <b>TZS {t.total != null ? num(Math.round(t.total)) : '—'}</b>
              {rep ? <span className="muted"> · repairs TZS {num(Math.round(rep))}</span> : null}{litres ? <span className="muted"> · {num(Math.round(litres))} L fuel</span> : null}{t.rate ? <span className="muted"> · rate {num(t.rate)}</span> : null}
            </summary>
            {L ? (
              <div className="small" style={{ margin: '6px 0', display: 'flex', flexWrap: 'wrap', gap: '4px 16px' }}>
                <span><span className="muted">Cargo</span> {L.cargo || '—'}</span>
                <span><span className="muted">Trailer</span> {L.trailer || '—'}</span>
                <span><span className="muted">Loaded</span> {sd(L.loaded)} <span className="muted">· offloaded</span> {sd(L.offloaded)}</span>
                <span><span className="muted">Sale</span> {tz(L.saleOut)} <span className="muted">+ VAT</span> {tz(L.vatOut)} <span className="muted">=</span> {tz(L.totalOut)}</span>
                {L.totalIn ? <span><span className="muted">Return load</span> {tz(L.totalIn)}</span> : null}
                <span><span className="muted">Trip cost</span> {tz(L.cost)} <span className="muted">· repairs</span> {tz(L.repairs)}</span>
                <span><span className="muted">GP</span> <b style={{ color: (L.gp || 0) < 0 ? 'var(--red)' : 'var(--green)' }}>{tz(L.gp)}</b></span>
                <span><span className="muted">Status</span> {[L.status, L.payment].filter(Boolean).join(' · ') || '—'}</span>
              </div>
            ) : null}
            <div className="tbl-wrap" style={{ marginTop: 6 }}><table className="tbl compact">
              <thead><tr><th>Date</th><th>Details</th><th>Group</th><th className="r">TZS</th></tr></thead>
              <tbody>{[...t.lines, ...t.repairs].map((x, i) => <tr key={i}><td style={{ whiteSpace: 'nowrap' }}>{sd(x[0])}</td><td>{x[1]}</td><td className="muted small">{x[3] || ''}</td><td className="r">{x[2] != null ? num(Math.round(x[2])) : '—'}</td></tr>)}</tbody>
            </table></div>
            {extra.length ? (
              <>
                <div className="cell-sub" style={{ margin: '8px 0 4px' }}>Also written under this trip, below its totals (not counted in them): TZS {num(Math.round(extra.reduce((a, x) => a + (x[2] || 0), 0)))}</div>
                <div className="tbl-wrap"><table className="tbl compact">
                  <tbody>{extra.map((x, i) => <tr key={i}><td style={{ whiteSpace: 'nowrap' }}>{sd(x[0])}</td><td>{x[1]}</td><td className="muted small">{x[3] || ''}</td><td className="r">{x[2] != null ? num(Math.round(x[2])) : '—'}</td></tr>)}</tbody>
                </table></div>
              </>
            ) : null}
          </details>
        );
      })}
    </div>
  );
}

/* ---------- ledgers of trucks that are not in the fleet list (older KHL trucks, sold or written off) ---------- */
function OtherLedgers({ F }: { F: FclRaw }) {
  const rows = useMemo(() => {
    const have = new Set(F.assets.map((a: any) => String(a.reg || '').replace(/\s+/g, '')));
    const by = new Map<string, Ledger[]>();
    ((F.tripCosts || []) as Ledger[]).filter((l) => !have.has(l.plate.replace(/\s+/g, ''))).forEach((l) => by.set(l.plate, [...(by.get(l.plate) || []), l]));
    return [...by].map(([plate, ls]) => {
      const trips = ls.flatMap((l) => l.trips);
      const ds = trips.flatMap((t) => [t.from, t.to]).filter((d): d is string => !!d).sort();
      const local = trips.filter((t) => t.local);
      return { plate, ls, n: trips.length, local: local.length, gp: local.reduce((a, t) => a + (t.local!.gp || 0), 0), cost: trips.reduce((a, t) => a + (t.total || 0) + (t.repairsTotal || 0), 0), from: ds[0], to: ds[ds.length - 1] };
    }).sort((a, b) => ((a.to || '') < (b.to || '') ? 1 : -1));
  }, [F]);
  if (!rows.length) return null;
  const open = (r: (typeof rows)[number]) => openDrawer({ wide: true, kicker: 'Trip cost ledger', title: r.plate, sub: 'Not in the fleet list · ' + r.ls.map((l) => l.book + ' "' + l.sheet + '"').join(', '), body: <Ledgers plate={r.plate} /> });
  return (
    <Card title="Cost ledgers of trucks not in the fleet" sub="Truck sheets in the trip cost workbooks for trucks the app does not list (older trucks; WO = written off) · TZS · click for the ledger" style={{ marginTop: 14 }}>
      <div className="tbl-wrap"><table className="tbl compact">
        <thead><tr><th>Truck</th><th>Sheets</th><th className="r">Trips</th><th>Period</th><th className="r">Costs + repairs (TZS)</th><th className="r">Local trips GP (TZS)</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.plate} className="clickable" style={{ cursor: 'pointer' }} onClick={() => open(r)}>
            <td className="mono strong">{r.plate}</td>
            <td className="small">{r.ls.map((l) => l.sheet).join(' · ')}</td>
            <td className="r">{r.n}{r.local ? <div className="cell-sub">{r.local} local</div> : null}</td>
            <td className="small" style={{ whiteSpace: 'nowrap' }}>{sd(r.from)} → {sd(r.to)}</td>
            <td className="r">{num(Math.round(r.cost))}</td>
            <td className="r">{r.local ? <b className={r.gp < 0 ? 'tx-red' : 'tx-green'}>{num(Math.round(r.gp))}</b> : <span className="muted">—</span>}</td>
          </tr>
        ))}</tbody>
      </table></div>
    </Card>
  );
}

/* ---------- one truck ---------- */
/** Short trip date for tight tables: 13 Jun '26. */
const sd = (d: string | null | undefined) => (d ? date(d).replace(/ 20(\d\d)$/, " '$1") : "—");

export function openTruckCost(r: TruckCost, label: string) {
  const tot = r.cost || 1;
  openDrawer({ wide: true, kicker: 'Truck costs · ' + label, title: r.plate, sub: (r.owner || 'FCL') + ' · ' + r.n + ' round trips · ' + r.bds.length + ' breakdowns · ' + r.finesN + ' fines',
    body: (
      <>
        <div className="tk-tiles">
          <div className="tk-tile"><div className="k">Total trip cost</div><div className="v">{money(r.cost)}</div><div className="cell-sub">{r.n - r.unbooked ? money(r.cost / (r.n - r.unbooked)) + ' per trip' : '—'}</div></div>
          <div className="tk-tile"><div className="k">Revenue</div><div className="v">{money(r.rev)}</div><div className="cell-sub">{r.n} trips</div></div>
          <div className="tk-tile"><div className="k">Core profit</div><div className="v" style={{ color: r.profit < 0 ? 'var(--red)' : 'var(--green)' }}>{money(r.profit)}</div><div className="cell-sub">{r.cost ? Math.round((r.profit / (r.profit + r.cost)) * 100) + '% margin' : '—'}</div></div>
          <div className="tk-tile"><div className="k">Repairs & tyres</div><div className="v">{money(r.split.repairs + r.split.tyres)}</div><div className="cell-sub">{Math.round(((r.split.repairs + r.split.tyres) / tot) * 100)}% of spend</div></div>
        </div>
        <Card title="Where this truck's money went">
          <div className="tk-costbar">{COST_KEYS.filter(([k]) => r.split[k] > 0).map(([k, l]) => <span key={k} style={{ width: (r.split[k] / tot) * 100 + '%', background: COST_COL[k] }} title={l + ': ' + money(r.split[k])} />)}</div>
          <div className="tk-costleg">{COST_KEYS.filter(([k]) => r.split[k] > 0).map(([k, l]) => <span key={k}><i style={{ background: COST_COL[k] }} />{l} <b>{money(r.split[k], 'k')}</b> <span className="muted">{Math.round((r.split[k] / tot) * 100)}%</span></span>)}</div>
        </Card>
        <div className="drawer-section" style={{ marginTop: 16 }}>
          <h4>Trip by trip</h4>
          <div className="tbl-wrap"><table className="tbl compact">
            <thead><tr><th>Trip</th><th>Destination</th><th className="r">Days</th><th className="r">Revenue</th><th className="r">Fuel</th><th className="r">Border</th><th className="r">Repairs & tyres</th><th className="r">Total cost</th><th className="r">Profit</th></tr></thead>
            <tbody>{r.trips.slice().sort((a, b) => ((a.end || '') < (b.end || '') ? 1 : -1)).map((x) => (
              <tr key={x.id}><td style={{ whiteSpace: 'nowrap' }}>{sd(x.start)} → {sd(x.end)}</td><td><div className="cell-main">{x.dest || '—'}</div>{x.client && x.client !== '—' ? <div className="cell-sub">{x.client}</div> : null}</td><td className="r">{x.days ?? '—'}</td><td className="r">{money(x.rev)}</td>
                <td className="r">{x.linesMissing || x.cost <= 0 ? '—' : money(x.split.fuel)}</td><td className="r">{x.linesMissing || x.cost <= 0 ? '—' : money(x.split.border)}</td><td className="r">{x.linesMissing || x.cost <= 0 ? '—' : money(x.split.repairs + x.split.tyres)}</td>
                <td className="r strong">{x.cost > 0 ? money(x.cost) : <Badge tone="amber">Not booked</Badge>}{x.linesMissing ? <div className="cell-sub">not itemised</div> : null}</td>
                <td className={'r ' + (x.cost > 0 ? (x.profit < 0 ? 'tx-red' : 'tx-green') : 'muted')}>{x.cost > 0 ? money(x.profit) : '—'}</td></tr>
            ))}</tbody>
          </table></div>
        </div>
        <Ledgers plate={r.plate} />
        <div className="grid g-2" style={{ gap: 14 }}>
          <Card title={'Fines & penalties · ' + r.finesN} sub="FCL's fines tracker">
            {r.fines.length ? r.fines.slice().sort((a, b) => ((a.date || '') < (b.date || '') ? 1 : -1)).slice(0, 12).map((f, i) => <div key={i} className="list-row"><div className="grow"><div className="cell-main">{f.type}{f.loc ? ' · ' + f.loc : ''}</div><div className="cell-sub">{date(f.date)}</div></div><span className="mono strong">{(f.cur || 'TZS') + ' ' + num(f.native ?? f.amount)}</span></div>) : <div className="small muted">None recorded.</div>}
          </Card>
          <Card title={'Breakdowns · ' + r.bds.length} sub={Math.round(r.downH / 24) + ' days off the road'}>
            {r.bds.length ? r.bds.slice().sort((a, b) => (a.reported < b.reported ? 1 : -1)).slice(0, 12).map((b) => <div key={b.id} className="list-row"><div className="grow"><div className="cell-main" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 360 }}>{b.reason}</div><div className="cell-sub">{date(b.reported)} · {b.location || '—'}</div></div><span className="small muted">{Math.round(b.downH)} h</span></div>) : <div className="small muted">None reported.</div>}
          </Card>
        </div>
        <div className="row" style={{ gap: 8, marginTop: 14 }}><Btn icon="truck" onClick={() => openVehicle(r.plate)}>Open truck file</Btn></div>
      </>
    ) });
}
