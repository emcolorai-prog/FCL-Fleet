/* Reports. With FCL's GPS history: Fleet analytics (General · Overspeed · Night driving · Geofence),
   Driver performance, Fleet status, Transit position and Standard registers, every table exporting
   a branded Excel workbook with the rows on screen (port of the legacy reports-fcl.js).
   Without GPS history: the standard registers as CSV (legacy wrap('reports') in pages-fcl.js). */
import { Btn, Empty, Icon, PageHead, Seg, Tabs } from '../components/ui';
import { openDataSources } from '../actions/common';
import { isFcl, useStore } from '../store/store';
import { useRp, setRp } from './reports/common';
import { RegisterGrid } from './reports/registers';
import { GeneralTab, GeofenceTab, KpiRow, NightTab, OverspeedTab, PeriodCard } from './reports/FleetAnalytics';
import { DriverTab, StatusTab, TransitTab } from './reports/OtherTabs';
import { dm, firstDay, period, today, type Ctx } from './reports/data';

const TABS = [
  { id: 'fleet', label: 'Fleet analytics', icon: 'chart' as const },
  { id: 'drivers', label: 'Driver performance', icon: 'users' as const },
  { id: 'status', label: 'Fleet status', icon: 'activity' as const },
  { id: 'transit', label: 'Transit position', icon: 'route' as const },
  { id: 'standard', label: 'Standard reports', icon: 'file' as const },
];
const SUBS = [{ id: 'general', label: 'General' }, { id: 'overspeed', label: 'Overspeed' }, { id: 'night', label: 'Night driving' }, { id: 'geofence', label: 'Geofence' }];
const SourcesBtn = () => <Btn icon="database" onClick={openDataSources}>Data sources</Btn>;

export function Reports() {
  const F = useStore((st) => st.F);
  const db = useStore((st) => st.db);
  const s = useRp();

  if (!F || !isFcl(db))
    return (
      <>
        <PageHead section="Governance" title="Reports" />
        <div className="card"><Empty icon="chart" title="No FCL data loaded" text="Reports are built from FCL's fcl-ops export. Load the snapshot to see them." /></div>
      </>
    );

  if (!F.gpsDays)
    return (
      <>
        <PageHead section="Governance" title="Reports" sub="Generated from FCL's own data · download as CSV (opens in Excel)" actions={<SourcesBtn />} />
        <RegisterGrid db={db} F={F} excel={false} />
      </>
    );

  const c: Ctx = { F, db, s };
  const p = period(F, s);
  const blocked = s.scope === 'truck' && !s.truck;
  const tab = TABS.some((t) => t.id === s.tab) ? s.tab : 'fleet';
  let body;
  if (tab === 'fleet')
    body = (
      <>
        <PeriodCard c={c} p={p} withGroup={s.sub === 'general' || s.sub === 'overspeed'} />
        {blocked ? null : (
          <>
            <KpiRow c={c} p={p} />
            <div style={{ margin: '16px 0 12px' }}><Seg items={SUBS} active={s.sub} onPick={(v) => setRp({ sub: v })} /></div>
            {s.sub === 'overspeed' ? <OverspeedTab c={c} p={p} /> : s.sub === 'night' ? <NightTab c={c} p={p} /> : s.sub === 'geofence' ? <GeofenceTab c={c} p={p} /> : <GeneralTab c={c} p={p} />}
          </>
        )}
      </>
    );
  else if (tab === 'drivers') body = <><PeriodCard c={c} p={p} withGroup={false} />{blocked ? null : <DriverTab c={c} p={p} />}</>;
  else if (tab === 'status') body = <StatusTab F={F} db={db} fstat={s.fstat} />;
  else if (tab === 'transit') body = <TransitTab F={F} db={db} />;
  else
    body = (
      <>
        <RegisterGrid db={db} F={F} excel />
        <div className="src-note" style={{ marginTop: 14 }}><Icon name="info" size={14} /><span>Registers come straight from FCL's export. Finance amounts: currency not stated by Finance (magnitudes indicate USD, to be confirmed).</span></div>
      </>
    );

  return (
    <>
      <PageHead section="Governance" title="Fleet reports" actions={<SourcesBtn />}
        sub={"Built from FCL's GPS history (" + dm(firstDay(F)) + ' – ' + dm(today(F)) + ' ' + today(F).slice(0, 4) + '), tracking report and registers · every report exports to Excel'} />
      <Tabs items={TABS} active={tab} onPick={(v) => setRp({ tab: v })} />
      <div className="rp-body">{body}</div>
    </>
  );
}
