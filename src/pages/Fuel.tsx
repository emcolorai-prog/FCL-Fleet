/* Fuel & LPO: port of the FCL fuel view (pages-fcl.js). fcl-ops holds no fuel data, so the page
   shows the rollout steps, GPS kilometres ready for reconciliation, and LPOs issued in this app. */
import { Badge, Btn, Card, Icon, PageHead } from '../components/ui';
import { TableCard } from '../components/ui/DataTable';
import { HBars } from '../components/charts/Charts';
import { fuelPlanner, issueLPO, openLPO } from '../actions/ops';
import { importData } from '../actions/admin';
import { date, num } from '../lib/format';
import { useStore } from '../store/store';

export function Fuel() {
  const vehicles = useStore((s) => s.db.vehicles);
  const lpos = useStore((s) => s.db.lpos);
  const online = vehicles.filter((v) => v.gps === 'Online').length;
  const steps: [string, string][] = [
    ['Agree fuel norms per truck (km/L)', 'Expected consumption by model and load — sheet Assets in the master-data template.'],
    ['Register fuel stations and credit lines', 'Stations used on the corridor and their price lists.'],
    ['Issue every LPO from FCL Fleet', 'The station gets a QR code; the driver gets it on WhatsApp.'],
    ['Automatic reconciliation', 'Pumped litres are checked against GPS kilometres from Trakzee — already flowing for ' + online + ' trucks.'],
  ];
  const km = vehicles.filter((v) => v.km7).sort((a, b) => (b.km7 || 0) - (a.km7 || 0)).slice(0, 8);
  return (
    <>
      <PageHead section="Operations" title="Fuel & LPO" sub="Digital LPOs, station receipts and kilometre-based reconciliation"
        actions={<>
          <Btn icon="gauge" onClick={() => fuelPlanner()}>Fuel planner</Btn>
          <Btn icon="upload" onClick={() => importData()}>Import fuel data</Btn>
          <Btn icon="plus" cls="primary" onClick={() => issueLPO()}>Issue LPO</Btn>
        </>} />
      <div className="grid g-main" style={{ marginBottom: 16 }}>
        <Card title="No fuel data in fcl-ops yet" sub="This module goes live as soon as LPOs start being issued here"
          foot={<>
            <button className="btn sm" onClick={() => fuelPlanner()}><Icon name="gauge" size={14} />Open fuel planner</button>
            <button className="btn sm primary" onClick={() => issueLPO()}><Icon name="fuel" size={14} />Issue first LPO</button>
          </>}>
          <div className="steps">
            {steps.map(([t, s], i) => (
              <div key={t} className="step"><span className="step-n">{i + 1}</span><div className="grow"><div className="strong">{t}</div><div className="small muted">{s}</div></div></div>
            ))}
          </div>
        </Card>
        <Card title="Ready for reconciliation" sub="GPS distance per truck already available">
          {km.length ? <HBars cols="90px minmax(0,1fr) 80px" items={km.map((v) => ({ label: v.plate, value: v.km7 || 0, text: num(v.km7) + ' km', mono: true }))} /> : <div className="muted small">No GPS distance in the last 7 days.</div>}
          <div className="small muted" style={{ marginTop: 8 }}>Kilometres in the last 7 days. With norms agreed, expected litres per LPO are calculated from these.</div>
        </Card>
      </div>
      {lpos.length ? (
        <TableCard id="fcl-lpos" rows={lpos} title="LPOs issued in FCL Fleet" onRow={(l) => openLPO(l.id)} search={['id', 'plate', 'station', 'trip']} searchPlaceholder="Search LPO, truck, station…" defaultSort="issued" defaultDir="desc"
          columns={[
            { key: 'id', label: 'LPO', render: (l) => <span className="mono strong">{l.id}</span> },
            { key: 'plate', label: 'Truck', render: (l) => <span className="mono">{l.plate}</span> },
            { key: 'station', label: 'Station' },
            { key: 'approved', label: 'Litres', align: 'right', render: (l) => num(l.approved) },
            { key: 'issued', label: 'Issued', render: (l) => date(l.issued, true) },
            { key: 'status', label: 'Status', render: (l) => <Badge>{l.status}</Badge> },
          ]}
          rowMenu={(l) => [{ label: 'Open LPO', icon: 'eye', on: () => openLPO(l.id) }]} />
      ) : null}
    </>
  );
}
