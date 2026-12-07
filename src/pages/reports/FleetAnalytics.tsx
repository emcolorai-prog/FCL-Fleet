/* Fleet analytics from the GPS history: reporting period card, KPI row and the General, Overspeed,
   Night driving and Geofence reports. Port of reports-fcl.js periodCard … geofenceTab. */
import { useState } from 'react';
import { Badge, Card, Chips, Icon, Kpis, Seg } from '../../components/ui';
import { TableCard } from '../../components/ui/DataTable';
import { toast } from '../../components/overlays/toast';
import { num } from '../../lib/format';
import { EmptyRow, Faint, Gmap, XlBtn, setRp, xl } from './common';
import { generalBook, geofenceBook, nightBook, overspeedBook } from './books';
import {
  byDayRows, dayRows, dm, dots, firstDay, fmtMs, general, hm, hrs, nights, osOf, periodText, single, snapLabel, today, truckList, visits,
  type Ctx, type Period,
} from './data';

const Pill = ({ label, active, on }: { label: string; active: boolean; on: () => void }) => (
  <button className={'rp-pill' + (active ? ' active' : '')} onClick={on}>{label}</button>
);

/* ---------- reporting period ---------- */
export function PeriodCard({ c, p, withGroup }: { c: Ctx; p: Period; withGroup: boolean }) {
  const { F, s } = c; const min = firstDay(F), max = today(F);
  const trucks = truckList(F);
  const scopeBad = s.scope === 'truck' && !s.truck;
  const custom = s.preset === 'range' || !!s.showRange;
  const [from, setFrom] = useState(s.from || '');
  const [to, setTo] = useState(s.to || '');
  const apply = () => {
    if (!from) return toast('Start date is required', '', 'warn');
    if (!to) return toast('End date is required', '', 'warn');
    if (to < from) return toast('End date cannot be before the start date', '', 'warn');
    setRp({ from, to, showRange: false, preset: 'range' });
  };
  const preset = (v: string) => setRp({ showRange: false, preset: v });
  return (
    <section className="card rp-period"><div className="card-body">
      <div className="rp-row">
        <div><div className="card-title">Reporting period</div><div className="card-sub">Every time on this page and in the exports is East Africa Time (EAT).</div></div>
        <span className="rp-clock"><Icon name="clock" size={14} /> Data to {snapLabel(F)}</span>
      </div>
      <div className="rp-row wrap" style={{ marginTop: 14, gap: 8 }}>
        <Pill label="Yesterday" active={s.preset === 'yesterday'} on={() => preset('yesterday')} />
        <Pill label="Today" active={s.preset === 'today'} on={() => preset('today')} />
        <Pill label="Weekly" active={s.preset === 'week'} on={() => preset('week')} />
        <Pill label="Monthly" active={s.preset === 'month'} on={() => preset('month')} />
        <span className="rp-sep" />
        <label className="rp-lab">Pick a day <input type="date" className="input sm" min={min} max={max} value={s.preset === 'day' && s.day ? s.day : ''}
          onChange={(e) => { if (e.target.value) setRp({ day: e.target.value, showRange: false, preset: 'day' }); }} /></label>
        <Pill label="Custom range" active={custom} on={() => setRp({ showRange: !s.showRange })} />
      </div>
      {custom ? (
        <div className="rp-range">
          <label className="rp-lab">Start date <input type="date" className="input sm" min={min} max={max} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="rp-lab">End date <input type="date" className="input sm" min={min} max={max} value={to} onChange={(e) => setTo(e.target.value)} /></label>
          <button className="btn sm primary" onClick={apply}>Apply range</button>
          {s.preset === 'range' ? <span className="small muted">Custom range: {dots(s.from)} – {dots(s.to)}</span> : null}
        </div>
      ) : null}
      <div className="rp-row wrap" style={{ marginTop: 14, gap: 18, alignItems: 'flex-end' }}>
        <fieldset className="rp-field"><legend>Report scope</legend><Seg items={[{ id: 'fleet', label: 'Whole fleet' }, { id: 'truck', label: 'Single truck' }]} active={s.scope} onPick={(v) => setRp({ scope: v })} /></fieldset>
        {s.scope === 'truck' ? (
          <label className="rp-lab">Truck <select className="input sm" value={s.truck} onChange={(e) => setRp({ truck: e.target.value })}>
            <option value="">Select one truck</option>
            {trucks.map((t) => <option key={t} value={t}>{t}</option>)}
          </select></label>
        ) : null}
        <label className="rp-lab">Speed limit <select className="input sm" value={s.limit} onChange={(e) => setRp({ limit: +e.target.value })}>
          {[80, 85, 90, 100].map((v) => <option key={v} value={v}>{v} km/h</option>)}
        </select></label>
        <label className="rp-lab">Night curfew from <select className="input sm" value={s.curfew} onChange={(e) => setRp({ curfew: +e.target.value })}>
          {[18, 19, 20, 21, 22].map((v) => <option key={v} value={v}>{v}:00</option>)}
        </select></label>
        {withGroup && !single(p) ? (
          <fieldset className="rp-field"><legend>Rows</legend><Seg items={[{ id: 'truck', label: 'One per truck' }, { id: 'day', label: 'Truck per day' }]} active={s.group} onPick={(v) => setRp({ group: v })} /></fieldset>
        ) : null}
      </div>
      <div className={'rp-meta' + (scopeBad ? ' bad' : '')}>
        {scopeBad ? 'Select exactly one truck to run this report.' : `${p.label} · ${periodText(p)} · ${s.scope === 'truck' ? 'single truck ' + s.truck : trucks.length + ' trucks with GPS'} · speed limit ${s.limit} km/h · curfew ${s.curfew}:00`}
      </div>
    </div></section>
  );
}

export function KpiRow({ c, p }: { c: Ctx; p: Period }) {
  const rows = dayRows(c, p); const lim = +c.s.limit; const trucks = new Set(rows.map((r) => r.tid)).size;
  const km = rows.reduce((a, r) => a + r.km, 0); const os = rows.reduce((a, r) => a + osOf(r, lim).length, 0); const nt = nights(c, p);
  return (
    <Kpis items={[
      { label: 'Trucks that moved', value: num(trucks), sub: 'of ' + truckList(c.F).length + ' with GPS', icon: 'truck', tone: 'blue' },
      { label: 'Distance driven', value: num(km) + ' km', sub: rows.length ? num(km / rows.length) + ' km per truck-day' : 'no movement', icon: 'route', tone: 'green' },
      { label: 'Overspeed incidents', value: num(os), sub: 'above ' + lim + ' km/h', icon: 'gauge', tone: os ? 'red' : 'green' },
      { label: 'Night driving', value: num(nt.filter((n) => n.breach).length), sub: 'nights driven after ' + c.s.curfew + ':00', icon: 'moon', tone: nt.length ? 'amber' : 'green' },
    ]} />
  );
}

/* ---------- General ---------- */
export function GeneralTab({ c, p }: { c: Ctx; p: Period }) {
  const { s } = c; const lim = +s.limit; const rows = general(c, p); const byDay = byDayRows(s, p);
  const exp = () => { const b = generalBook(c, p); xl(b.file, b.sheets, b.n); };
  if (!rows.length) return <Card title="General report" sub="No GPS movement in this period" actions={<XlBtn on={exp} disabled />}><EmptyRow s={s} p={p} what="No movement" /></Card>;
  return (
    <TableCard id="rp-general" title="General report" actions={<XlBtn on={exp} />} rows={rows} pageSize={15} search={['plate', 'driver', 'startLoc', 'endLoc']} searchPlaceholder="Search truck, driver, place…" defaultSort="km" defaultDir="desc" exportable={false}
      sub={`${rows.length} ${byDay ? 'truck-days' : 'trucks'} with movement · ${periodText(p)} · locations are the nearest town on the corridor · stops 5–60 min, parking over 60 min · — means the GPS unit does not report ignition`}
      columns={[
        { key: 'plate', label: 'Truck', render: (r) => <><div className="mono strong">{r.plate}</div><div className="cell-sub">{byDay ? dm(r.date) : r.days + ' day' + (r.days > 1 ? 's' : '') + ' active'}</div></> },
        { key: 'driver', label: 'Driver (GPS)', render: (r) => r.driver || '—' },
        { key: 'start', label: 'Start', render: (r) => <><div className="cell-main mono">{r.start}</div><div className="cell-sub"><Gmap lat={r.sLat} lng={r.sLng} label={r.startLoc} /></div></> },
        { key: 'end', label: 'End', render: (r) => <><div className="cell-main mono">{r.end}</div><div className="cell-sub"><Gmap lat={r.eLat} lng={r.eLng} label={r.endLoc} /></div></> },
        { key: 'mot', label: 'Engine · motion h', align: 'right', render: (r) => <>{r.eng == null ? <Faint title="This GPS unit does not report ignition">—</Faint> : r.eng} · {r.mot}</> },
        { key: 'km', label: 'Total km', align: 'right', render: (r) => <span className="strong">{num(r.km)}</span> },
        { key: 'mx', label: 'Max speed', align: 'right', render: (r) => (r.mx > lim ? <Badge tone="red" nodot>{r.mx} km/h</Badge> : r.mx + ' km/h') },
        { key: 'os', label: 'Overspeed', align: 'right', render: (r) => (r.os ? <Badge tone="red" nodot>{r.os}</Badge> : <Faint>0</Faint>) },
        { key: 'stops', label: 'Stops · parking', align: 'right', render: (r) => r.stops + ' · ' + r.parks },
        { key: 'bd', label: 'Breakdowns', align: 'right', render: (r) => (r.bd ? <Badge tone="amber" nodot>{r.bd}</Badge> : <Faint>0</Faint>) },
      ]} />
  );
}

/* ---------- Overspeed ---------- */
export function OverspeedTab({ c, p }: { c: Ctx; p: Period }) {
  const { s } = c; const lim = +s.limit; const rows = general(c, p).filter((r) => r.os > 0); const byDay = byDayRows(s, p);
  const exp = () => { const b = overspeedBook(c, p); xl(b.file, b.sheets, b.n); };
  if (!rows.length) return <Card title="Overspeed" sub={'Limit ' + lim + ' km/h'} actions={<XlBtn on={exp} disabled />}><EmptyRow s={s} p={p} what={'No overspeeding above ' + lim + ' km/h'} /></Card>;
  return (
    <TableCard id="rp-os" title="Overspeed" actions={<XlBtn on={exp} />} rows={rows} pageSize={15} search={['plate', 'driver']} defaultSort="mx" defaultDir="desc" exportable={false}
      sub={`Ranked highest → lowest speed · limit ${lim} km/h · an incident is a run of consecutive GPS readings above the limit (readings are about 6 min apart)`}
      columns={[
        { key: 'plate', label: 'Truck', render: (r) => <><div className="mono strong">{r.plate}</div><div className="cell-sub">{byDay ? dm(r.date) : r.days + ' days active'}</div></> },
        { key: 'driver', label: 'Driver (GPS)', render: (r) => r.driver || '—' },
        { key: 'km', label: 'Total km', align: 'right', render: (r) => num(r.km) },
        { key: 'mx', label: 'Highest speed', align: 'right', render: (r) => <Badge tone="red" nodot>{r.mx} km/h</Badge> },
        { key: 'os', label: 'Incidents', align: 'right', render: (r) => <span className="strong">{r.os}</span> },
        { key: 'osMin', label: 'Time over limit', align: 'right', render: (r) => <span style={{ color: 'var(--red)' }}>{r.osMin} min</span> },
        { key: 'list', label: 'When', sort: false, render: (r) => (
          <div className="rp-chips">
            {r.osList.slice(0, 4).map((x, i) => <span key={i} className="rp-chip">{(byDay ? '' : dm(x.d) + ' ') + hm(x.o[0])} · {x.o[2]} km/h</span>)}
            {r.osList.length > 4 ? <span className="rp-chip more">+{r.osList.length - 4} more</span> : null}
          </div>
        ) },
      ]} />
  );
}

/* ---------- Night driving ---------- */
export function NightTab({ c, p }: { c: Ctx; p: Period }) {
  const { s } = c; const cf = +s.curfew; const rows = nights(c, p);
  const exp = () => { const b = nightBook(c, p); xl(b.file, b.sheets, b.n); };
  if (!rows.length) return <Card title="Night driving" sub={'After ' + cf + ':00'} actions={<XlBtn on={exp} disabled />}><EmptyRow s={s} p={p} what={'No night driving after ' + cf + ':00'} /></Card>;
  const br = rows.filter((r) => r.breach).length;
  return (
    <TableCard id="rp-night" title="Night driving" actions={<XlBtn on={exp} />} rows={rows} pageSize={15} search={['plate', 'driver']} defaultSort="date" defaultDir="desc" exportable={false}
      sub={`${br} curfew breach${br === 1 ? '' : 'es'} · ${rows.length - br} short move${rows.length - br === 1 ? '' : 's'} under 5 km · movement after ${cf}:00 EAT, parked trucks and GPS drift excluded`}
      columns={[
        { key: 'date', label: 'Night of', render: (r) => dm(r.date) },
        { key: 'plate', label: 'Truck', render: (r) => <span className="mono strong">{r.plate}</span> },
        { key: 'driver', label: 'Driver (GPS)', render: (r) => r.driver || '—' },
        { key: 'first', label: 'First move', render: (r) => <span className="mono">{hm(r.first)}</span> },
        { key: 'last', label: 'Last move', render: (r) => <><span className="mono">{hm(r.last)}</span>{r.last >= 23 * 60 + 40 ? <div className="cell-sub">continued past midnight</div> : null}</> },
        { key: 'km', label: 'km after curfew', align: 'right', render: (r) => <span className="strong">{r.km}</span> },
        { key: 'mx', label: 'Max speed', align: 'right', render: (r) => r.mx + ' km/h' },
        { key: 'breach', label: 'Curfew', sortVal: (r) => (r.breach ? 1 : 0), render: (r) => (r.breach ? <Badge tone="red">Drove until {hm(r.last)}</Badge> : <Badge tone="amber">Short move · stopped {hm(r.last)}</Badge>) },
      ]} />
  );
}

/* ---------- Geofence ---------- */
export function GeofenceTab({ c, p }: { c: Ctx; p: Period }) {
  const { s } = c; const all = visits(c, p); const rows = all.filter((v) => s.zone === 'all' || v.kind.toLowerCase() === s.zone);
  const flag = (v: (typeof all)[number]) => (v.kind === 'Border' ? (v.dur > 72 ? 'red' : v.dur > 24 ? 'amber' : null) : null);
  const bord = all.filter((v) => v.kind === 'Border' && v.exit);
  const exp = () => { const b = geofenceBook(c, p); xl(b.file, b.sheets, b.n); };
  if (!all.length) return <Card title="Geofence" actions={<XlBtn on={exp} disabled />}><EmptyRow s={s} p={p} what="No geofence visits" /></Card>;
  const tiles: [string, string | number][] = [
    ['Visits', all.length], ['Border crossings completed', bord.length],
    ['Average border time', bord.length ? hrs(bord.reduce((a, v) => a + v.dur * 60, 0) / bord.length) + ' h' : '—'],
    ['Longest at a border', bord.length ? Math.max(...bord.map((v) => v.dur)) + ' h' : '—'],
    ['Inside a zone at data time', all.filter((v) => !v.exit).length],
  ];
  return (
    <>
      <div className="rp-mini">{tiles.map(([k, v]) => <div key={k}><div className="k">{k}</div><div className="v">{String(v)}</div></div>)}</div>
      <div style={{ margin: '12px 0' }}>
        <Chips items={[{ id: 'all', label: 'All zones', count: all.length }, { id: 'yard', label: 'Yard', count: all.filter((v) => v.kind === 'Yard').length }, { id: 'border', label: 'Border', count: all.filter((v) => v.kind === 'Border').length }]} active={s.zone} onPick={(v) => setRp({ zone: v })} />
      </div>
      <TableCard id="rp-geo" title="Geofence visits" actions={<XlBtn on={exp} />} rows={rows} pageSize={15} search={['plate', 'zone']} defaultSort="entry" defaultDir="desc" exportable={false}
        sub="FCL's geofences: HQ yard, Tunduma, Nakonde, Kasumbalesa / Sakania · border time over 24 h amber, over 72 h red · loading and offloading sites need geofences from FCL"
        columns={[
          { key: 'plate', label: 'Truck', render: (v) => <span className="mono strong">{v.plate}</span> },
          { key: 'zone', label: 'Geofence' },
          { key: 'kind', label: 'Kind', render: (v) => <span className={'rp-kind ' + v.kind.toLowerCase()}>{v.kind}</span> },
          { key: 'entry', label: 'Entry', render: (v) => <span className="mono">{fmtMs(v.entry)}</span> },
          { key: 'exit', label: 'Exit', sortVal: (v) => v.exit || 9e15, render: (v) => (v.exit ? <span className="mono">{fmtMs(v.exit)}</span> : <Badge tone="blue">Still inside</Badge>) },
          { key: 'dur', label: 'Duration', align: 'right', render: (v) => { const f = flag(v); return f ? <Badge tone={f} nodot>{v.dur} h</Badge> : v.dur + ' h'; } },
          { key: 'mov', label: 'Moving inside', align: 'right', render: (v) => v.mov + ' h' },
        ]} />
    </>
  );
}
