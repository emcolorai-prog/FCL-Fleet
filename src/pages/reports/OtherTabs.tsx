/* Driver performance, Fleet status (latest GPS) and Transit position. Port of reports-fcl.js
   driverTab, statusTab and transitTab. */
import { Badge, Card, Chips, Empty, Icon, Kpis, Progress } from '../../components/ui';
import { TableCard } from '../../components/ui/DataTable';
import { closeAll, openModal } from '../../components/overlays/overlayStore';
import { showOnMap } from '../../actions/trips';
import type { Db, FclRaw } from '../../data/types';
import { num } from '../../lib/format';
import { EmptyRow, Gmap, XlBtn, setRp, xl } from './common';
import { driverBook, going, ret, statusBook, statusRows, transitBook } from './books';
import { NONPERF, TRANSIT_STAGES, driverPerf, fmtMs, snapLabel, transitData, type Ctx, type DriverPerf, type Period, type TransitRow } from './data';

/* ---------- Driver performance ---------- */
const low = (d: DriverPerf) => ['C', 'D', 'F'].includes(d.grade);

function DriverCard({ d }: { d: DriverPerf }) {
  return (
    <div className="rp-dcard">
      <div className="rp-row">
        <div style={{ minWidth: 0 }}><div className="strong rp-ellip">{d.name}</div><div className="cell-sub mono">{d.trucks.join(' · ')}</div></div>
        <span className={'rp-grade g' + d.grade}>{d.grade}</span>
      </div>
      <div className="rp-score"><b>{d.score}</b>/100</div>
      <Progress p={d.score} color={d.score >= 80 ? 'var(--green)' : d.score >= 70 ? 'var(--amber)' : 'var(--red)'} />
      <div className="rp-dstats">
        <div><span>Distance</span><b>{num(d.km)} km</b></div>
        <div><span>Days driven</span><b>{d.days}</b></div>
        <div><span>Overspeed</span><b className={d.os ? 'red' : ''}>{d.os} <small>({d.osRate}/1,000 km)</small></b></div>
        <div><span>Night drives</span><b className={d.nights ? 'amber' : ''}>{d.nights}</b></div>
      </div>
      <div className="cell-sub" style={{ marginTop: 8 }}>Top speed {d.mx} km/h</div>
    </div>
  );
}

export function DriverTab({ c, p }: { c: Ctx; p: Period }) {
  const { s } = c; const all = driverPerf(c, p);
  const rows = all.filter((d) => s.dgrade === 'all' || low(d)).sort((a, b) => a.score - b.score || b.km - a.km);
  const avg = all.length ? Math.round(all.reduce((a, d) => a + d.score, 0) / all.length) : null;
  const exp = () => { const b = driverBook(c, p); xl(b.file, b.sheets, b.n); };
  return (
    <>
      <Kpis items={[
        { label: 'Drivers analysed', value: num(all.length), sub: 'named on the GPS units', icon: 'users', tone: 'blue' },
        { label: 'Overspeed incidents', value: num(all.reduce((a, d) => a + d.os, 0)), sub: 'above ' + s.limit + ' km/h', icon: 'gauge', tone: 'red' },
        { label: 'Night drives', value: num(all.reduce((a, d) => a + d.nights, 0)), sub: 'after ' + s.curfew + ':00, 5 km or more', icon: 'moon', tone: 'amber' },
        { label: 'Average score', value: avg == null ? '—' : avg + '/100', sub: all.filter((d) => ['A', 'B'].includes(d.grade)).length + ' drivers graded A or B', icon: 'star', tone: 'green' },
      ]} />
      <div className="rp-row wrap" style={{ margin: '16px 0 12px', gap: 10 }}>
        <Chips items={[{ id: 'all', label: 'All drivers', count: all.length }, { id: 'low', label: 'Needs attention (C or below)', count: all.filter(low).length }]} active={s.dgrade} onPick={(v) => setRp({ dgrade: v })} />
        <span style={{ flex: 1 }} />
        <XlBtn on={exp} disabled={!all.length} />
      </div>
      {rows.length ? <div className="rp-dgrid">{rows.map((d) => <DriverCard key={d.id} d={d} />)}</div> : <Card><EmptyRow s={s} p={p} what={s.dgrade === 'all' ? 'No driver activity' : 'No drivers below grade B'} /></Card>}
      <div className="src-note" style={{ marginTop: 14 }}><Icon name="info" size={14} /><span>How the score works: start at 100, minus 8 for every overspeed incident per 1,000 km driven (max 40), minus 6 for every night drive after the curfew per 10 days driven (max 30), minus 10 if the top speed reached 100 km/h. Using rates keeps long-distance drivers comparable with short-distance ones. Grades: A 90+, B 80+, C 70+, D 60+, F below 60. Driver names come from the GPS units, so a driver who did not log in on the unit is not counted. The weights are a proposal for FCL to adjust.</span></div>
    </>
  );
}

/* ---------- Fleet status (latest GPS) ---------- */
export function StatusTab({ F, db, fstat }: { F: FclRaw; db: Db; fstat?: string }) {
  const vs = db.vehicles.filter((v) => v.lat != null);
  const speed = (v: { speed: number | null }) => v.speed || 0;
  const moving = vs.filter((v) => speed(v) > 5), over = vs.filter((v) => speed(v) > 80);
  const f = fstat || 'all';
  const rows = statusRows(F, db, f);
  const exp = () => { const b = statusBook(F, db, f); xl(b.file, b.sheets, b.n); };
  const old = (m: number) => (m > 1440 ? Math.round(m / 1440) + ' d' : Math.round(m / 60) + ' h');
  return (
    <>
      <div className="rp-banner"><Icon name="activity" size={16} /><b>GPS · latest positions</b><span>{moving.length} moving</span><span>{vs.length - moving.length} stopped</span><span>{vs.length} tracked</span><span className="muted">positions as of {snapLabel(F)} (FCL export) · a live feed starts once FCL gives Trakzee API access</span></div>
      <Kpis items={[
        { label: 'Trucks tracked', value: num(vs.length), sub: 'with a GPS position', icon: 'truck', tone: 'blue' },
        { label: 'Moving', value: num(moving.length), sub: 'above 5 km/h at the last fix', icon: 'navigation', tone: 'green' },
        { label: 'Over 80 km/h', value: num(over.length), sub: 'at the last fix', icon: 'gauge', tone: over.length ? 'red' : 'green' },
        { label: 'Distance, last 24 h', value: num(vs.reduce((a, v) => a + (v.km24 || 0), 0)) + ' km', sub: 'whole fleet', icon: 'route', tone: 'gray' },
      ]} />
      <div style={{ margin: '14px 0 12px' }}>
        <Chips items={[{ id: 'all', label: 'All', count: vs.length }, { id: 'over', label: 'Over 80', count: over.length }, { id: 'moving', label: 'Moving', count: moving.length }, { id: 'stopped', label: 'Stopped', count: vs.length - moving.length }]} active={f} onPick={(v) => setRp({ fstat: v })} />
      </div>
      <TableCard id="rp-status" title="Fleet status" sub={`Showing ${rows.length} of ${vs.length} trucks · sorted by speed · click a truck to see it on the map`} actions={<XlBtn on={exp} disabled={!rows.length} />}
        rows={rows} pageSize={15} search={['plate', 'drv', 'loc']} defaultSort="speed" defaultDir="desc" exportable={false} onRow={(v) => showOnMap(v.plate)}
        columns={[
          { key: 'plate', label: 'Truck', render: (v) => <><span className={'rp-dot' + (speed(v) > 5 ? ' on' : '')} /><span className="mono strong">{v.plate}</span></> },
          { key: 'drv', label: 'Driver (GPS)' },
          { key: 'speed', label: 'Speed', align: 'right', render: (v) => <Badge tone={speed(v) > 80 ? 'red' : speed(v) > 5 ? 'green' : 'gray'} nodot>{num(v.speed)} km/h</Badge> },
          { key: 'km24', label: 'km 24 h', align: 'right', render: (v) => (v.km24 == null ? '—' : num(v.km24)) },
          { key: 'loc', label: 'Location', render: (v) => (v.lat != null && v.lng != null ? <Gmap lat={v.lat} lng={v.lng} label={v.loc} /> : v.loc) },
          { key: 'age', label: 'Last fix', render: (v) => <><span className="mono">{v.fix ? fmtMs(v.fix) : '—'}</span>{v.age > 30 && isFinite(v.age) ? <span className="small" style={{ color: 'var(--amber)' }}> · {old(v.age)} old</span> : null}</> },
          { key: 'map', label: '', sort: false, csv: false, render: (v) => <button className="btn xs" onClick={(e) => { e.stopPropagation(); showOnMap(v.plate); }}><Icon name="map" size={13} /><span>Map</span></button> },
        ]} />
    </>
  );
}

/* ---------- Transit position ---------- */
function openTrucks(label: string, list: TransitRow[]) {
  openModal({
    title: label, sub: list.length + ' truck' + (list.length > 1 ? 's' : ''),
    body: (
      <div className="list">
        {list.map((x) => (
          <div key={x.plate} className="list-row">
            <span className="mono strong" style={{ minWidth: 96 }}>{x.plate}</span>
            <span className="grow small">{[x.client, x.near && 'near ' + x.near, x.day != null && 'day ' + x.day, x.tstatus].filter(Boolean).join(' · ')}</span>
            <button className="btn xs" onClick={() => { closeAll(); showOnMap(x.plate); }}><Icon name="map" size={13} /><span>Map</span></button>
          </div>
        ))}
      </div>
    ),
  });
}
const Cell = ({ list, label }: { list: TransitRow[]; label: string }) =>
  list.length ? <button className="rp-num" title={list.map((x) => x.plate).join(', ')} onClick={() => openTrucks(label, list)}>{list.length}</button> : <span className="faint">0</span>;

const Row = ({ name, list, cls }: { name: string; list: TransitRow[]; cls?: string }) => (
  <tr className={cls || ''}><td>{name}</td><td className="r"><Cell list={going(list)} label={name + ' · going'} /></td><td className="r"><Cell list={ret(list)} label={name + ' · return'} /></td><td className="r strong"><Cell list={list} label={name} /></td></tr>
);

export function TransitTab({ F, db }: { F: FclRaw; db: Db }) {
  const data = transitData(F, db);
  const perf = data.filter((x) => !x.np), np = data.filter((x) => x.np);
  const exp = () => { const b = transitBook(F, db); xl(b.file, b.sheets, b.n); };
  if (!data.length) return <Card title="Transit position"><Empty icon="truck" title="No trucks in the data" sm /></Card>;
  return (
    <Card title="Transit position" actions={<XlBtn on={exp} />}
      sub={`Where every truck is on the Dar es Salaam – Kolwezi corridor · built from GPS positions and the tracking report as of ${snapLabel(F)} · click a number to see the trucks`}>
      <div className="tbl-wrap">
        <table className="tbl rp-matrix">
          <thead><tr><th>Stage</th><th className="r">Going</th><th className="r">Return</th><th className="r">Trucks</th></tr></thead>
          <tbody>
            {TRANSIT_STAGES.map((st) => <Row key={st} name={st} list={perf.filter((x) => x.stage === st)} />)}
            <Row name="TOTAL" list={perf} cls="tot" />
            <tr className="band"><td colSpan={4}>NON-PERFORMING UNITS</td></tr>
            {NONPERF.map((n) => <tr key={n}><td>{n}</td><td className="r faint">—</td><td className="r faint">—</td><td className="r strong"><Cell list={np.filter((x) => x.np === n)} label={n} /></td></tr>)}
            <tr className="tot"><td>TOTAL</td><td /><td /><td className="r"><Cell list={np} label="Non-performing units" /></td></tr>
            <tr className="grand"><td>GRAND TOTAL</td><td /><td /><td className="r"><Cell list={data} label="All trucks" /></td></tr>
          </tbody>
        </table>
      </div>
    </Card>
  );
}
