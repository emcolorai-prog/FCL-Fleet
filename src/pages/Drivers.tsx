/* Drivers: names seen on Trakzee GPS. Port of the FCL drivers view (pages-fcl.js). */
import { Badge, Btn, Kpis, PageHead, Person, SrcNote } from '../components/ui';
import { TableCard } from '../components/ui/DataTable';
import type { MenuItem } from '../components/overlays/overlayStore';
import { openDriver } from '../actions/fleet';
import { go } from '../app/nav';
import { ago } from '../lib/format';
import { setUi, useStore } from '../store/store';
import { importData, newDriver } from '../actions/admin';

export function Drivers() {
  const ds = useStore((s) => s.db.drivers);
  const complete = ds.filter((x) => x.phone && x.licNo).length;
  return (
    <>
      <PageHead section="Operations" title="Drivers" sub={ds.length + ' driver names seen on Trakzee GPS in the last 90 days'}
        actions={<><Btn icon="upload" onClick={() => importData()}>Import driver register</Btn><Btn icon="plus" cls="primary" onClick={() => newDriver()}>Add driver</Btn></>} />
      <Kpis items={[
        { label: 'Drivers seen (90 days)', value: ds.length, icon: 'users', tone: 'brand', sub: 'names as typed in Trakzee' },
        { label: 'Driving in last 48 h', value: ds.filter((x) => /Active/.test(x.status)).length, icon: 'navigation', tone: 'green' },
        { label: 'On a truck now', value: ds.filter((x) => x.plate).length, icon: 'truck', tone: 'blue' },
        { label: 'Register complete', value: complete + ' / ' + ds.length, icon: 'file', tone: complete === ds.length ? 'green' : 'amber', sub: 'phone, licence, passport' },
      ]} />
      <div style={{ marginBottom: 14 }}>
        <SrcNote>fcl-ops has no driver register: names come from the Trakzee GPS driver field and may have spelling variants. Phone, licence and passport details come from HR — use <b>Complete record</b> on a driver, or import the driver sheet of the master-data template.</SrcNote>
      </div>
      <TableCard id="fcl-drivers" rows={ds} pageSize={15} search={['name', 'plate', 'lastTruck']} searchPlaceholder="Search driver or truck…" onRow={(x) => openDriver(x.id)} defaultSort="lastSeen" defaultDir="desc"
        empty={{ icon: 'users', title: 'No drivers yet', text: 'Drivers appear here once GPS reports them or the driver register is imported.' }}
        filter={{ options: [{ id: 'all', label: 'All' }, { id: 'active', label: 'Driving (48 h)' }, { id: 'idle', label: 'Not seen 48 h' }], fn: (x, f) => (f === 'active' ? /Active/.test(x.status) : !/Active/.test(x.status)) }}
        columns={[
          { key: 'name', label: 'Driver', render: (x) => <Person name={x.name} sub={x.id} /> },
          { key: 'plate', label: 'Current truck', render: (x) => (x.plate ? <span className="mono strong">{x.plate}</span> : <span className="faint">—</span>) },
          { key: 'lastSeen', label: 'Last seen driving', render: (x) => <span className="muted">{ago(x.lastSeen)}</span> },
          { key: 'daysDriven', label: 'Days driven (90 d)', align: 'right' },
          { key: 'trucksDriven', label: 'Trucks driven', align: 'right' },
          { key: 'status', label: 'Status', render: (x) => <Badge tone={/Active/.test(x.status) ? 'green' : 'gray'}>{x.status}</Badge> },
          { key: 'reg', label: 'Register', sort: false, csv: (x) => (x.phone && x.licNo ? 'Complete' : 'Incomplete'), render: (x) => (x.phone && x.licNo ? <Badge tone="green">Complete</Badge> : <Badge tone="amber">Incomplete</Badge>) },
        ]}
        rowMenu={(x) => [
          { label: 'Open profile', icon: 'eye', on: () => openDriver(x.id) },
          ...(x.plate ? [{ label: 'Show truck on map', icon: 'map', on: () => { setUi({ mapFocus: x.plate }); go('tracking'); } } as MenuItem] : []),
        ]} />
    </>
  );
}
