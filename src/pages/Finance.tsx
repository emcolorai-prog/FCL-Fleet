/* Finance: trip P&L from Finance's Fleet_Operations register, fines tracker, expense vouchers and
   invoices raised in the app. Port of the FCL finance view (pages-fcl.js). */
import { Badge, Btn, Card, Empty, Kpis, PageHead, SrcNote, Tabs } from '../components/ui';
import { TableCard } from '../components/ui/DataTable';
import { BarChart, Donut, HBars } from '../components/charts/Charts';
import { csvDownload } from '../actions/common';
import { openVehicle } from '../actions/fleet';
import { newInvoice, newVoucher, openInvoice, recordPayment } from '../actions/biz';
import { Vouchers } from './biz/Vouchers';
import { MoneyInCard, SpendCard } from './Spend';
import type { Trip } from '../data/types';
import { date, daysFrom, kd, money, monthLabel, num, share, sum } from '../lib/format';
import { isFcl, setUi, useStore } from '../store/store';

const TABS = ['overview', 'trucks', 'fines', 'vouchers', 'invoices'];
const monthKey = (t: Trip) => (t.delivered || t.created || '').slice(0, 7);
const COL = ['var(--c1)', 'var(--c4)', 'var(--c3)', 'var(--c2)', 'var(--c7)', 'var(--c6)'];

export function Finance() {
  const d = useStore((s) => s.db);
  const F = useStore((s) => s.F);
  const tab = useStore((s) => (TABS.includes(s.ui.finTab) ? s.ui.finTab : 'overview')) as string;
  const fcl = isFcl(d) && F;

  const fr = d.trips.filter((t) => t.fin);
  const Y = fcl ? +F.meta.snapshot.slice(0, 4) : new Date().getFullYear();
  const yCur = fr.filter((t) => monthKey(t) >= Y + '-01');
  const yPrev = fr.filter((t) => monthKey(t) >= Y - 1 + '-01' && monthKey(t) < Y + '-01');
  const rCur = sum(yCur, (t) => t.revenue), pCur = sum(yCur, (t) => t.profit), rPrev = sum(yPrev, (t) => t.revenue);
  // fines and penalties (insurance claims are with the incidents too: they are on Insurance & fines)
  const fines = d.incidents.filter((i) => i.type !== 'Insurance claim');
  const finesCur = fines.filter((i) => (i.date || '') >= String(Y));
  const withPpd = yCur.filter((t) => t.ppd != null);
  const withDay = yCur.filter((t) => t.day);
  const invoices = d.invoices || [];

  const exportRegister = () =>
    csvDownload('fcl-trip-pl.csv', fr.map((t) => ({ ...t, ...t.fin, end2: t.fin.end })), [
      { key: 'id', label: 'Trip' }, { key: 'plate', label: 'Truck' }, { key: 'start', label: 'Start' }, { key: 'end2', label: 'End' }, { key: 'days', label: 'Days' },
      { key: 'outClient', label: 'Out client' }, { key: 'outDest', label: 'Out destination' }, { key: 'retClient', label: 'Return client' }, { key: 'rev', label: 'Revenue' },
      { key: 'costExRep', label: 'Trip cost excl. repairs' }, { key: 'profit', label: 'Core profit' }, { key: 'ppd', label: 'Profit per day' },
      { key: 'roundRate', label: 'Round trip rate' }, { key: 'payload', label: 'Avg. pay load (t)' }, { key: 'tons', label: 'Total tons' }, { key: 'profitPerTon', label: 'Profit per ton' },
    ]);

  const head = (
    <PageHead section="Commercial" title="Finance" sub={"Trip P&L from Finance's Fleet_Operations register · " + fr.length + ' trips' + (fr.length ? ' since ' + date(fr.map((t) => t.fin.start || t.created).filter(Boolean).sort()[0]).replace(/^\d+\s/, '') : '')}
      actions={<><Btn icon="download" onClick={exportRegister}>Export register</Btn><Btn icon="receipt" cls="primary" onClick={() => newVoucher()}>Raise voucher</Btn></>} />
  );
  const live = (
    <div className="fin-live">
      <MoneyInCard />
      <SpendCard title="Spent: today, this week and this month" sub="Live · every expense posted in the WhatsApp groups or saved by hand, with the fuel requests" start="month" />
    </div>
  );
  if (!fcl)
    return <>{head}{live}<Card><Empty icon="dollar" title="No finance data loaded" text="Trip P&L comes from FCL's Finance register. Load the FCL data to see it here." /></Card></>;

  const cur = (
    <div style={{ marginBottom: 14 }}>
      <SrcNote><b>Currency not confirmed.</b> Finance's trip figures do not state a currency; rate and revenue magnitudes indicate USD. Please confirm with FCL Finance before relying on totals.{F.meta.financeLastImport ? ' Last Finance import: ' + date(F.meta.financeLastImport) + '.' : ''}</SrcNote>
    </div>
  );
  const kp = (
    <Kpis items={[
      { label: 'Revenue ' + Y, value: kd(rCur), icon: 'dollar', tone: 'blue', sub: yCur.length + ' trips · ' + (Y - 1) + ': ' + kd(rPrev) },
      { label: 'Core profit ' + Y, value: kd(pCur), icon: 'trendUp', tone: 'green', sub: share(pCur, rCur) + '% margin' },
      { label: 'Avg profit per trip-day', value: withPpd.length ? money(sum(withPpd, (t) => t.ppd) / withPpd.length) : '—', icon: 'gauge', tone: 'purple' },
      { label: 'Avg round trip', value: withDay.length ? Math.round(sum(withDay, (t) => t.day) / withDay.length) + ' days' : '—', icon: 'clock', tone: 'amber' },
      { label: 'Fines & penalties ' + Y, value: money(sum(finesCur, (i) => i.amount)), icon: 'alert', tone: 'red', sub: finesCur.length + ' incidents (converted in tracker)' },
    ]} />
  );
  const tabs = (
    <Tabs active={tab} onPick={(x) => setUi({ finTab: x })} items={[
      { id: 'overview', label: 'Overview', icon: 'chart' },
      { id: 'trucks', label: 'Profit by truck' },
      { id: 'fines', label: 'Fines & penalties', count: fines.length },
      { id: 'vouchers', label: 'Expense vouchers', count: (d.vouchers || []).length },
      { id: 'invoices', label: 'Invoices', count: invoices.length },
    ]} />
  );

  let body;
  if (tab === 'overview') {
    // Revenue and profit by trip end month, from January last year to the snapshot month.
    const endKey = F.meta.snapshot.slice(0, 7);
    const mm: Record<string, { r: number; p: number; n: number }> = {};
    fr.forEach((t) => {
      const k = monthKey(t);
      if (k < Y - 1 + '-01' || k > endKey) return;
      const o = (mm[k] = mm[k] || { r: 0, p: 0, n: 0 });
      o.r += t.revenue || 0; o.p += t.profit || 0; o.n++;
    });
    const ks = Object.keys(mm).sort();
    const cl: Record<string, number> = {};
    yCur.forEach((t) => {
      const f = t.fin;
      if (f.outClient) cl[f.outClient] = (cl[f.outClient] || 0) + (f.outRev || 0);
      if (f.retClient) cl[f.retClient] = (cl[f.retClient] || 0) + (f.retRev || 0);
    });
    const attr = sum(Object.values(cl), (v) => v);
    if (rCur - attr > 1000) cl['Not split by client'] = rCur - attr;
    body = (
      <div className="grid g-main">
        <Card title="Revenue and core profit" sub={'By trip end month · ' + (ks.length ? monthLabel(ks[0]) + ' – ' + monthLabel(ks[ks.length - 1]) : 'no trips') + (ks.length && ks[ks.length - 1] === endKey ? ' (' + monthLabel(endKey).split(' ')[0] + ' partial)' : '')}>
          <div className="legend" style={{ marginBottom: 8 }}><span><i style={{ background: 'var(--c1)' }} />Revenue</span><span><i style={{ background: 'var(--c4)' }} />Core profit</span></div>
          <BarChart label="Revenue and core profit by month" labels={ks.map(monthLabel)} format={(n) => money(n, 'k')}
            series={[{ name: 'Revenue', color: 'var(--c1)', values: ks.map((k) => Math.round(mm[k].r)) }, { name: 'Core profit', color: 'var(--c4)', values: ks.map((k) => Math.round(mm[k].p)) }]} />
        </Card>
        <Card title={'Revenue by client, ' + Y} sub="Outward and return legs · ties to the revenue total">
          {Object.keys(cl).length ? (
            <Donut center={kd(sum(Object.values(cl), (v) => v))} centerSub={String(Y)} fmt={(v) => money(v, 'k')} label={'Revenue by client ' + Y}
              segments={Object.entries(cl).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v], i) => ({ label: k, value: Math.round(v), color: k === 'Not split by client' ? 'var(--c6)' : COL[i] }))} />
          ) : <Empty sm icon="dollar" title={'No trips ended in ' + Y + ' yet'} />}
        </Card>
      </div>
    );
  } else if (tab === 'trucks') {
    const by: Record<string, { id: string; plate: string; n: number; r: number; p: number; days: number }> = {};
    yCur.forEach((t) => {
      const o = (by[t.plate] = by[t.plate] || { id: t.plate, plate: t.plate, n: 0, r: 0, p: 0, days: 0 });
      o.n++; o.r += t.revenue || 0; o.p += t.profit || 0; o.days += t.day || 0;
    });
    const rows = Object.values(by).map((o) => ({ ...o, ppd: o.days ? o.p / o.days : null, m: o.r ? o.p / o.r : null }));
    body = (
      <TableCard id="fcl-truckpl" rows={rows} pageSize={15} search={['plate']} defaultSort="p" defaultDir="desc" onRow={(o) => openVehicle(o.plate)}
        title={'Profit by truck · ' + Y} sub={'Trips that ended in ' + Y + ', Finance register'}
        empty={{ icon: 'truck', title: 'No trips ended in ' + Y + ' yet' }}
        columns={[
          { key: 'plate', label: 'Truck', render: (o) => <span className="mono strong">{o.plate}</span> },
          { key: 'n', label: 'Trips', align: 'right' },
          { key: 'r', label: 'Revenue', align: 'right', render: (o) => money(o.r) },
          { key: 'p', label: 'Core profit', align: 'right', render: (o) => <span className={'strong ' + (o.p < 0 ? 'tx-red' : '')}>{money(o.p)}</span> },
          { key: 'm', label: 'Margin', align: 'right', csv: (o) => (o.m == null ? '' : Math.round(o.m * 100) + '%'), render: (o) => (o.m == null ? '—' : <span className={(o.m < 0.3 ? 'tx-amber' : 'tx-green') + ' strong'}>{Math.round(o.m * 100)}%</span>) },
          { key: 'ppd', label: 'Profit / day', align: 'right', render: (o) => (o.ppd == null ? '—' : money(o.ppd)) },
          { key: 'days', label: 'Trip days', align: 'right' },
        ]} />
    );
  } else if (tab === 'fines') {
    const ty: Record<string, number> = {};
    finesCur.forEach((i) => (ty[i.type] = (ty[i.type] || 0) + (i.amount || 0)));
    body = (
      <>
        <div className="grid g-main-r" style={{ marginBottom: 16 }}>
          <Card title={'Cost by fine type, ' + Y} sub="USD as converted in the fines tracker (≈ 2,600 TZS per USD)">
            {Object.keys(ty).length
              ? <HBars cols="minmax(140px,220px) minmax(0,1fr) 80px" items={Object.entries(ty).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: k, value: v, text: money(v), color: 'var(--c5)' }))} />
              : <Empty sm icon="flag" title={'No fines recorded in ' + Y} />}
          </Card>
          <Card title="Why it matters">
            <div className="small" style={{ lineHeight: 1.6 }}>Overweight (mizani) and rearrangement costs are avoidable with weighbridge checks at loading. Speeding fines are concentrated on the Zambian side (Kafulafuta, Ndola, Mpemba). Each fine can be raised as an expense voucher and approved in three steps.</div>
          </Card>
        </div>
        <TableCard id="fcl-fines" rows={fines} pageSize={12} search={['plate', 'type', 'title', 'detail', (i) => i.id]} defaultSort="date" defaultDir="desc"
          title="Fines & penalties tracker" sub={(F?.meta.excel?.fines ? 'FCL Fines and Penalties Tracker (Excel) as of ' + date(F.meta.excel.fines.asOf) : 'Manual tracker') + ' · ' + fines.length + ' incidents'}
          empty={{ icon: 'flag', title: 'No fines or incidents' }}
          filter={{ options: [{ id: 'all', label: 'All' }, { id: 'Open', label: 'Open' }, { id: 'Settled', label: 'Settled' }], fn: (i, f) => i.status === f }}
          columns={[
            { key: 'date', label: 'Date', render: (i) => date(i.date) },
            { key: 'plate', label: 'Truck', render: (i) => <span className="mono strong">{i.plate || '—'}</span> },
            { key: 'type', label: 'Type' },
            { key: 'title', label: 'Location', csv: (i) => (i.title || '').split(' · ')[1] || '', render: (i) => (i.title || '').split(' · ')[1] || '—' },
            { key: 'native', label: 'Amount', align: 'right', render: (i) => (i.native != null ? num(i.native) + ' ' + (i.cur || '') : '—') },
            { key: 'amount', label: 'USD', align: 'right', render: (i) => (i.amount != null ? money(i.amount) : '—') },
            { key: 'downDays', label: 'Days lost', align: 'right' },
            { key: 'status', label: 'Status', render: (i) => <Badge>{i.status}</Badge> },
          ]} />
      </>
    );
  } else if (tab === 'vouchers') body = <Vouchers />;
  else
    body = (
      <TableCard id="fin-invoices" rows={invoices} pageSize={12} search={['id', 'customer', 'trip']} defaultSort="issued" defaultDir="desc" onRow={(i) => openInvoice(i.id)}
        title="Invoices raised in FCL Fleet" sub="Not from Finance's register: only invoices created in this app"
        actions={<button className="btn sm primary" onClick={() => newInvoice()}>Raise invoice</button>}
        empty={{ icon: 'receipt', title: 'No invoices yet', text: 'Invoices raised from a trip or with Create → Raise invoice appear here.' }}
        filter={{ options: [{ id: 'all', label: 'All' }, { id: 'Due', label: 'Due' }, { id: 'Partially paid', label: 'Part paid' }, { id: 'Paid', label: 'Paid' }, { id: 'Draft', label: 'Draft' }], fn: (i, f) => i.status === f }}
        columns={[
          { key: 'id', label: 'Invoice', render: (i) => <span className="mono strong">{i.id}</span> },
          { key: 'customer', label: 'Customer' },
          { key: 'trip', label: 'Trip', render: (i) => <span className="mono">{i.trip}</span> },
          { key: 'issued', label: 'Issued', render: (i) => date(i.issued) },
          { key: 'due', label: 'Due', render: (i) => { const od = daysFrom(i.due); return <span className={od < 0 && i.status !== 'Paid' && i.status !== 'Draft' ? 'tx-red' : ''}>{date(i.due)}</span>; } },
          { key: 'amount', label: 'Amount', align: 'right', render: (i) => money(i.amount) },
          { key: 'paid', label: 'Paid', align: 'right', render: (i) => money(i.paid) },
          { key: 'status', label: 'Status', render: (i) => <Badge>{i.status}</Badge> },
        ]}
        rowMenu={(i) => [
          { label: 'Open invoice', icon: 'eye', on: () => openInvoice(i.id) },
          ...(i.status !== 'Paid' && i.status !== 'Draft' ? [{ label: 'Record payment', icon: 'dollar' as const, on: () => recordPayment(i.id) }] : []),
        ]} />
    );

  return <>{head}{live}<h3 className="fin-reg">Finance register · trip P&amp;L to {date(F.meta.snapshot)}</h3>{cur}{kp}{tabs}{body}</>;
}
