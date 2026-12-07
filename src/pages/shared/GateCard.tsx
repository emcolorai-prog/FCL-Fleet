/* Yard gate: entries and exits of the HQ yard (from the GPS geofence for FCL data).
   Port of X.gateCard / gateModal in the legacy pages-fcl.js. */
import { Badge, Card, Empty, Icon } from '../../components/ui';
import { DataTable } from '../../components/ui/DataTable';
import { openModal } from '../../components/overlays/overlayStore';
import { date, minsText } from '../../lib/format';
import { isFcl, useStore } from '../../store/store';
import { gateEntry } from '../../actions/admin';

function GateLog() {
  const rows = useStore((s) => s.db.gateLog);
  return (
    <DataTable id="gate-all" rows={rows} pageSize={10} search={['plate', 'driver', 'yard', 'reason']}
      filter={{ options: [{ id: 'all', label: 'All' }, { id: 'Entry', label: 'Entries' }, { id: 'Exit', label: 'Exits' }], fn: (x, f) => x.type === f }}
      columns={[
        { key: 'time', label: 'Time', render: (x) => date(x.time, true) },
        { key: 'plate', label: 'Truck', render: (x) => <span className="mono strong">{x.plate}</span> },
        { key: 'type', label: 'Movement', render: (x) => <Badge tone={x.type === 'Entry' ? 'green' : 'blue'}>{x.type}</Badge> },
        { key: 'yard', label: 'Yard' },
        { key: 'driver', label: 'Driver' },
        { key: 'reason', label: 'Reason' },
        { key: 'mins', label: 'Duration', align: 'right', render: (x) => minsText(x.mins) },
      ]} />
  );
}

export const openGateLog = () => openModal({ title: 'Yard gate log', size: 'lg', body: <GateLog /> });

export function GateCard({ limit = 8 }: { limit?: number }) {
  const db = useStore((s) => s.db);
  const g = db.gateLog || [];
  const fcl = isFcl(db);
  const today = new Date().toDateString();
  const t = g.filter((x) => new Date(x.time).toDateString() === today);
  return (
    <Card title="Yard gate" sub={fcl ? 'Entries and exits of the HQ yard geofence, from GPS · last 30 days' : 'Entries and exits recorded at the gate'}
      actions={<><button className="btn sm" onClick={openGateLog}>View all</button><button className="btn sm" onClick={() => gateEntry()}><Icon name="plus" size={14} />Record</button></>}>
      <div className="kv three" style={{ marginBottom: 10 }}>
        <div><div className="k">Entries today</div><div className="v">{t.filter((x) => x.type === 'Entry').length}</div></div>
        <div><div className="k">Exits today</div><div className="v">{t.filter((x) => x.type === 'Exit').length}</div></div>
        <div><div className="k">{fcl ? 'In HQ yard now' : 'Movements (30 d)'}</div><div className="v">{fcl ? db.vehicles.filter((v) => v.inYard).length : g.length}</div></div>
      </div>
      {g.length ? g.slice(0, limit).map((x) => (
        <div key={x.id} className="list-row">
          <span className={'kpi-ic ' + (x.type === 'Entry' ? 'tone-green' : 'tone-blue')} style={{ width: 28, height: 28 }}><Icon name={x.type === 'Entry' ? 'arrowRight' : 'send'} size={13} /></span>
          <div className="grow">
            <div><span className="mono strong">{x.plate}</span> <span className="small muted">{x.type === 'Entry' ? 'entered' : 'left'} {x.yard}</span></div>
            <div className="small muted">{x.driver || '—'} · {x.reason}</div>
          </div>
          <div className="right small">
            <div>{date(x.time, true)}</div>
            <div className="muted">{x.mins != null ? (x.type === 'Exit' ? 'in yard ' : 'away ') + minsText(x.mins) : ''}</div>
          </div>
        </div>
      )) : <Empty icon="building" title="No gate movements" sm />}
    </Card>
  );
}
