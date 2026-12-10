/* Fuel & LPO: FCL's fuel flow (Hassan, 10 Dec 2026): request → LPO on FCL's form → supplier invoice
   checked against the LPO. Every fuel issue also shows on its truck's file (Fuel tab).
   Records: src/lib/fuel.ts · forms and drawer: src/actions/fuel.tsx. */
import { Badge, Btn, Card, Kpis, PageHead } from '../components/ui';
import { TableCard } from '../components/ui/DataTable';
import { fuelPlanner } from '../actions/ops';
import { newFuelRequest, openFuel, issueFuelLpo, recordFuelInvoice } from '../actions/fuel';
import { amt, fuelRecs, latestFirst, STATUS_TONE, type FuelRec } from '../lib/fuel';
import type { Tone } from '../lib/tone';
import { useStore } from '../store/store';

const when = (iso: string) => (iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dar_es_Salaam' }) : '—');
/** Totals per currency, e.g. "TZS 1,975,000 · USD 1,240.00". */
const totals = (rs: FuelRec[]) => {
  const by: Record<string, number> = {};
  rs.forEach((r) => { by[r.currency || 'TZS'] = (by[r.currency || 'TZS'] || 0) + r.amount + (r.vat || 0); });
  return Object.entries(by).map(([c, n]) => amt(n, c)).join(' · ') || '—';
};

export function Fuel() {
  const lpos = useStore((s) => s.db.lpos);
  const recs = fuelRecs(lpos).slice().sort(latestFirst);
  const open = recs.filter((r) => r.status !== 'Cancelled');
  const waiting = open.filter((r) => r.status === 'Requested');
  const issued = open.filter((r) => r.status === 'LPO issued');
  const differs = open.filter((r) => r.status === 'Invoice differs');
  const month = new Date().toISOString().slice(0, 7);
  const thisMonth = open.filter((r) => r.issued && r.issued.slice(0, 7) === month);
  return (
    <>
      <PageHead section="Operations" title="Fuel & LPO" sub="Fuel request → LPO on FCL's form → supplier invoice checked against the LPO"
        actions={<>
          <Btn icon="gauge" onClick={() => fuelPlanner()}>Fuel planner</Btn>
          <Btn icon="plus" cls="primary" onClick={() => newFuelRequest()}>New fuel request</Btn>
        </>} />
      <div style={{ marginBottom: 16 }}>
        <Kpis items={[
          { label: 'Waiting for LPO', value: waiting.length, icon: 'clock', tone: waiting.length ? 'amber' : 'gray', sub: 'requests not yet ordered' },
          { label: 'LPO issued, no invoice yet', value: issued.length, icon: 'file', tone: 'blue', sub: 'waiting for the supplier invoice' },
          { label: 'Invoice differs from LPO', value: differs.length, icon: 'alert', tone: differs.length ? 'red' : 'gray', sub: 'truck, litres, rate or amount' },
          { label: 'LPOs this month', value: thisMonth.length, icon: 'fuel', tone: 'green', sub: thisMonth.reduce((a, r) => a + r.litres, 0).toLocaleString('en-US') + ' L · ' + totals(thisMonth) },
        ]} />
      </div>
      {recs.length ? (
        <TableCard id="fuel-latest" rows={recs} title="Latest fuel issued" sub="Newest first. Click a row to issue its LPO, download it, or check the supplier invoice." onRow={(r) => openFuel(r.id)}
          search={['plate', 'lpoNo', 'supplier', 'trip', 'id', 'driver']} searchPlaceholder="Search truck, LPO, supplier, trip…" defaultSort="when" defaultDir="desc"
          filter={{ options: [{ id: 'all', label: 'All' }, ...(['Requested', 'LPO issued', 'Invoice matched', 'Invoice differs', 'Cancelled'] as const).map((s) => ({ id: s, label: s }))], fn: (r, f) => f === 'all' || r.status === f }}
          exportName="FCL fuel issued"
          columns={[
            { key: 'when', label: 'Date', sortVal: (r) => r.issued || r.requested, render: (r) => when(r.issued || r.requested) },
            { key: 'lpoNo', label: 'LPO', render: (r) => <span className="mono strong">{r.lpoNo || '—'}</span> },
            { key: 'plate', label: 'Truck', render: (r) => <span className="mono">{r.plate}</span> },
            { key: 'litres', label: 'Litres', align: 'right', render: (r) => r.litres.toLocaleString('en-US') },
            { key: 'rate', label: 'Rate / L', align: 'right', render: (r) => (r.rate ? amt(r.rate, r.currency) : '—') },
            { key: 'amount', label: 'Amount', align: 'right', sortVal: (r) => r.amount + (r.vat || 0), render: (r) => (r.amount ? amt(r.amount + (r.vat || 0), r.currency) : '—') },
            { key: 'supplier', label: 'Supplier', render: (r) => r.supplier || '—' },
            { key: 'status', label: 'Status', render: (r) => <Badge tone={STATUS_TONE[r.status] as Tone}>{r.status}</Badge> },
          ]}
          rowMenu={(r) => [
            { label: 'Open', icon: 'eye', on: () => openFuel(r.id) },
            ...(r.status === 'Requested' ? [{ label: 'Issue LPO', icon: 'file' as const, on: () => issueFuelLpo(r.id) }] : []),
            ...(r.lpoNo && r.status !== 'Cancelled' ? [{ label: r.invoice ? 'Change invoice' : 'Enter supplier invoice', icon: 'receipt' as const, on: () => recordFuelInvoice(r.id) }] : []),
          ]} />
      ) : (
        <Card title="No fuel issued in the app yet" sub="How it works">
          <div className="steps">
            {([
              ['Fuel request', 'A truck needs fuel: truck, litres and rate per litre. Type it in, or paste the fuel-group message ("T702EPB, 50 litres, rate 3950") and the app fills it in.'],
              ['LPO', "Issue the LPO to the supplier. It downloads as FCL's own LPO form (Excel), numbered by the app, ready to sign and send."],
              ['Invoice check', "When the supplier's invoice comes in, enter it (or pick it from Receipts & expenses). The app checks truck, litres, rate and amount against the LPO."],
            ] as const).map(([t, s], i) => (
              <div key={t} className="step"><span className="step-n">{i + 1}</span><div className="grow"><div className="strong">{t}</div><div className="small muted">{s}</div></div></div>
            ))}
          </div>
          <div style={{ marginTop: 14 }}><Btn icon="plus" cls="primary" onClick={() => newFuelRequest()}>New fuel request</Btn></div>
        </Card>
      )}
    </>
  );
}
