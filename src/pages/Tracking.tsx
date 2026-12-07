/* Live tracking: real GPS positions on the Dar es Salaam – Kolwezi corridor.
   Port of the FCL tracking view (pages-fcl.js). View state (filter, search, focus, zoom, map
   style) is kept in the store, so it survives navigation and other pages can focus a truck. */
import { useRef } from 'react';
import { Badge, Btn, Card, Chips, Empty, Icon, Kpis, PageHead } from '../components/ui';
import { CorridorMap, BASE_VB, VB_RATIO, type MapTheme } from '../components/map/CorridorMap';
import { openForm } from '../components/overlays/Overlays';
import { openMenu } from '../components/overlays/overlayStore';
import { toast } from '../components/overlays/toast';
import { csvDownload } from '../actions/common';
import { checkpointView, openTrip } from '../actions/trips';
import { openVehicle } from '../actions/fleet';
import { BorderCard } from './Dashboard';
import { GateCard, openGateLog } from './shared/GateCard';
import { ago, num, sum } from '../lib/format';
import { ACTIVE, DayBadge, MAP_COLORS, mapStatus, tstatTone } from '../lib/trips';
import { isFcl, setUi, useStore } from '../store/store';
import type { Vehicle } from '../data/types';

type VB = [number, number, number, number];

const ALERT_LABEL: Record<string, string> = { gps_silence: 'GPS silent', loaded_no_active_trip: 'Loaded, no active trip', border_crossing_conflict: 'Border crossing conflict', location_conflict: 'Location conflict' };

export function Tracking() {
  const db = useStore((s) => s.db);
  const F = useStore((s) => s.F);
  const ui = useStore((s) => s.ui);
  const appTheme = useStore((s) => s.prefs.theme);
  const wrapRef = useRef<HTMLDivElement>(null);

  if (!isFcl(db) || !F) {
    return (
      <>
        <PageHead section="Overview" title="Live tracking" />
        <div className="card"><Empty icon="map" title="No GPS data" text="Connect a GPS provider or load the FCL snapshot to see trucks on the map." /></div>
      </>
    );
  }

  const driverName = (v: Vehicle) => db.drivers.find((d) => d.id === v.driverId)?.name || '';
  const vs = db.vehicles.filter((v) => v.x != null);
  const f: string = ui.mapFilter || 'all';
  const q = String(ui.mapQ || '').toLowerCase();
  const vb: VB = ui.mapVB || BASE_VB;
  const theme: MapTheme = ui.mapTheme || (appTheme === 'dark' ? 'dark' : 'light');
  const cnt = (s: string) => vs.filter((v) => mapStatus(v) === s).length;
  const list = vs
    .filter((v) => f === 'all' || mapStatus(v) === f)
    .filter((v) => !q || v.plate.toLowerCase().includes(q) || (v.near && v.near.name.toLowerCase().includes(q)) || driverName(v).toLowerCase().includes(q))
    .sort((a, b) => (b.speed || 0) - (a.speed || 0));
  const focus = ui.mapFocus ? vs.find((v) => v.plate === ui.mapFocus) : undefined;

  const zoom = (k: number) => {
    const cx = vb[0] + vb[2] / 2, cy = vb[1] + vb[3] / 2;
    const w = Math.max(200, Math.min(BASE_VB[2], vb[2] * k)), h = w * VB_RATIO;
    setUi({ mapVB: w >= BASE_VB[2] ? null : [cx - w / 2, cy - h / 2, w, h] });
  };
  const zoomVB = (v: Vehicle): VB => [v.x! - 160, v.y! - 160 * VB_RATIO, 320, 320 * VB_RATIO];
  const focusOn = (v: Vehicle) => setUi({ mapFocus: v.plate, mapVB: zoomVB(v) });

  const playback = () =>
    openForm({
      title: 'Route playback · last 24 h', icon: 'play', submit: 'Show route',
      fields: [{ name: 'plate', label: 'Truck', type: 'select', options: vs.map((v) => v.plate), value: focus ? focus.plate : vs[0]?.plate }],
      onSubmit: (x) => {
        const v = vs.find((y) => y.plate === x.plate);
        setUi(v ? { mapFocus: x.plate, mapVB: zoomVB(v) } : { mapFocus: x.plate });
        toast('Showing last 24 h', x.plate + ' · orange line on the map', 'info');
      },
    });
  const exportPositions = () =>
    csvDownload('fcl-positions.csv', vs.map((v) => ({ ...v, status2: mapStatus(v), nearN: v.near && v.near.name, drv: driverName(v) })), [
      { key: 'plate', label: 'Truck' }, { key: 'status2', label: 'Status' }, { key: 'lat', label: 'Lat' }, { key: 'lng', label: 'Lng' }, { key: 'speed', label: 'Speed km/h' },
      { key: 'nearN', label: 'Near' }, { key: 'drv', label: 'Driver' }, { key: 'lastPing', label: 'Last fix (UTC)' }, { key: 'km24', label: 'km 24h' },
    ]);
  const silent = db.vehicles.filter((v) => v.gps !== 'Online');

  return (
    <>
      <PageHead section="Overview" title="Live tracking" sub={'Trakzee GPS · real positions on the Dar es Salaam – Kolwezi corridor · last fix ' + ago(F.meta.gpsTo)}
        actions={<>
          <Btn icon="building" onClick={openGateLog}>Gate log</Btn>
          <Btn icon="play" onClick={playback}>Route playback (24 h)</Btn>
          <Btn icon="download" cls="primary" onClick={exportPositions}>Export positions</Btn>
        </>} />
      <Kpis items={[
        { label: 'Moving now', value: cnt('Moving'), icon: 'navigation', tone: 'blue', sub: 'speed above 5 km/h' },
        { label: 'Stopped', value: cnt('Stopped') + cnt('Loading'), icon: 'clock', tone: 'gray', sub: cnt('Loading') + ' loading / waiting documents' },
        { label: 'Inside a border zone', value: cnt('At border'), icon: 'flag', tone: 'purple', sub: 'Tunduma avg ' + Math.round(F.borderStats.Tunduma?.avg || 0) + ' h' },
        { label: 'Workshop / breakdown', value: db.vehicles.filter((v) => ['Workshop', 'Breakdown'].includes(v.status)).length, icon: 'wrench', tone: 'amber', sub: db.vehicles.filter((v) => v.status === 'Workshop').length + ' workshop · ' + db.vehicles.filter((v) => v.status === 'Breakdown').length + ' breakdown' },
        { label: 'No GPS fix > 6 h', value: silent.length, icon: 'alert', tone: 'red', sub: silent.map((v) => v.plate).slice(0, 3).join(', ') },
        { label: 'Distance last 24 h', value: num(sum(vs, (v) => v.km24)) + ' km', icon: 'gauge', tone: 'green' },
      ]} />
      <div className="grid" style={{ gridTemplateColumns: 'minmax(0,320px) minmax(0,1fr)', marginBottom: 16 }}>
        <section className="card" style={{ display: 'flex', flexDirection: 'column', height: 0, minHeight: '100%' }}>
          <div style={{ padding: 14, borderBottom: '1px solid var(--border)' }} className="col gap-12">
            <div className="input-icon">
              <Icon name="search" size={16} />
              <input id="map-q" className="input sm" placeholder="Find truck, place or driver…" aria-label="Find truck, place or driver" value={ui.mapQ || ''} onChange={(e) => setUi({ mapQ: e.target.value })} />
            </div>
            <Chips active={f} onPick={(x) => setUi({ mapFilter: x })} items={[
              { id: 'all', label: 'All on map', count: vs.length }, { id: 'Moving', label: 'Moving', count: cnt('Moving') }, { id: 'Stopped', label: 'Stopped', count: cnt('Stopped') },
              { id: 'At border', label: 'Border', count: cnt('At border') }, { id: 'Loading', label: 'Loading', count: cnt('Loading') }, { id: 'Workshop', label: 'Workshop', count: cnt('Workshop') },
              { id: 'Breakdown', label: 'Breakdown', count: cnt('Breakdown') }, { id: 'GPS silent', label: 'Silent', count: cnt('GPS silent') },
            ]} />
          </div>
          <div style={{ overflowY: 'auto', flex: 1 }}>
            {list.map((v) => {
              const s = mapStatus(v);
              return (
                <div key={v.id} className="list-row" role="button" tabIndex={0} style={{ padding: '10px 14px', cursor: 'pointer', background: ui.mapFocus === v.plate ? 'var(--brand-50)' : undefined }}
                  onClick={() => focusOn(v)} onKeyDown={(e) => e.key === 'Enter' && focusOn(v)}>
                  <span style={{ width: 10, height: 10, borderRadius: '50%', background: MAP_COLORS[s], flex: 'none' }} />
                  <div className="grow">
                    <div className="row-between"><span className="mono strong">{v.plate}</span><span className="xs muted">{(v.speed || 0) > 5 ? v.speed + ' km/h' : ago(v.lastPing)}</span></div>
                    <div className="small muted" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s} · near {v.near ? v.near.name : '—'}</div>
                    {['Workshop', 'Breakdown'].includes(s) && (v.speed || 0) > 5 ? <div className="xs tx-amber strong">GPS shows moving · tracker says {s.toLowerCase()}</div> : null}
                  </div>
                </div>
              );
            })}
            {!list.length ? <Empty icon="search" title="No trucks match" sm /> : null}
          </div>
        </section>
        <section className="card" style={{ padding: 12 }}>
          <div ref={wrapRef} className={'map-wrap ' + theme} id="mapwrap">
            <CorridorMap vehicles={db.vehicles} filter={f} focus={ui.mapFocus || null} vb={vb} theme={theme} labels={ui.mapLabels !== false} onPick={(plate) => setUi({ mapFocus: plate })} />
            <div className="map-ctrl">
              <button title="Zoom in" aria-label="Zoom in" onClick={() => zoom(0.7)}><Icon name="plus" size={16} /></button>
              <button title="Zoom out" aria-label="Zoom out" onClick={() => zoom(1.43)}><Icon name="minus" size={16} /></button>
              <button title="Reset view" aria-label="Reset view" onClick={() => setUi({ mapVB: null, mapFocus: null })}><Icon name="refresh" size={15} /></button>
              <button title={theme === 'dark' ? 'Light map' : 'Dark map'} aria-label={'Switch map to ' + (theme === 'dark' ? 'light' : 'dark') + ' style'} onClick={() => setUi({ mapTheme: theme === 'dark' ? 'light' : 'dark' })}>
                <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={15} />
              </button>
              <button title="Layers" aria-label="Layers" onClick={(e) => openMenu(e.currentTarget, [
                { head: 'Layers' },
                { label: 'Place labels', icon: 'pin', check: ui.mapLabels !== false, on: () => setUi({ mapLabels: ui.mapLabels === false }) },
                { label: 'Geofences (HQ, borders)', icon: 'layers', check: true, on: () => toast('Geofences', 'HQ yard, Tunduma, Nakonde and Kasumbalesa/Sakania are drawn from fcl-ops', 'info') },
              ])}><Icon name="layers" size={15} /></button>
              <button title="Fullscreen" aria-label="Fullscreen" onClick={() => wrapRef.current?.requestFullscreen?.()}><Icon name="maximize" size={15} /></button>
            </div>
            <div className="map-legend">{Object.entries(MAP_COLORS).map(([k, c]) => <span key={k}><i style={{ background: c }} />{k}</span>)}</div>
            {focus ? <FocusCard v={focus} vb={vb} driver={driverName(focus)} /> : null}
          </div>
        </section>
      </div>
      <div className="grid g-3">
        <GateCard limit={6} />
        <BorderCard />
        <AlertsCard />
      </div>
    </>
  );
}

function FocusCard({ v, vb, driver }: { v: Vehicle; vb: VB; driver: string }) {
  const trips = useStore((s) => s.db.trips);
  const px = ((v.x! - vb[0]) / vb[2]) * 100, py = ((v.y! - vb[1]) / vb[3]) * 100;
  const t = trips.find((x) => x.plate === v.plate && ACTIVE.includes(x.status));
  const s = mapStatus(v);
  return (
    <div className="map-pop" style={{ left: Math.min(80, Math.max(2, px)) + '%', top: Math.min(70, py) + '%' }}>
      <div className="row-between">
        <span className="mono strong">{v.plate}</span>
        <button className="icon-btn" style={{ width: 24, height: 24 }} aria-label="Close" onClick={() => setUi({ mapFocus: null })}><Icon name="x" size={14} /></button>
      </div>
      <div className="small muted">{driver || 'Driver not reported'} · {v.owner}</div>
      <div className="small" style={{ margin: '6px 0' }}>{s}{(v.speed || 0) > 5 ? ' · ' + v.speed + ' km/h' : ''} · near {v.near ? v.near.name : '—'}</div>
      <div className="kv" style={{ gridTemplateColumns: '1fr 1fr', gap: 6, marginBottom: 8 }}>
        <div><div className="k">Last fix</div><div className="v small">{ago(v.lastPing)}</div></div>
        <div><div className="k">Today / 24 h</div><div className="v small">{num(v.km24)} km</div></div>
        <div><div className="k">Last moved</div><div className="v small">{v.lastMove ? ago(v.lastMove) : '—'}</div></div>
        <div><div className="k">Position</div><div className="v small mono">{v.lat != null && v.lng != null ? v.lat.toFixed(3) + ', ' + v.lng.toFixed(3) : '—'}</div></div>
      </div>
      {t ? <div className="row" style={{ marginBottom: 8, gap: 6 }}><DayBadge t={t} /><Badge tone={tstatTone(t.tstatus)}>{t.tstatus}</Badge></div> : null}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        {t ? <><button className="btn xs primary" onClick={() => openTrip(t.id)}>Trip</button><button className="btn xs" onClick={() => checkpointView(t)}>Checkpoints</button></> : null}
        <button className="btn xs" onClick={() => openVehicle(v.plate)}>Truck</button>
        <a className="btn xs" target="_blank" rel="noopener noreferrer" href={`https://www.google.com/maps?q=${v.lat},${v.lng}`}>Google Maps</a>
      </div>
    </div>
  );
}

function AlertsCard() {
  const alerts: { type: string; sev?: string; msg?: string; created: string; resolved?: string | null }[] = useStore((s) => s.F?.alerts) || [];
  const open = alerts.filter((a) => !a.resolved).sort((a, b) => (a.created < b.created ? 1 : -1));
  return (
    <Card title="Open alerts" sub={'Raised by fcl-ops checks · ' + alerts.length + ' in total'}>
      {open.length ? open.slice(0, 7).map((a, i) => (
        <div key={a.created + i} className="list-row" style={{ alignItems: 'flex-start' }}>
          <span className={'kpi-ic ' + (a.sev === 'red' ? 'tone-red' : 'tone-amber')} style={{ width: 28, height: 28 }}><Icon name="alert" size={13} /></span>
          <div className="grow">
            <div className="strong small">{ALERT_LABEL[a.type] || a.type}</div>
            <div className="small muted" style={{ lineHeight: 1.4 }}>{String(a.msg || '').replace(/\bT(\d{3})([A-Z]{3})\b/g, 'T $1 $2')}</div>
            <div className="xs faint">{ago(a.created)}</div>
          </div>
        </div>
      )) : <Empty icon="checkCircle" title="No open alerts" sm />}
    </Card>
  );
}
