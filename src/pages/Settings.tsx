/* Settings: company, branches, preferences, notifications, data & privacy. Shows which mode is
   running (demo in this browser, or Supabase). Port of App.pages.settings (pages-gov.js). */
import { Badge, Card, Icon, PageHead, SrcNote, Tabs } from '../components/ui';
import { confirm } from '../components/overlays/Overlays';
import { closeAll, openMenu } from '../components/overlays/overlayStore';
import { toast } from '../components/overlays/toast';
import { BRANCHES } from '../data/reference';
import { buildEmpty } from '../data/buildFcl';
import { download } from '../lib/download';
import { date, num, uid } from '../lib/format';
import { reloadSnapshot, signOut } from '../app/session';
import { openDataSources } from '../actions/common';
import { importData } from '../actions/admin';
import { loadWorkspace, log, setPrefs, setUi, toggleTheme, update, useStore } from '../store/store';
import { KvRow, Sw, form } from './admin/shared';

interface Branch { id: string; name: string; desc: string; currency: string }
const useBranches = (): Branch[] => [...BRANCHES, ...((useStore((s) => s.ui.extraBranches) as Branch[] | undefined) || [])];

/** Which mode the app runs in, shown at the top of every tab. */
function ModeNote() {
  const mode = useStore((s) => s.mode);
  const me = useStore((s) => s.db.me);
  return (
    <div style={{ marginBottom: 14 }}>
      {mode === 'supabase'
        ? <SrcNote><b>Supabase mode.</b> Signed in as {me.name}{me.email ? ' (' + me.email + ')' : ''} · {me.role}. Changes are saved to the Supabase database for everyone with access.</SrcNote>
        : <SrcNote><b>Demo mode.</b> Data comes from the encrypted FCL snapshot. Changes are saved in this browser only and nobody else sees them.</SrcNote>}
    </div>
  );
}

function CompanyTab() {
  const co = useStore((s) => s.db.company);
  const edit = () => form({
    title: 'Edit company profile', icon: 'building',
    fields: [
      { name: 'name', label: 'Company name', value: co.name, required: true },
      { name: 'fy', label: 'Financial year', type: 'select', options: ['Jan – Dec', 'Jul – Jun', 'Apr – Mar'], value: co.fy },
      { name: 'currency', label: 'Reporting currency', type: 'select', options: ['USD', 'TZS', 'ZMW'], value: co.currency },
      { name: 'tz', label: 'Time zone', type: 'select', options: ['Africa/Dar_es_Salaam', 'Africa/Lusaka', 'Africa/Lubumbashi'], value: co.tz },
      { name: 'logo', label: 'Logo', type: 'file', full: true },
    ],
    submit: 'Save',
    onSubmit: (x) => update((d) => { d.company.name = x.name; d.company.fy = x.fy; d.company.currency = x.currency; d.company.tz = x.tz; log(d, 'Updated company profile'); }, 'Company profile saved', x.logo ? 'The logo file is not stored in this version' : undefined),
  });
  return (
    <div className="grid g-2">
      <Card title="Company profile" actions={<button className="btn sm" onClick={edit}><Icon name="edit" size={14} />Edit</button>}>
        <KvRow k="Company name" v={co.name} />
        <KvRow k="Financial year" v={co.fy} />
        <KvRow k="Reporting currency" v={co.currency} />
        <KvRow k="Time zone" v={co.tz} />
        <KvRow k="Tally company" v={co.tally} />
      </Card>
      <Card title="Security" sub="Configured when the system is hosted for FCL">
        <KvRow k="Two-step sign-in" v="To be agreed at go-live" />
        <KvRow k="Single sign-on" v="Microsoft Entra ID · not set up" />
        <KvRow k="Session timeout" v="To be agreed at go-live" />
        <KvRow k="Backups" v="To be agreed at go-live" />
        <KvRow k="Data retention" v="To be agreed at go-live" />
      </Card>
    </div>
  );
}

function BranchesTab() {
  const bs = useBranches();
  const d = useStore((s) => s.db);
  const add = () => form({
    title: 'Add branch', icon: 'building',
    fields: [{ name: 'name', label: 'Branch name', required: true }, { name: 'desc', label: 'Description' }, { name: 'currency', label: 'Local currency', type: 'select', options: ['TZS', 'ZMW', 'USD', 'RWF', 'KES'] }],
    submit: 'Add branch',
    onSubmit: (x) => {
      const extra = (useStore.getState().ui.extraBranches as Branch[] | undefined) || [];
      setUi({ extraBranches: [...extra, { id: uid('b'), name: x.name, desc: x.desc, currency: x.currency }] });
      toast('Branch added for this visit', x.name + ' · branches are not saved yet in this version', 'info');
    },
  });
  return (
    <Card title="Branches" actions={<button className="btn sm" onClick={add}><Icon name="plus" size={14} />Add branch</button>}>
      {bs.map((b) => (
        <div key={b.id} className="list-row">
          <span className="kpi-ic tone-blue"><Icon name="building" size={16} /></span>
          <div className="grow">
            <div className="strong">{b.name}</div>
            <div className="small muted">{b.desc} · {num(d.vehicles.filter((v) => v.branch === b.name).length)} trucks · {num(d.users.filter((u) => u.branch === b.name).length)} users</div>
          </div>
          <span className="badge gray nodot">{b.currency}</span>
        </div>
      ))}
    </Card>
  );
}

function PrefsTab() {
  const prefs = useStore((s) => s.prefs);
  return (
    <Card title="Preferences" sub="Personal to you, kept in this browser">
      <KvRow k="Theme" v={prefs.theme === 'dark' ? 'Dark' : 'Light'} act={<Sw cls="sm" on={prefs.theme === 'dark'} onChange={toggleTheme} label="Dark mode" />} />
      <KvRow k="Compact sidebar" v={prefs.collapsed ? 'On' : 'Off'} act={<Sw cls="sm" on={prefs.collapsed} onChange={(v) => setPrefs({ collapsed: v })} label="Compact sidebar" />} />
      <KvRow k="Language" v="English" act={<button className="btn xs" onClick={(e) => openMenu(e.currentTarget, ['English', 'Kiswahili', 'Français'].map((l) => ({ label: l, check: l === 'English', on: () => { if (l !== 'English') toast('Language', l + ' — full translation in production', 'info'); } })))}>Change</button>} />
      <KvRow k="Units" v="Kilometres · litres · tonnes" />
      <KvRow k="Date format" v="DD MMM YYYY" />
    </Card>
  );
}

const N_LABELS: Record<string, string> = { late: 'Trip forecast late', fuel: 'Fuel discrepancy', docs: 'Document expiring', breakdown: 'Breakdown reported', overdue: 'Invoice overdue', brief: 'AI daily brief' };
const N_DEFAULT: Record<string, number[]> = { late: [1, 1, 0], fuel: [1, 1, 1], docs: [1, 0, 1], breakdown: [1, 1, 1], overdue: [1, 0, 1], brief: [0, 1, 0] };

function NotificationsTab() {
  const N: Record<string, number[]> = useStore((s) => s.ui.notifPrefs) || N_DEFAULT;
  const flip = (k: string, c: number) => setUi({ notifPrefs: { ...N, [k]: N[k].map((x, i) => (i === c ? (x ? 0 : 1) : x)) } });
  return (
    <Card title="Notification channels" sub="Choose how you hear about each event · WhatsApp and email go out once they are connected" cls="flush" raw
      foot={<><span className="muted small">Quiet hours: 22:00 – 06:00 (except breakdowns)</span><button className="btn sm primary" onClick={() => toast('Notification choices kept for this visit', 'They are saved per user once sign-in is hosted at go-live', 'info')}>Save</button></>}>
      <div className="tbl-wrap" style={{ marginTop: 14, borderTop: '1px solid var(--border)' }}>
        <table className="tbl matrix">
          <thead><tr><th>Event</th><th>In app</th><th>WhatsApp</th><th>Email</th></tr></thead>
          <tbody>
            {Object.keys(N_LABELS).map((k) => (
              <tr key={k}>
                <td className="strong">{N_LABELS[k]}</td>
                {[0, 1, 2].map((c) => <td key={c}><Sw cls="sm green" on={!!N[k][c]} onChange={() => flip(k, c)} label={N_LABELS[k] + ' · ' + ['In app', 'WhatsApp', 'Email'][c]} /></td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function DataTab() {
  const mode = useStore((s) => s.mode);
  const F = useStore((s) => s.F);
  const fcl = useStore((s) => s.db.source === 'fcl');
  const demo = mode === 'demo';
  const exportAll = () => { download('fcl-export.json', JSON.stringify(useStore.getState().db, null, 1), 'application/json'); toast('Export downloaded', 'All records as JSON'); };
  const reload = () => confirm({
    title: 'Reload FCL data?', text: 'Changes made in this browser (status updates, vouchers, pairings) are discarded and the fcl-ops snapshot is loaded again.', yes: 'Reload',
    onYes: () => { reloadSnapshot(); useStore.setState({ tables: {} }); toast('FCL data reloaded', 'Snapshot ' + date(F?.meta.snapshot)); },
  });
  const clear = () => confirm({
    title: 'Clear live workspace?', text: 'Every record in this browser is removed and an empty workspace opens. Reloading the page brings the FCL snapshot back.', danger: true, yes: 'Clear workspace',
    onYes: () => { loadWorkspace(buildEmpty(), F); useStore.setState({ tables: {} }); toast('Live workspace cleared', 'Reload FCL data from Settings at any time', 'warn'); },
  });
  const askSignOut = () => confirm({ title: 'Sign out?', text: 'You will need to sign in again to access FCL Fleet.', yes: 'Sign out', icon: 'logout', onYes: () => { closeAll(); void signOut(); } });
  const sbOnly = <span className="xs faint">Not in Supabase mode</span>;
  return (
    <div className="grid g-2">
      <Card title="Your data">
        <KvRow k="Export everything" v="All records as JSON" act={<button className="btn xs" onClick={exportAll}><Icon name="download" size={13} />Export</button>} />
        <KvRow k="Import from Excel" v="Vehicles, drivers, customers, stock" act={<button className="btn xs" onClick={() => importData()}><Icon name="upload" size={13} />Import</button>} />
        <KvRow k="Mode" v={demo ? <Badge tone="amber">Demo</Badge> : <Badge tone="green">Supabase</Badge>} />
        <KvRow k="Where data is kept now" v={demo ? 'In this browser only (demo)' : 'Supabase database, behind sign-in and row-level security'} />
        <KvRow k="Hosting" v={demo ? 'To be agreed at go-live' : 'Supabase project'} />
        {!demo ? <KvRow k="Session" v="Signed in" act={<button className="btn xs" onClick={askSignOut}><Icon name="logout" size={13} />Sign out</button>} /> : null}
      </Card>
      <Card title="Workspace data" sub={demo ? undefined : 'Shared by everyone signed in: resetting is done in the database, not from here'}>
        {F ? <KvRow k="FCL live data" v={'fcl-ops snapshot ' + date(F.meta.snapshot, true)} act={<button className="btn xs" onClick={openDataSources}><Icon name="database" size={13} />Sources</button>} /> : null}
        {F ? <KvRow k="Reload FCL data" v="Discard this browser's changes" act={demo ? <button className="btn xs" onClick={reload}><Icon name="refresh" size={13} />Reload</button> : sbOnly} /> : null}
        <KvRow k="Clear live workspace" v={fcl ? 'Empty workspace, no FCL data' : 'Delete what was added here'} act={demo ? <button className="btn xs danger" onClick={clear}><Icon name="trash" size={13} />Clear</button> : sbOnly} />
      </Card>
    </div>
  );
}

export function Settings() {
  const tab = useStore((s) => s.ui.settingsTab) || 'company';
  return (
    <>
      <PageHead section="System" title="Settings" sub="Company, branches, preferences, notifications, data and billing" />
      <ModeNote />
      <Tabs active={tab} onPick={(x) => setUi({ settingsTab: x })} items={[
        { id: 'company', label: 'Company' }, { id: 'branches', label: 'Branches' }, { id: 'prefs', label: 'Preferences' }, { id: 'notifications', label: 'Notifications' }, { id: 'data', label: 'Data & privacy' },
      ]} />
      {tab === 'company' ? <CompanyTab /> : tab === 'branches' ? <BranchesTab /> : tab === 'prefs' ? <PrefsTab /> : tab === 'notifications' ? <NotificationsTab /> : <DataTab />}
    </>
  );
}
