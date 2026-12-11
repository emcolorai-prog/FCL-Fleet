/* Fleet: trucks, trailers & danglers, company vehicles. Port of the FCL fleet view (pages-fcl.js). */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { Badge, Btn, Empty, Kpis, PageHead, SrcNote, Tabs } from '../components/ui';
import { TableCard } from '../components/ui/DataTable';
import { openForm } from '../components/overlays/Overlays';
import { assignSupervisor, openVehicle } from '../actions/fleet';
import { csvDownload } from '../actions/common';
import { go } from '../app/nav';
import { ago, date, num, share, sum } from '../lib/format';
import { STATUS_COLORS } from '../lib/trips';
import { isFcl, log, setUi, update, useStore } from '../store/store';
import type { Vehicle } from '../data/types';
import { gateEntry, newVehicle } from '../actions/admin';
import { newBreakdown } from '../actions/ops';
import { uploadDoc } from '../actions/biz';
import { useReceipts } from '../lib/receipts';
import { eatDay, fmtCur, periodRange, spentByTruck, tzsOf } from '../lib/spend';

const docTone = (s: string) => (s === 'Valid' ? 'green' : s === 'Expired' ? 'red' : 'amber');

export function Fleet() {
  const db = useStore((s) => s.db);
  const F = useStore((s) => s.F);
  const tab = useStore((s) => s.ui.fleetTab) || 'trucks';
  const vs = db.vehicles;
  const assets: any[] = F?.assets || [];
  const trailers = assets.filter((a) => a.type === 'trailer' || a.type === 'dangler');
  const cv = assets.filter((a) => a.type === 'company_vehicle');
  const c = (s: string) => vs.filter((v) => v.status === s).length;
  const busy = c('On trip') + c('Loading') + c('At border');
  const byOwner = vs.reduce<Record<string, number>>((m, v) => ((m[v.owner || 'Unknown owner'] = (m[v.owner || 'Unknown owner'] || 0) + 1), m), {});
  const owners = Object.entries(byOwner).sort((a, b) => b[1] - a[1]).map(([o, n]) => n + ' ' + o.replace(/ Ltd$/, '')).join(' · ');
  const driverName = (v: Vehicle) => db.drivers.find((d) => d.id === v.driverId)?.name;
  const receipts = useReceipts();
  const spent = spentByTruck(receipts, ...periodRange('month', eatDay()));
  const spentOf = (v: Vehicle) => spent.get(v.plate)?.total || [];

  const head = (
    <PageHead section="Operations" title="Trucks"
      sub={isFcl(db)
        ? vs.length + ' trucks · ' + trailers.filter((a) => a.type === 'trailer').length + ' trailers · ' + trailers.filter((a) => a.type === 'dangler').length + ' danglers · ' + cv.length + ' company vehicles'
        : vs.length + ' vehicles'}
      actions={<Btn icon="plus" cls="primary" onClick={() => newVehicle()}>Add vehicle</Btn>} />
  );
  if (!vs.length && !assets.length)
    return <>{head}<div className="card"><Empty icon="truck" title="No vehicles yet" text="Add vehicles or import the fleet register from Excel." /></div></>;

  const kpis = (
    <Kpis items={[
      { label: 'Trucks', value: vs.length, icon: 'truck', tone: 'brand', sub: owners },
      { label: 'Working now', value: share(busy, vs.length) + '%', icon: 'gauge', tone: 'purple', sub: busy + ' on trip, loading or at border' },
      { label: 'Off the road', value: c('Workshop') + c('Breakdown'), icon: 'wrench', tone: 'amber', sub: vs.filter((v) => v.oos).length + ' out of service' },
      { label: 'GPS reporting', value: vs.filter((v) => v.gps === 'Online').length + ' / ' + vs.length, icon: 'navigation', tone: 'green', sub: vs.filter((v) => v.gps !== 'Online').map((v) => v.plate).join(', ') },
      { label: 'Insurance issues', value: vs.filter((v) => v.docs !== 'Valid').length, icon: 'shield', tone: 'red', onClick: () => go('compliance') },
      { label: 'Distance 7 days', value: num(sum(vs, (v) => v.km7)) + ' km', icon: 'route', tone: 'blue', sub: 'from GPS' },
    ]} />
  );
  const tabs = (
    <Tabs active={tab} onPick={(x) => setUi({ fleetTab: x })} items={[
      { id: 'trucks', label: 'Trucks', count: vs.length, icon: 'truck' },
      { id: 'trailers', label: 'Trailers & danglers', count: trailers.length, icon: 'package' },
      { id: 'company', label: 'Company vehicles', count: cv.length },
    ]} />
  );

  if (tab !== 'trucks') {
    const snap = F ? Date.parse(F.meta.snapshot) : Date.now();
    const insStatus = (a: any) => (a.ins.status === 'expired' || Date.parse(a.ins.end) < snap ? 'Expired' : (Date.parse(a.ins.end) - snap) / 864e5 <= 30 ? 'Expiring' : 'Valid');
    const pair = (a: any) => openForm({
      title: 'Pair ' + a.reg, icon: 'link', submit: 'Save pairing',
      fields: [{ name: 'truck', label: 'Truck', type: 'select', required: true, placeholder: 'Select truck', options: vs.map((v) => v.plate) }],
      onSubmit: (x) => update((d) => {
        const v = d.vehicles.find((y) => y.plate === x.truck);
        if (v) v.trailer = a.reg;
        log(d, 'Paired ' + a.reg + ' with ' + x.truck, a.reg);
      }, 'Pairing saved', a.reg + ' ↔ ' + x.truck),
    });
    const pairedWith = (reg: string) => vs.find((v) => v.trailer === reg)?.plate;
    return (
      <>
        {head}{kpis}{tabs}
        <div style={{ marginBottom: 12 }}>
          <SrcNote>{tab === 'trailers' ? 'Pair each trailer with its truck here.' : 'Company vehicles are kept for insurance, fine and parking checks.'}</SrcNote>
        </div>
        <TableCard id={'fcl-' + tab} rows={tab === 'trailers' ? trailers : cv} pageSize={15} search={['reg', 'owner', 'type']} searchPlaceholder="Search registration, owner…"
          empty={{ icon: tab === 'trailers' ? 'package' : 'truck', title: tab === 'trailers' ? 'No trailers or danglers on file' : 'No company vehicles on file', text: 'Add them with Add vehicle.' }}
          columns={[
            { key: 'reg', label: 'Registration', render: (a) => <span className="mono strong">{a.reg}</span> },
            { key: 'type', label: 'Type', render: (a) => <Badge tone="gray" nodot>{a.type === 'company_vehicle' ? 'Company vehicle' : a.type.charAt(0).toUpperCase() + a.type.slice(1)}</Badge> },
            { key: 'owner', label: 'Owner' },
            { key: 'status', label: 'Status', render: (a) => <Badge tone={a.status === 'active' ? 'green' : 'red'}>{a.status === 'active' ? 'Active' : 'Out of service'}</Badge> },
            { key: 'ins', label: 'Insurance (TIRA)', sortVal: (a) => (a.ins ? a.ins.end : ''), csv: (a) => (a.ins ? a.ins.end : ''), render: (a) => (a.ins ? <><Badge>{insStatus(a)}</Badge><div className="cell-sub">to {date(a.ins.end)}</div></> : '—') },
            { key: 'fine', label: 'Police fines', csv: (a) => (a.fine?.has ? a.fine.amount : ''), render: (a) => (a.fine ? (a.fine.has ? <span className="tx-red strong">TZS {num(a.fine.amount)}</span> : <span className="muted">None</span>) : '—') },
            { key: 'pair', label: 'Paired with', sort: false, csv: (a) => pairedWith(a.reg) || '', render: (a) => { const p = pairedWith(a.reg); return p ? <span className="mono">{p}</span> : <span className="faint">not on file</span>; } },
          ]}
          rowMenu={(a) => [{ label: 'Pair with truck', icon: 'link', on: () => pair(a) }, { label: 'Upload document', icon: 'upload', on: () => uploadDoc({ owner: a.reg }) }]} />
      </>
    );
  }

  return (
    <>
      {head}{kpis}{tabs}
      <TableCard id="fleet" rows={vs} pageSize={15} onRow={(v) => openVehicle(v.plate)}
        search={['plate', 'owner', 'supervisor', (v) => driverName(v), (v) => v.near?.name]} searchPlaceholder="Search plate, driver, owner, place…"
        filter={{ options: [{ id: 'all', label: 'All' }, ...Object.keys(STATUS_COLORS).map((s) => ({ id: s, label: s }))], fn: (v, f) => v.status === f }}
        bulk={[
          { label: 'Assign supervisor', icon: 'users', on: (ids) => assignSupervisor(vs.filter((v) => ids.includes(v.id)).map((v) => v.plate)) },
          { label: 'Export selected', icon: 'download', on: (ids) => csvDownload('fcl-trucks.csv', vs.filter((v) => ids.includes(v.id)), [{ key: 'plate', label: 'Truck' }, { key: 'status', label: 'Status' }, { key: 'owner', label: 'Owner' }, { key: 'supervisor', label: 'Supervisor' }]) },
        ]}
        columns={[
          { key: 'plate', label: 'Truck', render: (v) => <><div className="mono strong">{v.plate}</div><div className="cell-sub">{v.owner}</div></> },
          { key: 'status', label: 'Status', render: (v) => <><Badge>{v.status}</Badge>{v.oos ? <div className="cell-sub tx-red">out of service</div> : null}</> },
          { key: 'driverId', label: 'Driver (GPS)', sortVal: (v) => driverName(v) || '', csv: (v) => driverName(v) || '', render: (v) => { const n = driverName(v); return n ? <span className="cell-main">{n}</span> : <span className="faint">—</span>; } },
          ...(vs.some((v) => v.supervisor) ? [{ key: 'supervisor', label: 'Supervisor', render: (v: (typeof vs)[number]) => (v.supervisor ? v.supervisor : <span className="faint">Unassigned</span>) }] : []),
          { key: 'near', label: 'Location', sortVal: (v) => v.near?.name || '', csv: (v) => v.near?.name || '', render: (v) => (v.near ? <><div className="cell-main">{v.near.name}</div><div className="cell-sub">{(v.speed || 0) > 5 ? v.speed + ' km/h' : 'stopped'} · {ago(v.lastPing)}</div></> : <span className="faint">No GPS</span>) },
          { key: 'km7', label: 'km 7 days', align: 'right', render: (v) => num(v.km7) },
          { key: 'spent', label: 'Spent this month', align: 'right', sortVal: (v) => tzsOf(spentOf(v)), csv: (v) => fmtCur(spentOf(v), ''), render: (v) => { const t = spentOf(v); return t.length ? <><div className="cell-main nowrap">{fmtCur(t.slice(0, 1))}</div>{t.length > 1 ? <div className="cell-sub">+ {fmtCur(t.slice(1))}</div> : null}</> : <span className="faint">—</span>; } },
          { key: 'insuranceExp', label: 'Insurance', render: (v) => <><Badge tone={docTone(v.docs)}>{v.docs}</Badge><div className="cell-sub">{v.insuranceExp ? 'to ' + date(v.insuranceExp) : ''}</div></> },
          { key: 'gps', label: 'GPS', render: (v) => <Badge tone={v.gps === 'Online' ? 'green' : v.gps === 'No unit' ? 'gray' : 'red'}>{v.gps}</Badge> },
        ]}
        rowMenu={(v) => [
          { label: 'Open truck file', icon: 'eye', on: () => openVehicle(v.plate) },
          { label: 'Show on map', icon: 'map', on: () => { setUi({ mapFocus: v.plate }); go('tracking'); } },
          { label: 'Assign supervisor', icon: 'users', on: () => assignSupervisor([v.plate]) },
          { label: 'Report breakdown', icon: 'alert', on: () => newBreakdown({ plate: v.plate }) },
          { label: 'Record gate movement', icon: 'building', on: () => gateEntry() },
        ]} />
    </>
  );
}
