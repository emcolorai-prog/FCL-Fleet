/* Customers: names merged from the Finance register and the tracking report, plus rates per tonne
   observed on past trips. Port of the FCL customers view (pages-fcl.js). */
import { Badge, Btn, Card, Empty, Kpis, PageHead, Progress, SrcNote, Tabs } from '../components/ui';
import { TableCard } from '../components/ui/DataTable';
import { newCustomer, openCustomer } from '../actions/biz';
import { date, kd, money, share, sum } from '../lib/format';
import { isActive } from '../lib/trips';
import { isFcl, setUi, useStore } from '../store/store';

interface RateRow { id: string; leg: string; client: string; dest: string; cargo: string; n: number; min: number; med: number; max: number }

function observedRates(fin: Record<string, any>[]): RateRow[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const g: Record<string, { leg: string; client: string; dest: string; cargo: string; rates: number[] }> = {};
  fin.forEach((f) => {
    ([[f.outDest, f.outClient, f.outRate, f.outCargo, 'Outbound'], ['Dar es Salaam', f.retClient, f.retRate, f.retCargo, 'Return']] as [string, string, number, string, string][]).forEach(([dest, cl, r, cg, leg]) => {
      if (!r || !dest || r > 1000) return;
      const k = leg + '|' + (cl || '—') + '|' + dest;
      const o = (g[k] = g[k] || { leg, client: cl || '—', dest, cargo: cg || '—', rates: [] });
      o.rates.push(r);
    });
  });
  return Object.values(g)
    .map((o) => {
      const r = [...o.rates].sort((a, b) => a - b);
      return { id: o.leg + o.client + o.dest, leg: o.leg, client: o.client, dest: o.dest, cargo: o.cargo, n: r.length, min: r[0], med: r[Math.floor(r.length / 2)], max: r[r.length - 1] };
    })
    .sort((a, b) => b.n - a.n);
}

export function Customers() {
  const d = useStore((s) => s.db);
  const F = useStore((s) => s.F);
  const tab = useStore((s) => (s.ui.custTab === 'rates' ? 'rates' : 'list'));
  const cs = d.customers;
  const head = <PageHead section="Commercial" title="Customers" sub={cs.length + ' customers in the Finance register and tracking report (names merged from free text)'} actions={<Btn icon="plus" cls="primary" onClick={() => newCustomer()}>Add customer</Btn>} />;
  if (!isFcl(d) || !F)
    return <>{head}<Card><Empty icon="briefcase" title="No customer data loaded" text="Customers come from FCL's Finance register and tracking report. Load the FCL data, or add a customer." actions={<Btn icon="plus" cls="primary" onClick={() => newCustomer()}>Add customer</Btn>} /></Card></>;

  const tot = sum(cs, (c) => c.revenue);
  const top = [...cs].sort((a, b) => b.revenue - a.revenue)[0];
  const finStart = F.fin.map((f) => f.start).filter(Boolean).sort()[0];
  const kp = (
    <Kpis items={[
      { label: 'Customers', value: cs.length, icon: 'briefcase', tone: 'brand' },
      { label: 'Revenue, all trips', value: kd(tot), icon: 'dollar', tone: 'green', sub: (finStart ? finStart.slice(0, 4) + ' – ' : '') + date(F.meta.snapshot).replace(/^\d+\s/, '') },
      { label: 'Largest customer', value: top && top.revenue ? top.name : '—', icon: 'trendUp', tone: 'blue', sub: top && top.revenue ? share(top.revenue, tot) + '% of revenue' : '' },
      { label: 'On active trips', value: new Set(d.trips.filter(isActive).map((t) => t.customer)).size, icon: 'route', tone: 'purple' },
    ]} />
  );
  const tabs = <Tabs items={[{ id: 'list', label: 'Customers', count: cs.length }, { id: 'rates', label: 'Observed rates', icon: 'dollar' }]} active={tab} onPick={(x) => setUi({ custTab: x })} />;

  if (tab === 'rates')
    return (
      <>
        {head}{kp}{tabs}
        <div style={{ marginBottom: 12 }}><SrcNote>These are rates per tonne <b>observed</b> on past trips in the Finance register, not agreed tariffs. Rates above 1,000 per tonne look like lump sums and are left out. Currency not stated (indicates USD).</SrcNote></div>
        <TableCard id="fcl-rates" rows={observedRates(F.fin)} pageSize={15} search={['client', 'dest', 'cargo', 'leg']} defaultSort="n" defaultDir="desc"
          empty={{ icon: 'dollar', title: 'No rates found', text: 'The Finance register has no per-tonne rates for these trips.' }}
          columns={[
            { key: 'leg', label: 'Leg', render: (r) => <Badge tone={r.leg === 'Outbound' ? 'blue' : 'green'} nodot>{r.leg}</Badge> },
            { key: 'client', label: 'Client' },
            { key: 'dest', label: 'Destination' },
            { key: 'cargo', label: 'Cargo' },
            { key: 'n', label: 'Trips', align: 'right' },
            { key: 'min', label: 'Min / t', align: 'right' },
            { key: 'med', label: 'Median / t', align: 'right', render: (r) => <b>{r.med}</b> },
            { key: 'max', label: 'Max / t', align: 'right' },
          ]} />
      </>
    );

  return (
    <>
      {head}{kp}{tabs}
      <TableCard id="fcl-cust" rows={cs} pageSize={15} search={['name']} defaultSort="revenue" defaultDir="desc" onRow={(c) => openCustomer(c)}
        empty={{ icon: 'briefcase', title: 'No customers yet' }}
        columns={[
          { key: 'name', label: 'Customer', render: (c) => <><div className="cell-main">{c.name}</div><div className="cell-sub">{Object.entries((c.legs || {}) as Record<string, number>).map(([k, v]) => v + ' ' + k.toLowerCase()).join(' · ')}</div></> },
          { key: 'trips', label: 'Trip legs', align: 'right' },
          { key: 'revenue', label: 'Revenue (all)', align: 'right', render: (c) => money(c.revenue) },
          { key: 'rev26', label: 'Revenue 2026', align: 'right', render: (c) => money(c.rev26) },
          { key: 'share', label: 'Share', align: 'right', sortVal: (c) => c.revenue, csv: (c) => share(c.revenue, tot) + '%', render: (c) => (
            <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}><div style={{ width: 70 }}><Progress p={share(c.revenue, tot)} /></div><span className="small">{share(c.revenue, tot)}%</span></div>
          ) },
          { key: 'last', label: 'Last trip', render: (c) => (c.last ? date(c.last) : '—') },
          { key: 'contact', label: 'Master data', sort: false, csv: (c) => (c.contact || c.email || c.phone ? 'On file' : 'Contacts missing'), render: (c) => (c.contact || c.email || c.phone ? <Badge tone="green">On file</Badge> : <Badge tone="amber">Contacts missing</Badge>) },
        ]} />
    </>
  );
}
