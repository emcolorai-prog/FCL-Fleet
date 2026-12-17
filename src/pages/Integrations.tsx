/* Integrations: where FCL's data comes from and what can be linked at go-live. Trakzee GPS and FCL's
   Excel trackers (ExcelSync) are real connections; connecting anything else only saves a request.
   Port of App.pages.integrations. */
import { pollNow } from '../lib/gpsLive';
import { toast } from '../components/overlays/toast';
import { useState } from 'react';
import { Badge, Btn, Card, Empty, Icon, PageHead, SrcNote } from '../components/ui';
import { CloseButton, confirm } from '../components/overlays/Overlays';
import { openMenu, openModal, type Field } from '../components/overlays/overlayStore';
import type { Integration } from '../data/types';
import { ago, date, initials, uid } from '../lib/format';
import { log, update, useStore } from '../store/store';
import { form } from './admin/shared';
import { supabase } from '../lib/supabase';
import { ExcelCard, pickExcel } from './ExcelSync';

/* ---------- Trakzee GPS: the real connection (FCL's login is set on the server, in Vercel) ---------- */
interface GpsTest {
  ok?: boolean; error?: string; method?: string; tried?: { method: string; ok: boolean; message: string }[];
  trucks?: number; withPosition?: number; matched?: number; fleet?: number; unmatched?: string[]; newest?: string | null; fields?: string[];
  sample?: { plate: string; time: string; at: string | null; speed: number; ign: boolean | null; location: string; driver: string; odometer: number | null }[];
}
const METHOD_NAME: Record<string, string> = { login: 'Login', 'user-vehicle': 'All-vehicle live data', 'token-base': 'Token live data', 'token-base-37': 'Token live data (project 37)' };

function TrakzeeCard() {
  const [busy, setBusy] = useState(false);
  const [r, setR] = useState<GpsTest | null>(null);
  const test = async () => {
    setBusy(true); setR(null);
    try {
      const token = supabase ? (await supabase.auth.getSession()).data.session?.access_token || '' : '';
      const res = await fetch('./api/gps?action=test', { headers: { authorization: 'Bearer ' + token } });
      let j: GpsTest = {};
      try { j = await res.json(); } catch { j = { error: res.status === 404 ? 'The server API is not available here' : 'Server error ' + res.status }; }
      setR(j);
    } catch (e) { setR({ error: (e as Error).message }); }
    setBusy(false);
  };
  return (
    <Card title="Trakzee GPS" sub="Live truck positions with FCL's Trakzee login (set on the server)" actions={<button className="btn sm primary" disabled={busy} onClick={test}><Icon name="refresh" size={14} />{busy ? 'Testing…' : 'Test connection'}</button>}>
      {!r ? <div className="small muted">Checks that the login works and what Trakzee sends. Nothing is stored yet.</div> : r.ok ? (
        <div className="small">
          <div style={{ marginBottom: 6 }}><Badge>Connected</Badge> via <b>{METHOD_NAME[r.method || ''] || r.method}</b></div>
          <div><b>{r.trucks}</b> vehicles in Trakzee · <b>{r.withPosition}</b> with a position · <b>{r.matched}</b> of FCL's {r.fleet} trucks matched</div>
          <div>Newest GPS fix: {r.newest ? date(r.newest, true) + ' (' + ago(r.newest) + ')' : '—'}</div>
          {r.unmatched && r.unmatched.length ? <div className="muted">Not matched to an FCL truck: {r.unmatched.join(', ')}</div> : null}
          {(r.sample || []).map((x) => <div key={x.plate} className="mono xs" style={{ marginTop: 4 }}>{x.plate} · {x.time} · {x.speed} km/h · ignition {x.ign == null ? '?' : x.ign ? 'on' : 'off'} · {x.location || 'no place name'} · driver {x.driver}</div>)}
          <div className="xs muted" style={{ marginTop: 6 }}>Fields: {(r.fields || []).join(', ')}</div>
        </div>
      ) : (
        <div className="small">
          <div className="tx-red strong" style={{ marginBottom: 4 }}>{r.error || 'Trakzee did not give live data with this login'}</div>
          {(r.tried || []).map((t) => <div key={t.method}>{METHOD_NAME[t.method] || t.method}: {t.message}</div>)}
        </div>
      )}
    </Card>
  );
}

const patch = (id: string, p: Partial<Integration>, msg?: string, sub?: string, tone: 'success' | 'info' | 'warn' = 'success', audit?: string) =>
  update((d) => { const i = d.integrations.find((x) => x.id === id); if (i) Object.assign(i, p); if (audit && i) log(d, audit, i.name); }, msg, sub, tone);

function connect(i: Integration) {
  const pw = 'password' as Field['type'];
  const f: Field[] = i.cat === 'Accounting'
    ? [{ name: 'host', label: 'Tally server address', value: 'tally.local:9000', required: true }, { name: 'co', label: 'Company', value: 'FCL Group 2026', required: true }, { name: 'cc', label: 'Cost centres', type: 'checkbox', text: 'Create a cost centre for every truck', value: true, full: true }]
    : i.cat === 'Telematics'
      ? [{ name: 'prov', label: 'Provider', type: 'select', options: ['Teltonika', 'Cartrack', 'Wialon', 'Geotab', 'Other (API)'] }, { name: 'key', label: 'API key', required: true, type: pw }]
      : i.logo === 'WA'
        ? [{ name: 'num', label: 'WhatsApp Business number', value: '+255 ', required: true }, { name: 'waba', label: 'WABA ID', required: true }]
        : [{ name: 'key', label: 'API key / credentials', required: true, type: pw }, { name: 'url', label: 'Endpoint (optional)' }];
  form({
    title: 'Connect ' + i.name, icon: 'plug', sub: descOf(i),
    intro: <SrcNote>Sends a connection request to the FCL Fleet team. Credentials typed here are not stored.</SrcNote>,
    fields: f, submit: 'Save request',
    onSubmit: () => patch(i.id, { status: 'Requested', stat: 'Requested ' + date(new Date().toISOString()) }, 'Connection request saved · ' + i.name, 'The FCL Fleet team will set it up with you', 'info', 'Requested integration'),
  });
}

function configure(i: Integration) {
  form({
    title: 'Configure ' + i.name, icon: 'settings',
    fields: [
      { name: 'freq', label: 'Sync frequency', type: 'select', options: ['Real time', 'Every 30 s', 'Every 5 min', 'Hourly', 'Daily 08:00'], value: i.freq },
      { name: 'dir', label: 'Direction', type: 'select', options: ['Two-way', 'Import only', 'Export only'] },
      { name: 'err', label: 'On error notify', type: 'select', options: ['Fleet admin', 'Accounts', 'IT support'] },
      { name: 'log', label: 'Sync log', type: 'checkbox', text: 'Keep detailed sync log for 90 days', value: true, full: true },
    ],
    submit: 'Save',
    onSubmit: (x) => patch(i.id, { freq: x.freq }, i.name + ' settings saved'),
  });
}

function syncLog(i: Integration) {
  if (['Snapshot', 'Requested', 'Not connected'].includes(i.status)) {
    openModal({
      title: i.name, size: 'sm', sub: i.cat,
      body: (
        <>
          <div className="small" style={{ lineHeight: 1.6 }}>{descOf(i)}</div>
          <div className="kv" style={{ marginTop: 14 }}>
            <div><div className="k">Status</div><div className="v"><Badge>{statusOf(i)}</Badge></div></div>
            <div><div className="k">Data up to</div><div className="v">{i.last ? date(i.last, true) : '—'}</div></div>
            <div><div className="k">Contents</div><div className="v">{i.stat || '—'}</div></div>
            <div><div className="k">Live link</div><div className="v">Not set up yet</div></div>
          </div>
        </>
      ),
      foot: <CloseButton />,
    });
    return;
  }
  openModal({
    title: 'Sync log · ' + i.name, size: 'lg', sub: 'Demo: example entries, not a real sync history',
    body: (
      <table className="tbl compact">
        <thead><tr><th>Time</th><th>Direction</th><th>Records</th><th>Result</th></tr></thead>
        <tbody>
          {Array.from({ length: 8 }, (_, k) => (
            <tr key={k}>
              <td className="muted">{ago(new Date(Date.now() - k * 3e5 - 6e4).toISOString())}</td>
              <td>{k % 3 ? 'Import' : 'Export'}</td>
              <td className="num">{((k * 7 + 3) % 40) + 1}</td>
              <td>{i.status === 'Retrying' && k < 2 ? <Badge>Failed</Badge> : <Badge tone="green">OK</Badge>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    ),
    foot: <CloseButton />,
  });
}

function requestIntegration() {
  form({
    title: 'Request an integration', icon: 'plug',
    fields: [{ name: 'sys', label: 'System name', required: true }, { name: 'what', label: 'What should sync?', type: 'textarea', full: true }],
    submit: 'Save request',
    onSubmit: (x) => update((d) => {
      d.integrations.push({ id: uid('I-'), name: x.sys, cat: 'Requested', desc: x.what || 'Requested integration', freq: '—', color: '#475467', logo: initials(x.sys).slice(0, 3) || 'NEW', status: 'Requested', last: null, stat: 'Requested ' + date(new Date().toISOString()) });
      log(d, 'Requested integration', x.sys);
    }, 'Integration request saved', 'The FCL Fleet team will set it up with you', 'info'),
  });
}

/* Plain descriptions for the cards (the stored ones were written for the project team). */
const DESC: Record<string, string> = {
  'Trakzee GPS': 'Live positions, speed, ignition and driver name for every tracked truck.',
  'SharePoint tracking report': "Ops team's daily Excel tracker: trip stages, checkpoints and remarks.",
  'Finance trip register': "Finance's Fleet_Operations workbook: revenue, costs and profit per trip.",
  'WhatsApp ops groups': 'Operations groups read automatically: breakdowns, loading, border and delivery news.',
  'Fuel & LPO': 'Fuel requests, LPOs and supplier invoice checks.',
};
const descOf = (i: Integration) => (i.freq === 'Excel sync' ? i.desc : DESC[i.name] ?? i.desc);
const statusOf = (i: Integration) => (i.status === 'Snapshot' ? 'Imported' : i.status);

function IntCard({ i: stored }: { i: Integration }) {
  const [busy, setBusy] = useState(false);
  const gps = useStore((s) => s.ui.gpsLive) as { at: string } | undefined;
  // Trakzee: live once the 2-minute GPS poll is running
  const i = gps && stored.logo === 'GPS' ? { ...stored, status: 'Live', freq: 'Every 2 min', last: gps.at } : stored;
  const linked = !['Not connected', 'Snapshot', 'Requested', 'Live'].includes(i.status);
  const updateNow = () => { setBusy(true); void pollNow().then((ok) => toast(ok ? 'Truck positions updated' : 'No new positions', '', ok ? 'success' : 'info')).finally(() => setBusy(false)); };
  const sync = () => {
    setBusy(true);
    setTimeout(() => {
      setBusy(false);
      patch(i.id, { last: new Date().toISOString(), ...(i.status === 'Retrying' ? { status: 'Connected' } : {}) }, i.name + ' sync simulated', 'Demo only: no data was fetched', 'info');
    }, 1100);
  };
  return (
    <div className="int-card">
      <div className="row-between">
        <div className="row" style={{ gap: 12 }}>
          <span className="int-logo" style={{ background: i.color }}>{i.logo}</span>
          <div><div className="strong">{i.name}</div><div className="small muted">{i.cat}</div></div>
        </div>
        <Badge>{statusOf(i)}</Badge>
      </div>
      <div className="small" style={{ color: 'var(--text-2)', lineHeight: 1.5, flex: 1 }}>{descOf(i)}</div>
      <div className="row-between small muted">
        <span>{i.status === 'Snapshot' ? null : <><Icon name="refresh" size={12} /> {i.freq}</>}</span>
        <span>{i.status === 'Snapshot' ? 'Updated ' + date(i.last) : i.status === 'Live' ? 'Updated ' + ago(i.last) : i.last ? 'Last sync ' + ago(i.last) : i.status === 'Not connected' ? '' : i.stat}</span>
      </div>
      <div className="row" style={{ gap: 6 }}>
        {i.freq === 'Excel sync' ? (
          <button className="btn sm" onClick={() => { document.getElementById('excel-sync')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); pickExcel(); }}><Icon name="upload" size={14} />Sync new files</button>
        ) : i.status === 'Live' ? (
          <button className="btn sm" disabled={busy} onClick={updateNow}><Icon name="refresh" size={14} />{busy ? 'Updating…' : 'Update now'}</button>
        ) : i.status === 'Not connected' ? (
          <button className="btn sm primary" onClick={() => connect(i)}><Icon name="plug" size={14} />Connect</button>
        ) : i.status === 'Snapshot' || i.status === 'Requested' ? (
          <button className="btn sm" onClick={() => syncLog(i)}><Icon name="info" size={14} />About this data</button>
        ) : (
          <>
            <button className="btn sm" disabled={busy} onClick={sync}>
              {busy ? <><span className="spinner" style={{ width: 16, height: 16, borderWidth: 2 }} /><span>Working…</span></> : <><Icon name="refresh" size={14} />Sync now</>}
            </button>
            <button className="btn sm" onClick={() => configure(i)}><Icon name="settings" size={14} />Configure</button>
          </>
        )}
        {linked && i.freq !== 'Excel sync' ? (
          <button className="icon-btn" style={{ width: 32, height: 32, marginLeft: 'auto' }} aria-label={'More for ' + i.name} onClick={(e) => openMenu(e.currentTarget, [
            { label: 'Sync log', icon: 'list', on: () => syncLog(i) },
            { label: 'Field mapping', icon: 'layers', on: () => configure(i) },
            '-',
            { label: 'Disconnect', icon: 'xCircle', danger: true, on: () => confirm({ title: 'Disconnect ' + i.name + '?', text: 'Data stops syncing. Existing records are kept.', danger: true, yes: 'Disconnect', onYes: () => patch(i.id, { status: 'Not connected', last: null }, i.name + ' disconnected', '', 'warn', 'Disconnected integration') }) },
          ])}><Icon name="moreH" size={16} /></button>
        ) : null}
      </div>
    </div>
  );
}

export function Integrations() {
  const ints = useStore((s) => s.db.integrations);
  return (
    <>
      <PageHead section="Intelligence" title="Integrations" sub="Systems connected to FCL Fleet"
        actions={<Btn icon="plus" cls="primary" onClick={requestIntegration}>Request integration</Btn>} />
      <div style={{ marginBottom: 18 }}><TrakzeeCard /></div>
      <div id="excel-sync" style={{ marginBottom: 18 }}><ExcelCard /></div>
      {ints.length ? (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(300px,1fr))', marginBottom: 18 }}>
          {ints.map((i) => <IntCard key={i.id} i={i} />)}
        </div>
      ) : (
        <div className="card" style={{ marginBottom: 18 }}><Empty icon="plug" title="No integrations yet" text="Request one to have it set up." /></div>
      )}
    </>
  );
}
