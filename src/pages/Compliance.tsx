/* Compliance: TIRA insurance register, Tanzania Police traffic fines, TERMIS parking and the master
   data / data-quality notes. Port of the FCL compliance view (pages-fcl.js). */
import { Badge, Btn, Card, Empty, Kpis, PageHead, SrcNote, Tabs } from '../components/ui';
import { TableCard } from '../components/ui/DataTable';
import { csvDownload } from '../actions/common';
import { checkWaDoc, openDocFile, renewDoc, uploadDoc } from '../actions/biz';
import type { DocumentRec } from '../data/types';
import { ago, date, now, num, sum } from '../lib/format';
import { isFcl, setUi, useStore } from '../store/store';

const TABS = ['ins', 'claims', 'police', 'wa'];

export function Compliance() {
  const d = useStore((s) => s.db);
  const F = useStore((s) => s.F);
  const tab = useStore((s) => (TABS.includes(s.ui.compTab) ? s.ui.compTab : 'ins')) as string;
  // the register: documents with an expiry; the ones picked up from WhatsApp have a tab of their own
  const waDocs = d.documents.filter((x) => x.source === 'whatsapp');
  const docs = d.documents.filter((x) => x.source !== 'whatsapp' || !!x.expiry);
  const toCheck = waDocs.filter((x) => x.renewal === 'Needs checking').length;
  // insurance claims from FCL's Excel claims tracker (lib/excel)
  const claims = d.incidents.filter((x) => x.type === 'Insurance claim');
  const openClaim = (x: (typeof claims)[number]) => !(x.claim?.closed || x.claim?.flag === 'CLOSED');
  // days left counted to today with live GPS on, else to the day of the FCL export (lib/format now)
  const snap = now();
  const dl = (x: DocumentRec) => Math.floor((Date.parse(x.expiry) - snap) / 864e5);

  const head = (
    <PageHead section="Governance" title="Insurance & fines" sub="TIRA insurance register, Tanzania Police fines and TERMIS parking — checked automatically"
      actions={<>
        <Btn icon="download" onClick={() => csvDownload('fcl-insurance.csv', docs.map((x) => ({ ...x, days: dl(x) })), [
          { key: 'owner', label: 'Asset' }, { key: 'assetType', label: 'Type' }, { key: 'name', label: 'Cover' }, { key: 'note', label: 'Cover note' }, { key: 'expiry', label: 'Expiry' }, { key: 'days', label: 'Days left' },
        ])}>Export register</Btn>
        <Btn icon="upload" cls="primary" onClick={() => uploadDoc()}>Upload document</Btn>
      </>} />
  );
  if (!isFcl(d) || !F)
    return <>{head}<Card><Empty icon="shield" title="No compliance data loaded" text="Upload a document to start the register." /></Card></>;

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
      { id: 'claims', label: 'Insurance claims', count: claims.filter(openClaim).length || claims.length },
      { id: 'police', label: 'Police fines', count: fined.length },
      { id: 'wa', label: 'From WhatsApp', count: toCheck || waDocs.length, icon: 'file' },
    ]} />
  );

  let body;
  if (tab === 'ins')
    body = (
      <>
        <div style={{ marginBottom: 12 }}><SrcNote>Insurance expiry is checked with TIRA. Upload road licence, transit and permit documents here to track their expiry too.</SrcNote></div>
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
  else if (tab === 'claims')
    body = (
      <>
        <div style={{ marginBottom: 12 }}><SrcNote>From FCL's Insurance Claims Tracker (Excel, Reliance Insurance){F.meta.excel?.claims ? ', as of ' + date(F.meta.excel.claims.asOf) : ''}. It follows each claim's progress; amounts stay with Finance. Sync a newer copy on the Integrations page.</SrcNote></div>
        <TableCard id="fcl-claims" rows={claims} pageSize={15} search={['plate', 'title', 'detail', 'status', (x) => x.id]} defaultSort="date" defaultDir="desc"
          empty={{ icon: 'shield', title: 'No insurance claims yet', text: 'Sync the Insurance Claims Tracker on the Integrations page.' }}
          filter={{ options: [{ id: 'all', label: 'All' }, { id: 'open', label: 'Open' }, { id: 'stale', label: 'No update 7+ days' }, { id: 'closed', label: 'Closed' }],
            fn: (x, f) => (f === 'open' ? openClaim(x) : f === 'closed' ? !openClaim(x) : /no update/i.test(x.claim?.flag || '')) }}
          columns={[
            { key: 'id', label: 'Claim', render: (x) => <><div className="mono strong">{x.id}</div><div className="cell-sub">{x.date ? date(x.date) : 'date not set'}</div></> },
            { key: 'plate', label: 'Truck', render: (x) => <><span className="mono strong">{x.plate || '—'}</span>{x.claim?.bdRef ? <div className="cell-sub mono">{x.claim.bdRef}</div> : null}</> },
            { key: 'title', label: 'Incident', render: (x) => <><div className="cell-main">{x.claim?.type || 'Type not set'}{x.claim?.loc ? ' · ' + x.claim.loc : ''}</div><div className="cell-sub" style={{ maxWidth: 360, whiteSpace: 'normal' }}>{x.claim?.desc || ''}</div></> },
            { key: 'status', label: 'Status', render: (x) => <><Badge tone={openClaim(x) ? 'amber' : 'green'}>{x.status}</Badge>{x.claim?.reported ? <div className="cell-sub">reported {date(x.claim.reported)}</div> : <div className="cell-sub tx-red">not reported to insurer</div>}</> },
            { key: 'update', label: 'Latest update', sortVal: (x) => x.claim?.updateDate || '', csv: (x) => x.claim?.update || '', render: (x) => <><div className="small" style={{ maxWidth: 280, whiteSpace: 'normal' }}>{x.claim?.update || '—'}</div><div className="cell-sub">{x.claim?.updateDate ? date(x.claim.updateDate) : ''}{x.claim?.flag && x.claim.flag !== 'CLOSED' && x.claim.flag !== 'OPEN' ? ' · ' + String(x.claim.flag).toLowerCase() : ''}</div></> },
            { key: 'days', label: 'Days open', align: 'right', sortVal: (x) => x.claim?.daysOpen ?? -1, csv: (x) => x.claim?.daysOpen ?? '', render: (x) => (x.claim?.daysOpen != null ? x.claim.daysOpen : '—') },
          ]} />
      </>
    );
  else if (tab === 'wa')
    body = (
      <>
        <div style={{ marginBottom: 12 }}><SrcNote>PDFs posted in the WhatsApp groups that name a truck or trailer but hold no amount (registration cards, licences, a driver's papers). Each is kept on every plate it names. Open it, then Check to say what it is and when it expires.</SrcNote></div>
        <TableCard id="fcl-wa-docs" rows={waDocs} pageSize={15} search={['owner', 'name', 'note', (x) => ((x.also as string[]) || []).join(' ')]} defaultSort="received" defaultDir="desc"
          empty={{ icon: 'file', title: 'No documents from WhatsApp yet', text: 'A PDF with no amount that names a truck lands here.' }}
          filter={{ options: [{ id: 'all', label: 'All' }, { id: 'check', label: 'Needs checking' }, { id: 'done', label: 'Checked' }], fn: (x, f) => (f === 'check' ? x.renewal === 'Needs checking' : x.renewal !== 'Needs checking') }}
          columns={[
            { key: 'received', label: 'Posted', sortVal: (x) => (x.wa as { t?: number })?.t || 0, csv: (x) => ((x.wa as { t?: number })?.t ? new Date((x.wa as { t: number }).t).toISOString() : ''), render: (x) => { const w = (x.wa || {}) as { t?: number; who?: string; g?: string }; return <><div className="cell-main">{w.t ? date(new Date(w.t).toISOString()) : '—'}</div><div className="cell-sub">{[w.who, w.g].filter(Boolean).join(' · ')}</div></>; } },
            { key: 'owner', label: 'Truck / trailer', render: (x) => <><div className="mono strong">{x.owner}</div><div className="cell-sub">{(x.also as string[])?.length ? 'with ' + (x.also as string[]).join(', ') : String(x.assetType || x.kind || '')}</div></> },
            { key: 'name', label: 'Document', render: (x) => <><div className="cell-main">{x.name}</div><div className="cell-sub">{x.note || ''}</div></> },
            { key: 'expiry', label: 'Expires', sortVal: (x) => x.expiry || '', render: (x) => (x.expiry ? date(x.expiry) : '—') },
            { key: 'renewal', label: 'Status', render: (x) => <Badge tone={x.renewal === 'Needs checking' ? 'amber' : 'green'}>{x.renewal === 'Needs checking' ? 'Needs checking' : 'Checked'}</Badge> },
            { key: 'open', label: '', sort: false, csv: () => '', render: (x) => <div className="row" style={{ gap: 6, justifyContent: 'flex-end' }}><button className="btn xs" onClick={(e) => { e.stopPropagation(); openDocFile(x); }}>Open</button><button className="btn xs" onClick={(e) => { e.stopPropagation(); checkWaDoc(x); }}>{x.renewal === 'Needs checking' ? 'Check' : 'Edit'}</button></div> },
          ]}
          rowMenu={(x) => [
            { label: 'Open the PDF', icon: 'file', on: () => openDocFile(x) },
            { label: x.renewal === 'Needs checking' ? 'Check' : 'Edit', icon: 'check', on: () => checkWaDoc(x) },
          ]} />
      </>
    );
  else {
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
  }

  return <>{head}{kp}{tabs}{body}</>;
}
