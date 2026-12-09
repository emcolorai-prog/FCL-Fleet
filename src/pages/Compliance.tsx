/* Compliance: TIRA insurance register, Tanzania Police traffic fines, TERMIS parking and the master
   data / data-quality notes. Port of the FCL compliance view (pages-fcl.js). */
import { Badge, Btn, Card, Empty, Icon, Kpis, PageHead, SrcNote, Tabs } from '../components/ui';
import { TableCard } from '../components/ui/DataTable';
import { csvDownload } from '../actions/common';
import { renewDoc, uploadDoc } from '../actions/biz';
import { importData } from '../actions/admin';
import type { DocumentRec } from '../data/types';
import { ago, date, num, sum } from '../lib/format';
import { isFcl, setUi, useStore } from '../store/store';

const TABS = ['ins', 'police', 'quality'];

export function Compliance() {
  const d = useStore((s) => s.db);
  const F = useStore((s) => s.F);
  const tab = useStore((s) => (TABS.includes(s.ui.compTab) ? s.ui.compTab : 'ins')) as string;
  const docs = d.documents;
  const snap = F ? Date.parse(F.meta.snapshot) : Date.now();
  const dl = (x: DocumentRec) => Math.floor((Date.parse(x.expiry) - snap) / 864e5);

  const head = (
    <PageHead section="Governance" title="Insurance & fines" sub="TIRA insurance register, Tanzania Police fines and TERMIS parking — checked automatically by fcl-ops"
      actions={<>
        <Btn icon="download" onClick={() => csvDownload('fcl-insurance.csv', docs.map((x) => ({ ...x, days: dl(x) })), [
          { key: 'owner', label: 'Asset' }, { key: 'assetType', label: 'Type' }, { key: 'name', label: 'Cover' }, { key: 'note', label: 'Cover note' }, { key: 'expiry', label: 'Expiry' }, { key: 'days', label: 'Days left' },
        ])}>Export register</Btn>
        <Btn icon="upload" cls="primary" onClick={() => uploadDoc()}>Upload document</Btn>
      </>} />
  );
  if (!isFcl(d) || !F)
    return <>{head}<Card><Empty icon="shield" title="No compliance data loaded" text="Insurance, police fines and parking checks come from FCL's fcl-ops export. Load the FCL data, or upload a document." /></Card></>;

  const assets = F.assets || [];
  const fined = assets.filter((a) => a.fine && a.fine.has);
  const lapsed = docs.filter((x) => dl(x) < 0);
  const kp = (
    <Kpis items={[
      { label: 'Assets insured', value: docs.filter((x) => dl(x) >= 0).length + ' / ' + assets.length, icon: 'shield', tone: 'green' },
      { label: 'Insurance expiring (30 d)', value: docs.filter((x) => dl(x) >= 0 && dl(x) <= 30).length, icon: 'clock', tone: 'amber' },
      { label: 'Insurance lapsed', value: lapsed.length, icon: 'alert', tone: 'red', sub: lapsed.map((x) => x.owner).join(', ') },
      { label: 'Unpaid police fines', value: fined.length, icon: 'flag', tone: 'red', sub: fined.length ? 'TZS ' + num(sum(fined, (a) => a.fine.amount)) : 'none' },
      { label: 'Parking debts (TERMIS)', value: assets.filter((a) => a.parking && a.parking.outstanding).length, icon: 'building', tone: 'gray', sub: 'no bills found' },
    ]} />
  );
  const tabs = (
    <Tabs active={tab} onPick={(x) => setUi({ compTab: x })} items={[
      { id: 'ins', label: 'Insurance', count: docs.length, icon: 'shield' },
      { id: 'police', label: 'Police fines', count: fined.length },
      { id: 'quality', label: 'Master data & quality', icon: 'database' },
    ]} />
  );

  let body;
  if (tab === 'ins')
    body = (
      <>
        <div style={{ marginBottom: 12 }}><SrcNote>Only insurance expiry is known (TIRA). Road licence, transit and other permit expiry dates are not held in fcl-ops — upload them here or through the master-data template.</SrcNote></div>
        <TableCard id="fcl-ins" rows={docs} pageSize={15} search={['owner', 'name', 'note', 'assetType']} defaultSort="expiry" defaultDir="asc"
          empty={{ icon: 'shield', title: 'No documents yet' }}
          filter={{ options: [{ id: 'all', label: 'All' }, { id: 'lapsed', label: 'Lapsed' }, { id: 'soon', label: '≤ 30 days' }, { id: 'truck', label: 'Trucks' }, { id: 'trailer', label: 'Trailers' }],
            fn: (x, f) => (f === 'lapsed' ? dl(x) < 0 : f === 'soon' ? dl(x) >= 0 && dl(x) <= 30 : (x.assetType || x.kind) === f) }}
          columns={[
            { key: 'owner', label: 'Asset', render: (x) => <><div className="mono strong">{x.owner}</div><div className="cell-sub">{String(x.assetType || x.kind || '').replace('_', ' ')}{x.oos ? ' · out of service' : ''}</div></> },
            { key: 'name', label: 'Cover', render: (x) => <><div className="cell-main">{x.name.replace('Motor insurance · ', '')}</div><div className="cell-sub mono">{x.note || ''}</div></> },
            { key: 'premium', label: 'Premium', align: 'right', render: (x) => (x.premium ? x.cur + ' ' + num(x.premium) : '—') },
            { key: 'expiry', label: 'Expires', render: (x) => date(x.expiry) },
            { key: 'days', label: 'Days left', align: 'right', sortVal: dl, csv: dl, render: (x) => { const n = dl(x); return <span className={'strong ' + (n < 0 ? 'tx-red' : n <= 30 ? 'tx-amber' : '')}>{n < 0 ? 'lapsed ' + -n + ' d' : n}</span>; } },
            { key: 'checked', label: 'Checked', render: (x) => <span className="muted small">{x.checked ? ago(x.checked) : '—'}</span> },
          ]}
          rowMenu={(x) => [
            { label: 'Renew', icon: 'refresh', on: () => renewDoc(x) },
            { label: 'Upload certificate', icon: 'upload', on: () => uploadDoc({ owner: x.owner }) },
          ]} />
      </>
    );
  else if (tab === 'police') {
    const rows = assets.filter((a) => a.fine).map((a) => ({ ...a, id: a.id, amt: a.fine.amount || 0, has: a.fine.has ? 'Unpaid' : 'None' }));
    body = (
      <TableCard id="fcl-police" rows={rows} pageSize={15} search={['reg']} defaultSort="amt" defaultDir="desc"
        title="Tanzania Police traffic-fine portal" sub="Latest confirmed lookup per vehicle · amounts in TZS"
        empty={{ icon: 'flag', title: 'No police lookups in this export' }}
        filter={{ options: [{ id: 'all', label: 'All' }, { id: 'Unpaid', label: 'Unpaid' }], fn: (a, f) => a.has === f }}
        columns={[
          { key: 'reg', label: 'Vehicle', render: (a) => <span className="mono strong">{a.reg}</span> },
          { key: 'type', label: 'Type', render: (a) => String(a.type || '').replace('_', ' ') },
          { key: 'has', label: 'Result', render: (a) => <Badge tone={a.has === 'Unpaid' ? 'red' : 'green'}>{a.has}</Badge> },
          { key: 'amt', label: 'Amount (TZS)', align: 'right', render: (a) => (a.amt ? num(a.amt) : '—') },
          { key: 'cnt', label: 'Fines', align: 'right', sortVal: (a) => a.fine.count || 0, csv: (a) => a.fine.count || 0, render: (a) => a.fine.count || 0 },
          { key: 'chk', label: 'Checked', sortVal: (a) => a.fine.checked || '', csv: (a) => a.fine.checked || '', render: (a) => <span className="muted small">{a.fine.checked ? ago(a.fine.checked) : '—'}</span> },
        ]} />
    );
  } else {
    const m = F.meta;
    const unmatched: string[] = [...new Set<string>(m.unmatched || [])];
    body = (
      <div className="grid g-2">
        <Card title="Master data still needed" sub="From master-data-gaps.md · transport team fills the template"
          foot={<button className="btn sm primary" onClick={() => importData()}><Icon name="upload" size={14} />Import completed template</button>}>
          <div className="gap-list">
            {(m.gaps || []).map((g, i) => (
              <div key={g} className="list-row"><span className="step-n" style={{ width: 24, height: 24, fontSize: 11 }}>{i + 1}</span><span className="grow">{g}</span><Badge tone="amber">Missing</Badge></div>
            ))}
          </div>
        </Card>
        <Card title="Data-quality notes">
          {(m.quality || []).map((q) => <div key={q} className="list-row" style={{ alignItems: 'flex-start' }}><Icon name="info" size={15} /><span className="small">{q}</span></div>)}
          {unmatched.length ? <div className="small muted" style={{ marginTop: 10 }}>Registrations in the tracking report that match no asset: <span className="mono">{unmatched.slice(0, 12).join(', ')}</span></div> : null}
        </Card>
      </div>
    );
  }

  return <>{head}{kp}{tabs}{body}</>;
}
