/* Trackers: FCL's seven sheets with the same columns, filled by FCL Fleet (lib/trackers). Each value shows where
   it came from, and where the workbook says something else that is shown under it, so both can run side by side
   until the workbooks are switched off. Read only. */
import { useMemo } from 'react';
import { Badge, Btn, Empty, Kpis, PageHead, SrcNote, Tabs } from '../components/ui';
import { TableCard, type Column } from '../components/ui/DataTable';
import { toast } from '../components/overlays/toast';
import { date, num, share } from '../lib/format';
import { SITES, type Site } from '../lib/sites';
import { STOP_MIN, type Visit } from '../lib/siteVisits';
import { xlsx, type XlSheet } from '../lib/xlsx';
import { coverage, type Cell, type Row, type Src, type Tracker } from '../lib/trackers';
import { useTrackers } from '../lib/trackers/useTrackers';
import { isFcl, setUi, useStore } from '../store/store';

const SRC: Record<Src, [label: string, color: string]> = {
  gps: ['GPS', '#12B76A'], wa: ['WhatsApp message', '#2E90FA'], paper: ['Receipt or payment', '#7A5AF8'], calc: ['Calculated', '#F79009'], file: ['Entered once', '#06AED4'], excel: ['Typed in Excel', '#98A2B3'],
};
const show = (v: Cell['v'] | undefined, col = '') => (v == null || v === '' ? '' : typeof v === 'number' ? (/year|trip no|trip id/i.test(col) ? String(v) : num(v, Number.isInteger(v) ? 0 : 2)) : /^\d{4}-\d{2}-\d{2}$/.test(v) ? date(v) : v);
const LONG = /remarks|description|root cause|update$|notes?$|details|delay reason/i;
const today = () => new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10);

function Value({ c, col }: { c: Cell | undefined; col: string }) {
  if (!c || c.v == null || c.v === '') return <span className="faint">—</span>;
  const src = c.src ? SRC[c.src] : null;
  return (
    <div title={[src?.[0], c.note].filter(Boolean).join(' · ')} style={{ whiteSpace: LONG.test(col) ? 'normal' : 'nowrap', minWidth: LONG.test(col) ? 240 : undefined }}>
      {src ? <i aria-label={src[0]} style={{ display: 'inline-block', width: 7, height: 7, borderRadius: 4, background: src[1], marginRight: 7, verticalAlign: 'middle' }} /> : null}
      {show(c.v, col)}
      {c.typed !== undefined ? <div className="small" style={{ color: 'var(--amber-600, #B54708)' }}>Excel: {show(c.typed, col)}</div> : null}
    </div>
  );
}

const differs = (r: Row) => Object.values(r.cells).some((c) => c.typed !== undefined);
const sheetOf = (t: Tracker): XlSheet => ({
  name: t.label.replace(/[\\/?*[\]:&]/g, ' ').slice(0, 31), title: t.book.toUpperCase(), sub: 'Filled by FCL Fleet · ' + date(today()),
  cols: t.columns.map((c) => ({ label: c, width: LONG.test(c) ? 40 : Math.max(11, Math.min(20, c.length + 2)), align: LONG.test(c) ? 'left' : null })),
  rows: t.rows.map((r) => t.columns.map((c) => r.cells[c]?.v ?? null)),
  fill: (ri, ci) => (t.rows[ri].cells[t.columns[ci]]?.typed !== undefined ? 'amber' : null),
  note: 'Amber: the workbook says something else',
});
function exportAll(ts: Tracker[], name: string) {
  const diff = ts.flatMap((t) => t.rows.flatMap((r) => t.columns.filter((c) => r.cells[c]?.typed !== undefined).map((c) => [t.label, r.cells.Truck?.v ?? r.cells['Truck ID']?.v ?? r.id, c, r.cells[c].v, SRC[r.cells[c].src!][0], r.cells[c].typed!])));
  const sheets = ts.map(sheetOf);
  if (diff.length) sheets.push({ name: 'Differences', title: 'WHERE FCL FLEET AND EXCEL DIFFER', cols: [{ label: 'Tracker', width: 18 }, { label: 'Truck', width: 14 }, { label: 'Column', width: 26 }, { label: 'FCL Fleet', width: 26 }, { label: 'From', width: 20 }, { label: 'Excel', width: 26 }], rows: diff });
  xlsx(name + ' - ' + today() + '.xlsx', sheets);
  toast('Excel file downloaded', ts.length === 1 ? ts[0].rows.length + ' rows' : ts.length + ' sheets');
}

function TrackerTable({ t }: { t: Tracker }) {
  const columns: Column<Row>[] = useMemo(() => t.columns.map((c) => ({ key: c, label: c, render: (r: Row) => <Value c={r.cells[c]} col={c} />, sortVal: (r: Row) => r.cells[c]?.v, csv: (r: Row) => r.cells[c]?.v ?? '' })), [t.columns]);
  const c = useMemo(() => coverage(t), [t]);
  return (
    <>
      <Kpis items={[
        { label: 'Rows', value: num(t.rows.length), icon: 'list', sub: c.made ? num(c.made) + ' not in Excel' : 'All in Excel too' },
        { label: 'Filled by FCL Fleet', value: share(c.auto, c.filled) + '%', icon: 'zap', sub: num(c.auto) + ' of ' + num(c.filled) + ' filled cells' },
        { label: 'Differ from Excel', value: num(c.differs), icon: 'alert', sub: 'Dates a day apart count as the same' },
      ]} />
      <div style={{ height: 14 }} />
      <TableCard id={'tracker-' + t.id} title={t.book} rows={t.rows} columns={columns} compact pageSize={25} exportable={false}
        search={[(r) => Object.values(r.cells).map((x) => x.v ?? '').join(' ')]} searchPlaceholder="Search truck, client, place…"
        filter={{ options: [{ id: 'all', label: 'All' }, { id: 'differs', label: 'Differs from Excel' }, { id: 'made', label: 'Not in Excel' }], fn: (r, f) => (f === 'differs' ? differs(r) : !!r.made) }}
        actions={<Btn icon="download" cls="sm" onClick={() => exportAll([t], t.book)}>Export this tracker</Btn>}
        empty={{ icon: 'clipboard', title: 'Nothing in this tracker yet' }} />
    </>
  );
}

function SitesTable({ visits }: { visits: Visit[] }) {
  const rows = useMemo(() => SITES.map((s) => {
    const vs = visits.filter((v) => v.place === s.id && v.still >= STOP_MIN), here = vs.filter((v) => !v.left);
    return { id: s.id, s, name: s.name, where: s.country, trucks: new Set(vs.map((v) => v.plate)).size, here: here.map((v) => v.plate).join(', '), last: vs.map((v) => v.left || v.seen).sort().pop() || '' };
  }), [visits]);
  type R = (typeof rows)[number];
  const wait = rows.filter((r) => r.s.from === 'waiting');
  const badge = (s: Site) => (s.from === 'waiting' ? <Badge tone="amber">Waiting for the gate pin</Badge> : <Badge tone="green">On the map</Badge>);
  const columns: Column<R>[] = [
    { key: 'name', label: 'Site', render: (r) => <b>{r.name}</b> }, { key: 'kind', label: 'Type', render: (r) => (r.s.kind === 'dar' ? 'Dar es Salaam' : 'Mine or yard'), sortVal: (r) => r.s.kind }, { key: 'where', label: 'Country' },
    { key: 'from', label: 'Position', render: (r) => badge(r.s), sortVal: (r) => r.s.from }, { key: 'here', label: 'Trucks there now', render: (r) => r.here || <span className="faint">—</span> },
    { key: 'trucks', label: 'Trucks seen', align: 'right' }, { key: 'last', label: 'Last truck', render: (r) => (r.here ? 'There now' : r.last ? date(r.last, true) : <span className="faint">—</span>) },
  ];
  return (
    <>
      <SrcNote>{SITES.length - wait.length} of {SITES.length} sites are on the map. Arrival and departure at the other {wait.length} stay as typed until FCL sends a Google Maps pin of each gate: {wait.map((r) => r.name).join(', ')}.</SrcNote>
      <div style={{ height: 14 }} />
      <TableCard id="tracker-sites" title="Sites" rows={rows} columns={columns} noPaging search={['name']} exportName="FCL sites"
        filter={{ options: [{ id: 'all', label: 'All' }, { id: 'map', label: 'On the map' }, { id: 'waiting', label: 'Waiting for a pin' }], fn: (r, f) => (r.s.from === 'waiting') === (f === 'waiting') }} />
    </>
  );
}

export function Trackers() {
  const db = useStore((s) => s.db), F = useStore((s) => s.F);
  const tab = useStore((s) => s.ui.trackerTab as string | undefined) || 'trips';
  const { trackers, visits, state, error } = useTrackers();
  if (!isFcl(db) || !F) return <><PageHead section="Trips" title="Trackers" /><div className="card"><Empty icon="clipboard" title="No FCL data loaded" /></div></>;
  const t = trackers.find((x) => x.id === tab);
  return (
    <>
      <PageHead section="Trips" title="Trackers" sub="FCL's seven sheets, same columns, filled from GPS, the groups and the papers posted in them"
        actions={<Btn icon="download" cls="primary" onClick={() => exportAll(trackers, 'FCL trackers')}>Export all</Btn>} />
      <Tabs active={tab} onPick={(x) => setUi({ trackerTab: x })} items={[...trackers.map((x) => ({ id: x.id, label: x.label })), { id: 'sites', label: 'Sites' }]} />
      <div style={{ height: 14 }} />
      {state === 'setup' ? <div style={{ marginBottom: 14 }}><SrcNote>Arrival and departure times from GPS are not being saved yet: the site visits table still has to be added to the database. Until then the dates below are the typed ones.</SrcNote></div> : null}
      {state === 'error' ? <div style={{ marginBottom: 14 }}><SrcNote>Site visits and group messages could not be read, so some dates below are the typed ones. {error}</SrcNote></div> : null}
      {tab !== 'sites' ? (
        <div className="row wrap small muted" style={{ gap: 16, marginBottom: 14 }}>
          {Object.values(SRC).map(([label, color]) => <span key={label}><i style={{ display: 'inline-block', width: 7, height: 7, borderRadius: 4, background: color, marginRight: 6 }} />{label}</span>)}
        </div>
      ) : null}
      {tab === 'sites' ? <SitesTable visits={visits} /> : state === 'loading' ? <div className="page-loading" aria-label="Loading" /> : t ? <TrackerTable key={t.id} t={t} /> : null}
    </>
  );
}
