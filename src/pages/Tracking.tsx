/* Live tracking: real GPS positions on the Dar es Salaam – Kolwezi corridor.
   Port of the FCL tracking view (pages-fcl.js). View state (filter, search, focus, zoom, map
   style) is kept in the store, so it survives navigation and other pages can focus a truck. */
import { useRef } from 'react';
import { Badge, Btn, Card, Chips, Empty, Icon, Kpis, PageHead } from '../components/ui';
import { LiveMap, SPEED_BANDS, bearing, routeStops, type LiveMapApi, type MapBase, type MapTheme, type TrailPt } from '../components/map/LiveMap';
import type { IconName } from '../components/ui/iconPaths';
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

const ALERT_LABEL: Record<string, string> = { gps_silence: 'GPS silent', loaded_no_active_trip: 'Loaded, no active trip', border_crossing_conflict: 'Border crossing conflict', location_conflict: 'Location conflict' };

export function Tracking() {
  const db = useStore((s) => s.db);
  const F = useStore((s) => s.F);
  const ui = useStore((s) => s.ui);
  const appTheme = useStore((s) => s.prefs.theme);
  const wrapRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LiveMapApi>(null);

  if (!isFcl(db) || !F) {
    return (
      <>
        <PageHead section="Overview" title="Live map" />
        <div className="card"><Empty icon="map" title="No GPS data" text="Connect a GPS provider or load the FCL snapshot to see trucks on the map." /></div>
      </>
    );
  }

  const driverName = (v: Vehicle) => db.drivers.find((d) => d.id === v.driverId)?.name || '';
  const vs = db.vehicles.filter((v) => v.lat != null && v.lng != null);
  const f: string = ui.mapFilter || 'all';
  const q = String(ui.mapQ || '').toLowerCase();
  /* Map / Satellite / Dark, like the buttons on the map; satellite by default */
  const base: MapBase = ui.mapBase || 'satellite';
  const theme: MapTheme = ui.mapTheme || (appTheme === 'dark' ? 'dark' : 'light');
  const style = base === 'satellite' ? 'Satellite' : theme === 'dark' ? 'Dark' : 'Map';
  const showTrail = ui.mapTrail !== false;
  const only = !!ui.mapOnly;
  const cnt = (s: string) => vs.filter((v) => mapStatus(v) === s).length;
  const list = vs
    .filter((v) => f === 'all' || mapStatus(v) === f)
    .filter((v) => !q || v.plate.toLowerCase().includes(q) || (v.near && v.near.name.toLowerCase().includes(q)) || driverName(v).toLowerCase().includes(q))
    .sort((a, b) => (b.speed || 0) - (a.speed || 0));
  const focus = ui.mapFocus ? vs.find((v) => v.plate === ui.mapFocus) : undefined;

  const focusOn = (v: Vehicle) => setUi({ mapFocus: v.plate });
  const fa = focus ? F.assets.find((x: { id: unknown }) => x.id === focus.aid) : null;
  const hasTrail = !!focus && showTrail && (fa?.gps?.trail?.length || 0) > 1;
  const trackerOf = (v: Vehicle) => F.assets.find((x: { id: unknown }) => x.id === v.aid)?.tracker as { from?: string; to?: string } | undefined;

  const playback = () =>
    openForm({
      title: 'Route playback · last 24 h', icon: 'play', submit: 'Show route',
      fields: [{ name: 'plate', label: 'Truck', type: 'select', options: vs.map((v) => v.plate), value: focus ? focus.plate : vs[0]?.plate }],
      onSubmit: (x) => {
        const v = vs.find((y) => y.plate === x.plate);
        setUi({ mapFocus: x.plate });
        toast('Showing last 24 h', x.plate + (v ? ' · orange line on the map' : ' has no GPS position'), 'info');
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
      <PageHead section="Overview" title="Live map" sub={'Trakzee GPS · real truck positions on the map, Dar es Salaam – Kolwezi · last fix ' + ago(vs.map((v) => v.lastPing || '').sort().pop() || F.meta.gpsTo)}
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
            {focus ? <TruckPanel v={focus} driver={driverName(focus) || fa?.gps?.driver || ''} fa={fa} showTrail={showTrail} only={only} onRoute={() => mapRef.current?.fitRoute()} /> : <>
              {list.map((v) => {
                const s = mapStatus(v), tr = trackerOf(v), drv = driverName(v) || F.assets.find((x: { id: unknown }) => x.id === v.aid)?.gps?.driver;
                return (
                  <div key={v.id} className="list-row lm-row" role="button" tabIndex={0} onClick={() => focusOn(v)} onKeyDown={(e) => e.key === 'Enter' && focusOn(v)}>
                    <span className="lm-rowdot" style={{ background: MAP_COLORS[s] }} />
                    <div className="grow" style={{ minWidth: 0 }}>
                      <div className="row-between"><span className="mono strong">{v.plate}</span><span className={'xs strong ' + ((v.speed || 0) > 5 ? 'tx-blue' : 'muted')}>{(v.speed || 0) > 5 ? v.speed + ' km/h' : s}</span></div>
                      {tr?.from || tr?.to ? <div className="small lm-route"><Icon name="route" size={12} />{[tr.from, tr.to].filter(Boolean).join(' → ')}</div> : null}
                      <div className="xs muted lm-ell">{drv ? 'Driver: ' + drv : 'Driver not reported'}</div>
                      <div className="xs faint lm-ell">{(v.speed || 0) > 5 ? s + ' · ' : ''}near {v.near ? v.near.name : '—'} · {ago(v.lastPing)}</div>
                      {['Workshop', 'Breakdown'].includes(s) && (v.speed || 0) > 5 ? <div className="xs tx-amber strong">GPS shows moving · tracker says {s.toLowerCase()}</div> : null}
                    </div>
                    <Icon name="chevronRight" size={14} />
                  </div>
                );
              })}
              {!list.length ? <Empty icon="search" title="No trucks match" sm /> : null}
            </>}
          </div>
        </section>
        <section className="card" style={{ padding: 12 }}>
          <div ref={wrapRef} className={'map-wrap ' + (base === 'satellite' ? 'dark sat' : theme)} id="mapwrap">
            <LiveMap ref={mapRef} vehicles={db.vehicles} filter={f} focus={ui.mapFocus || null} theme={theme} base={base} labels={ui.mapLabels !== false} fences={ui.mapFences !== false} showTrail={showTrail} only={only} onPick={(plate) => setUi({ mapFocus: plate, ...(plate ? {} : { mapOnly: false }) })} />
            <div className="map-style" role="group" aria-label="Map style">
              {(['Map', 'Satellite', 'Dark'] as const).map((k) => (
                <button key={k} className={style === k ? 'on' : ''} aria-pressed={style === k}
                  onClick={() => setUi(k === 'Satellite' ? { mapBase: 'satellite' } : { mapBase: 'street', mapTheme: k === 'Dark' ? 'dark' : 'light' })}>{k}</button>
              ))}
            </div>
            <div className="map-ctrl">
              <button title="Zoom in" aria-label="Zoom in" onClick={() => mapRef.current?.zoomIn()}><Icon name="plus" size={16} /></button>
              <button title="Zoom out" aria-label="Zoom out" onClick={() => mapRef.current?.zoomOut()}><Icon name="minus" size={16} /></button>
              <button title="Reset view" aria-label="Reset view" onClick={() => { setUi({ mapFocus: null, mapOnly: false }); mapRef.current?.reset(); }}><Icon name="refresh" size={15} /></button>
              <button title="Layers" aria-label="Layers" onClick={(e) => openMenu(e.currentTarget, [
                { head: 'Layers' },
                { label: 'Place names', icon: 'pin', check: ui.mapLabels !== false, on: () => setUi({ mapLabels: ui.mapLabels === false }) },
                { label: 'Geofences (HQ yard, borders)', icon: 'layers', check: ui.mapFences !== false, on: () => setUi({ mapFences: ui.mapFences === false }) },
                { label: 'Route trail of selected truck', icon: 'route', check: showTrail, on: () => setUi({ mapTrail: !showTrail }) },
              ])}><Icon name="layers" size={15} /></button>
              <button title="Fullscreen" aria-label="Fullscreen" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : wrapRef.current?.requestFullscreen?.())}><Icon name="maximize" size={15} /></button>
            </div>
            {hasTrail ? (
              <div className="map-speed">
                <div className="strong"><Icon name="route" size={13} /> Route speed</div>
                {SPEED_BANDS.map(([, c, l]) => <div key={l}><i style={{ background: c }} />{l}</div>)}
                <div><b className="lm-stop-key">P</b>Stop 30 min +</div>
              </div>
            ) : null}
            <div className="map-legend">{Object.entries(MAP_COLORS).map(([k, c]) => <span key={k}><i style={{ background: c }} />{k}</span>)}</div>
            {hasTrail ? (
              <div className="map-play">
                <button onClick={() => mapRef.current?.start()}><Icon name="play" size={13} /> Start</button>
                <button onClick={() => mapRef.current?.latest()}><Icon name="flag" size={13} /> Latest</button>
              </div>
            ) : null}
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

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const dur = (mins: number) => (mins >= 1440 ? Math.floor(mins / 1440) + ' d ' + Math.floor((mins % 1440) / 60) + ' h' : mins >= 60 ? Math.floor(mins / 60) + ' h ' + (mins % 60) + ' min' : Math.max(0, Math.round(mins)) + ' min');

/** Selected truck, shown in place of the list: who, where, how fast, and its last 24 h on the road. */
function TruckPanel({ v, driver, fa, showTrail, only, onRoute }: { v: Vehicle; driver: string; fa: any; showTrail: boolean; only: boolean; onRoute: () => void }) {
  const trips = useStore((s) => s.db.trips);
  const t = trips.find((x) => x.plate === v.plate && ACTIVE.includes(x.status));
  const s = mapStatus(v);
  const g = fa?.gps || {};
  const tr = fa?.tracker || {};
  const trail: TrailPt[] = g.trail || [];
  const n = trail.length;
  const head = n > 1 ? bearing(trail[n - 2], trail[n - 1]) : null;
  const moving = (v.speed || 0) > 5;
  const snap = Date.parse(v.lastPing || '') || Date.now();
  const stoppedFor = !moving && v.lastMove ? (snap - Date.parse(v.lastMove)) / 6e4 : null;
  const stops = routeStops(trail);
  const Row = ({ icon, k, children }: { icon: IconName; k: string; children: React.ReactNode }) => (
    <div className="tp-row"><span className="tp-k"><Icon name={icon} size={13} />{k}</span><span className="tp-v">{children}</span></div>
  );
  return (
    <div className="tp">
      <div className="row-between" style={{ alignItems: 'flex-start' }}>
        <div>
          <div className="tp-plate mono">{v.plate}</div>
          <div className="small" style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span className="lm-rowdot" style={{ background: MAP_COLORS[s] }} />{s}{moving ? ' · ' + v.speed + ' km/h' : ''}</div>
        </div>
        <button className="icon-btn" style={{ width: 28, height: 28 }} aria-label="Close and show all trucks" onClick={() => setUi({ mapFocus: null, mapOnly: false })}><Icon name="x" size={15} /></button>
      </div>
      <div className="tp-sec">
        <Row icon="user" k="Driver">{driver || '—'}</Row>
        <Row icon="building" k="Owner">{v.owner || fa?.owner || '—'}</Row>
        {tr.from || tr.to ? <Row icon="route" k="Route">{[tr.from, tr.to].filter(Boolean).join(' → ')}</Row> : null}
        {tr.client ? <Row icon="briefcase" k="Client">{tr.client}</Row> : null}
        <Row icon="gauge" k="Speed"><b className={moving ? 'tx-green' : ''}>{v.speed ?? 0} km/h</b></Row>
        <Row icon="navigation" k="Heading">{head != null && moving ? Math.round(head) + '° ' + COMPASS[Math.round(head / 45) % 8] : '—'}</Row>
        <Row icon="clock" k="Last data">{ago(v.lastPing)}</Row>
        <Row icon="pin" k="Near">{v.near ? v.near.name : '—'}</Row>
        <Row icon="globe" k="Position"><span className="mono xs">{v.lat != null && v.lng != null ? v.lat.toFixed(5) + ', ' + v.lng.toFixed(5) : '—'}</span></Row>
        {g.fuel != null ? <Row icon="fuel" k="Fuel sensor">{g.fuel}%</Row> : null}
      </div>
      {t ? <div className="row" style={{ gap: 6, margin: '2px 0 10px', flexWrap: 'wrap' }}><DayBadge t={t} /><Badge tone={tstatTone(t.tstatus)}>{t.tstatus}</Badge></div> : null}
      <div className="tp-h"><Icon name="route" size={14} /> Last 24 hours</div>
      <div className="tp-sec">
        <Row icon="chart" k="Distance"><b className="tx-blue">{num(v.km24)} km</b></Row>
        <Row icon="gauge" k="Max speed">{g.max24 != null ? g.max24 + ' km/h' : '—'}</Row>
        <Row icon="clock" k={moving ? 'Moving' : 'Stopped for'}>{moving ? 'now' : stoppedFor != null ? dur(stoppedFor) : '—'}</Row>
        <Row icon="flag" k="Stops 30 min +">{n > 1 ? stops.length : '—'}</Row>
        <Row icon="activity" k="GPS points">{num(g.fixes24 || 0)}</Row>
      </div>
      <div className="col" style={{ gap: 8, marginTop: 12 }}>
        <button className="btn primary sm" disabled={n < 2} onClick={() => setUi({ mapTrail: !showTrail })}><Icon name="route" size={14} />{showTrail ? 'Hide route trail' : 'Show route trail'}</button>
        <button className={'btn sm' + (only ? ' primary' : '')} onClick={() => setUi({ mapOnly: !only })}><Icon name="eye" size={14} />{only ? 'Showing only this truck · show all' : 'Show only this truck'}</button>
        {n > 1 && showTrail ? <button className="btn sm" onClick={onRoute}><Icon name="maximize" size={14} />Zoom to route</button> : null}
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {t ? <><button className="btn xs" onClick={() => openTrip(t.id)}>Trip</button><button className="btn xs" onClick={() => checkpointView(t)}>Checkpoints</button></> : null}
          <button className="btn xs" onClick={() => openVehicle(v.plate)}>Truck file</button>
          <a className="btn xs" target="_blank" rel="noopener noreferrer" href={`https://www.google.com/maps?q=${v.lat},${v.lng}`}>Open in Google Maps</a>
        </div>
      </div>
      {n < 2 ? <div className="xs muted" style={{ marginTop: 10 }}>No GPS route in the last 24 h.</div> : null}
    </div>
  );
}

function AlertsCard() {
  const alerts: { type: string; sev?: string; msg?: string; created: string; resolved?: string | null }[] = useStore((s) => s.F?.alerts) || [];
  const open = alerts.filter((a) => !a.resolved).sort((a, b) => (a.created < b.created ? 1 : -1));
  return (
    <Card title="Open alerts" sub={'Raised by automatic checks · ' + alerts.length + ' in total'}>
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
