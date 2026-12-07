/* Inventory & tyres. fcl-ops never held stock, so with no records the page shows the FCL
   "no source" state (pages-fcl.js); once items, tyres or POs are added here it shows the stores
   view (spare parts, tyres, purchase orders) ported from pages-biz.js. */
import { Badge, Btn, Card, Empty, Icon, Kpis, PageHead, Tabs } from '../components/ui';
import { TableCard } from '../components/ui/DataTable';
import { openForm } from '../components/overlays/Overlays';
import { toast } from '../components/overlays/toast';
import { addPart, newPO } from '../actions/ops';
import { importData } from '../actions/admin';
import type { GenericRec } from '../data/types';
import { date, money, num } from '../lib/format';
import { log, setTable, setUi, update, useStore } from '../store/store';

const TYRE_SIZES = ['Bridgestone 315/80 R22.5', 'Michelin 315/80 R22.5', 'Triangle 385/65 R22.5', 'Double Coin 315/80'];
const POSITIONS = ['Steer L', 'Steer R', 'Drive L-outer', 'Drive L-inner', 'Drive R-outer', 'Drive R-inner', 'Trailer axle 1', 'Trailer axle 2', 'Trailer axle 3'];

export function Inventory() {
  const parts = useStore((s) => s.db.parts);
  const tyres = useStore((s) => s.db.tyres);
  const pos = useStore((s) => s.db.purchaseOrders);
  const tabUi = useStore((s) => s.ui.invTab);
  const head = (stores: boolean) => (
    <PageHead section="Operations" title="Inventory & tyres" sub={stores ? 'Spare parts, tyres by serial number and purchase orders' : 'Spare parts, tyres and purchase orders'}
      actions={<>
        {stores ? <Btn icon="clipboard" onClick={cycleCount}>Cycle count</Btn> : <Btn icon="upload" onClick={() => importData()}>Import stock list</Btn>}
        {stores ? <Btn icon="cart" onClick={() => newPO()}>New purchase order</Btn> : null}
        <Btn icon="plus" cls="primary" onClick={() => addPart()}>Add stock item</Btn>
      </>} />
  );

  if (!parts.length && !tyres.length && !pos.length)
    return (
      <>
        {head(false)}
        <Card>
          <Empty icon="box" title="No stock or tyre records in fcl-ops"
            text="fcl-ops never held spare parts, tyres or purchase orders. Import the stores list or add items to start tracking stock, tyre life per truck and purchase approvals."
            actions={<>
              <button className="btn primary" onClick={() => addPart()}><Icon name="plus" size={15} />Add stock item</button>
              <button className="btn" onClick={() => importData()}><Icon name="upload" size={15} />Import from Excel</button>
              <button className="btn" onClick={() => newPO()}><Icon name="cart" size={15} />New purchase order</button>
            </>} />
        </Card>
      </>
    );

  const tab = ['parts', 'tyres', 'po'].includes(tabUi) ? tabUi : 'parts';
  const low = parts.filter((p) => p.qty < p.reorder);
  return (
    <>
      {head(true)}
      <Kpis items={[
        { label: 'Stock value', value: money(parts.reduce((a, p) => a + (p.qty || 0) * (p.cost || 0), 0), 'k'), icon: 'box', tone: 'brand', sub: parts.length + ' items tracked' },
        { label: 'Below reorder level', value: low.length, icon: 'alert', tone: 'red', sub: low.length ? 'click to list them' : 'none', onClick: () => { setUi({ invTab: 'parts' }); setTable('parts', { filter: 'low', page: 1 }); } },
        { label: 'POs awaiting approval', value: pos.filter((p) => p.status === 'Pending approval').length, icon: 'cart', tone: 'amber' },
        { label: 'Tyres in service', value: tyres.length, icon: 'tyre', tone: 'blue' },
        { label: 'Tyres below 4 mm', value: tyres.filter((t) => t.tread < 4).length, icon: 'alert', tone: 'red' },
      ]} />
      <Tabs active={tab} onPick={(x) => setUi({ invTab: x })} items={[
        { id: 'parts', label: 'Spare parts', count: parts.length },
        { id: 'tyres', label: 'Tyres', count: tyres.length },
        { id: 'po', label: 'Purchase orders', count: pos.length },
      ]} />
      {tab === 'parts' ? <Parts rows={parts} /> : tab === 'tyres' ? <Tyres rows={tyres} /> : <Pos rows={pos} />}
    </>
  );
}

function cycleCount() {
  openForm({
    title: 'Start cycle count', icon: 'clipboard',
    fields: [
      { name: 'area', label: 'Area', type: 'select', options: ['All bins', 'Brakes & filters (A-01 to A-06)', 'Tyre store', 'Lubricants'], value: 'All bins' },
      { name: 'who', label: 'Counter', type: 'select', options: ['Stores team', 'Workshop supervisor'], value: 'Stores team' },
    ],
    submit: 'Start count',
    onSubmit: (x) => { update((d) => log(d, 'Started cycle count · ' + x.area, x.who)); toast('Cycle count started', 'Count sheet sent to stores tablet · variance report when done'); },
  });
}

const editPart = (sku: string, fn: (p: GenericRec) => void) => update((d) => { const p = d.parts.find((x) => x.sku === sku); if (p) fn(p); });

function Parts({ rows }: { rows: GenericRec[] }) {
  const pos = useStore((s) => s.db.purchaseOrders);
  return (
    <TableCard id="parts" rows={rows} pageSize={12} search={['name', 'sku', 'cat', 'supplier']} searchPlaceholder="Search part, SKU, supplier…"
      empty={{ icon: 'box', title: 'No stock items', text: 'Add spare parts or import your stock list to track reorder levels and costs per job card.', actions: <button className="btn primary" onClick={() => addPart()}>Add item</button> }}
      filter={{ options: [{ id: 'all', label: 'All' }, { id: 'low', label: 'Below reorder' }, { id: 'ok', label: 'In stock' }], fn: (p, f) => (f === 'low' ? p.qty < p.reorder : p.qty >= p.reorder) }}
      bulk={[{ label: 'Create PO for selected', icon: 'cart', on: (ids) => newPO({ items: ids.join(', ') }) }]}
      columns={[
        { key: 'name', label: 'Part', render: (p) => <><div className="cell-main">{p.name}</div><div className="cell-sub mono">{p.sku}{p.bin ? ' · bin ' + p.bin : ''}</div></> },
        { key: 'cat', label: 'Category' },
        { key: 'qty', label: 'In stock', align: 'right', render: (p) => <span className={p.qty < p.reorder ? 'tx-red strong' : ''}>{num(p.qty)}</span> },
        { key: 'reorder', label: 'Reorder at', align: 'right', render: (p) => num(p.reorder) },
        { key: 'use', label: 'Used / month', align: 'right', render: (p) => num(p.use) },
        { key: 'cover', label: 'Cover', align: 'right', sortVal: (p) => p.qty / (p.use || 1), render: (p) => { if (!p.use) return <span className="faint">—</span>; const w = (p.qty / p.use) * 4.3; return w > 8 ? Math.round(w / 4.3) + ' months' : Math.round(w * 7) + ' days'; } },
        { key: 'cost', label: 'Unit cost', align: 'right', render: (p) => money(p.cost, p.cost < 10 ? 2 : undefined) },
        {
          key: 'st', label: 'Action', sort: false, csv: false,
          render: (p) => {
            const n = Math.max(p.reorder * 2 - p.qty, 1);
            return p.qty < p.reorder
              ? <button className="btn xs primary" onClick={(e) => { e.stopPropagation(); newPO({ supplier: p.supplier, items: p.name + ' × ' + n, amount: Math.round((p.cost || 0) * n) }); }}><Icon name="cart" size={13} />Draft PO</button>
              : p.qty < p.reorder * 1.3 ? <Badge>Watch</Badge> : <Badge>OK</Badge>;
          },
        },
      ]}
      rowMenu={(p) => [
        {
          label: 'Adjust stock', icon: 'edit', on: () => openForm({
            title: 'Adjust stock · ' + p.name, icon: 'edit',
            fields: [{ name: 'qty', label: 'Counted quantity', type: 'number', value: p.qty, required: true }, { name: 'reason', label: 'Reason', type: 'select', options: ['Cycle count', 'Damaged', 'Found', 'Returned from job'], value: 'Cycle count' }],
            submit: 'Save',
            onSubmit: (x) => { editPart(p.sku, (q) => { q.qty = x.qty; }); update((d) => log(d, 'Stock adjusted (' + x.reason + ')', p.sku), 'Stock adjusted', p.name + ' → ' + x.qty); },
          }),
        },
        {
          label: 'Receive stock', icon: 'download', on: () => openForm({
            title: 'Receive · ' + p.name, icon: 'download',
            fields: [{ name: 'qty', label: 'Quantity received', type: 'number', value: p.reorder, min: 1, required: true }, { name: 'po', label: 'Against PO', type: 'select', placeholder: '— none —', options: pos.map((x) => x.id) }],
            submit: 'Receive',
            onSubmit: (x) => { editPart(p.sku, (q) => { q.qty += x.qty; }); update((d) => log(d, 'Received ' + x.qty + (x.po ? ' against ' + x.po : ''), p.sku), 'Stock received', '+' + x.qty + ' ' + p.name); },
          }),
        },
      ]} />
  );
}

function Tyres({ rows }: { rows: GenericRec[] }) {
  const plates = useStore((s) => s.db.vehicles).slice(0, 200).map((v) => v.plate);
  const fitTyre = () => openForm({
    title: 'Fit tyre', icon: 'tyre',
    fields: [
      { name: 'sn', label: 'Serial number', required: true },
      { name: 'brand', label: 'Brand / size', type: 'select', options: TYRE_SIZES, value: TYRE_SIZES[0] },
      { name: 'plate', label: 'Truck / trailer', type: 'select', required: true, placeholder: 'Select truck', options: plates },
      { name: 'pos', label: 'Position', type: 'select', options: POSITIONS, value: POSITIONS[0] },
      { name: 'tread', label: 'Tread depth (mm)', type: 'number', value: 16, step: '0.1' },
    ],
    submit: 'Fit tyre',
    onSubmit: (x) => update((d) => { d.tyres.unshift({ id: x.sn, sn: x.sn, brand: x.brand, plate: x.plate, pos: x.pos, km: 0, tread: x.tread || 0, cpk: 0, action: 'OK' }); log(d, 'Fitted tyre ' + x.sn, x.plate); }, 'Tyre fitted', x.sn + ' on ' + x.plate),
  });
  const setTyre = (sn: string, fn: (t: GenericRec) => void) => update((d) => { const t = d.tyres.find((y) => y.sn === sn); if (t) fn(t); });
  return (
    <TableCard id="tyres" title="Tyre management · by serial number" sub="Every tyre tracked from fitting to retread or scrap" rows={rows} pageSize={12} search={['sn', 'brand', 'plate', 'pos']}
      empty={{ icon: 'tyre', title: 'No tyres tracked', actions: <button className="btn primary" onClick={fitTyre}>Fit tyre</button> }}
      toolbar={<button className="btn sm" onClick={fitTyre}><Icon name="plus" size={14} />Fit tyre</button>}
      filter={{ options: [{ id: 'all', label: 'All' }, { id: 'Replace', label: 'Replace' }, { id: 'Rotate', label: 'Rotate' }, { id: 'OK', label: 'OK' }], fn: (t, f) => t.action === f }}
      columns={[
        { key: 'sn', label: 'Serial', render: (t) => <span className="mono strong">{t.sn}</span> },
        { key: 'brand', label: 'Brand / size' },
        { key: 'plate', label: 'Fitted on', render: (t) => <><span className="mono">{t.plate}</span> · <span className="muted">{t.pos}</span></> },
        { key: 'km', label: 'km run', align: 'right', render: (t) => num(t.km) },
        { key: 'tread', label: 'Tread', align: 'right', render: (t) => <span className={t.tread < 4 ? 'tx-red strong' : ''}>{Number(t.tread || 0).toFixed(1)} mm</span> },
        { key: 'cpk', label: '$ / 1,000 km', align: 'right', render: (t) => '$' + Number(t.cpk || 0).toFixed(2) },
        { key: 'action', label: 'Next action', render: (t) => <Badge>{t.action}</Badge> },
      ]}
      rowMenu={(t) => [
        {
          label: 'Record tread reading', icon: 'edit', on: () => openForm({
            title: 'Tread reading · ' + t.sn, icon: 'tyre', fields: [{ name: 'tread', label: 'Tread (mm)', type: 'number', step: '0.1', value: t.tread, required: true }], submit: 'Save',
            onSubmit: (x) => { setTyre(t.sn, (y) => { y.tread = x.tread; y.action = x.tread < 4 ? 'Replace' : x.tread < 6 ? 'Rotate' : 'OK'; }); toast('Reading saved', t.sn); },
          }),
        },
        { label: 'Send to retread', icon: 'refresh', on: () => { setTyre(t.sn, (y) => { y.action = 'Retread'; }); toast('Sent to retread', t.sn); } },
        { label: 'Scrap', icon: 'trash', danger: true, on: () => update((d) => { const k = d.tyres.findIndex((y) => y.sn === t.sn); if (k >= 0) d.tyres.splice(k, 1); log(d, 'Scrapped tyre', t.sn); }, 'Tyre scrapped', t.sn, 'warn') },
      ]} />
  );
}

const setPo = (id: string, status: string, action: string, msg: string, sub?: string, tone?: 'warn') =>
  update((d) => { const p = d.purchaseOrders.find((x) => x.id === id); if (p) p.status = status; log(d, action, id); }, msg, sub, tone);

function Pos({ rows }: { rows: GenericRec[] }) {
  return (
    <TableCard id="pos" rows={rows} pageSize={10} search={['id', 'supplier', 'items']} defaultSort="date" defaultDir="desc"
      empty={{ icon: 'cart', title: 'No purchase orders', actions: <button className="btn primary" onClick={() => newPO()}>New purchase order</button> }}
      columns={[
        { key: 'id', label: 'PO', render: (p) => <span className="mono strong">{p.id}</span> },
        { key: 'supplier', label: 'Supplier' },
        { key: 'items', label: 'Items' },
        { key: 'amount', label: 'Amount', align: 'right', render: (p) => money(p.amount) },
        { key: 'date', label: 'Date', render: (p) => date(p.date) },
        { key: 'status', label: 'Status', render: (p) => <Badge>{p.status}</Badge> },
        {
          key: 'a', label: '', sort: false, csv: false,
          render: (p) => p.status === 'Pending approval'
            ? <button className="btn xs primary" onClick={(e) => { e.stopPropagation(); setPo(p.id, 'Ordered', 'Approved purchase order', p.id + ' approved', 'Sent to ' + p.supplier); }}>Approve</button>
            : p.status === 'Ordered'
              ? <button className="btn xs" onClick={(e) => { e.stopPropagation(); setPo(p.id, 'Received', 'Received goods', 'Goods received', p.id + ' · stock updated · bill posted to Tally'); }}>Receive</button>
              : null,
        },
      ]}
      rowMenu={(p) => [
        { label: 'Download PDF', icon: 'download', on: () => toast('PO PDFs come with document templates', 'Print this page meanwhile', 'info') },
        { label: 'Email to supplier', icon: 'mail', on: () => toast('PO emailed', p.supplier) },
        '-',
        { label: 'Cancel PO', icon: 'xCircle', danger: true, on: () => setPo(p.id, 'Cancelled', 'Cancelled purchase order', p.id + ' cancelled', '', 'warn') },
      ]} />
  );
}
