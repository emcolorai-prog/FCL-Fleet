/* Expense vouchers: KPIs and the approval table. Port of X.vouchers (pages-fcl.js). */
import { Badge, Icon, Kpis } from '../../components/ui';
import { TableCard } from '../../components/ui/DataTable';
import { toast } from '../../components/overlays/toast';
import { ago, money, sum } from '../../lib/format';
import { update, useStore } from '../../store/store';
import type { GenericRec } from '../../data/types';
import { newVoucher, openVoucher, vAmount, voucherStep } from '../../actions/biz';

export function Vouchers() {
  const list = useStore((s) => s.db.vouchers) || [];
  const st = (s: string) => list.filter((v) => v.stage === s);
  const usd = (arr: GenericRec[]) => sum(arr.filter((v) => v.currency === 'USD'), (v) => v.amount);
  return (
    <>
      <Kpis items={[
        { label: 'Waiting for supervisor', value: st('Pending supervisor').length, icon: 'users', tone: 'amber' },
        { label: 'Waiting for operations', value: st('Pending operations').length, icon: 'route', tone: 'amber' },
        { label: 'Waiting for finance', value: st('Pending finance').length, icon: 'dollar', tone: 'amber' },
        { label: 'Paid (USD vouchers)', value: money(usd(st('Paid'))), icon: 'checkCircle', tone: 'green', sub: st('Paid').length + ' vouchers' },
        { label: 'Above rate card', value: list.filter((v) => v.overRate && !['Paid', 'Rejected'].includes(v.stage)).length, icon: 'alert', tone: 'red', sub: 'open, need a look' },
      ]} />
      <TableCard id="vch" rows={list} pageSize={12} search={['id', 'plate', 'trip', 'driver', 'desc', 'receiver']} onRow={(v) => openVoucher(v.id)}
        title="Expense vouchers" sub="Trip expenses paid on the road · approval chain Supervisor → Operations → Finance"
        actions={<button className="btn sm primary" onClick={() => newVoucher()}><Icon name="plus" size={14} />Raise voucher</button>}
        filter={{ options: [{ id: 'all', label: 'All' }, { id: 'Pending supervisor', label: 'Supervisor' }, { id: 'Pending operations', label: 'Operations' }, { id: 'Pending finance', label: 'Finance' }, { id: 'Approved', label: 'To pay' }, { id: 'Paid', label: 'Paid' }, { id: 'Rejected', label: 'Rejected' }], fn: (v, f) => v.stage === f }}
        bulk={[{
          label: 'Approve to next stage', icon: 'check',
          on: (ids) => {
            const open = list.filter((v) => ids.includes(v.id) && !['Paid', 'Rejected'].includes(v.stage)).map((v) => v.id);
            update((d) => open.forEach((id) => voucherStep(d, id, true)));
            toast(open.length + ' vouchers moved on', 'Next approvers notified');
          },
        }]}
        empty={{ icon: 'receipt', title: 'No vouchers yet', text: 'Trip expenses such as border fees, fines, repairs and parking are raised here and approved in three steps.' }}
        columns={[
          { key: 'id', label: 'Voucher', render: (v) => <><div className="mono strong">{v.id}</div><div className="cell-sub">{ago(v.date)}</div></> },
          { key: 'plate', label: 'Truck · trip', render: (v) => <><div className="mono">{v.plate}</div><div className="cell-sub">{v.trip}</div></> },
          { key: 'desc', label: 'Expense', render: (v) => <><div className="cell-main">{v.desc}</div><div className="cell-sub">to {v.receiver} · {v.pay}</div></> },
          { key: 'amount', label: 'Amount', align: 'right', render: (v) => <><span className="strong">{vAmount(v)}</span>{v.overRate ? <div className="cell-sub tx-red">above rate card</div> : null}</> },
          { key: 'proofs', label: 'Proofs', align: 'right', render: (v) => (v.proofs ? v.proofs : <span className="tx-red strong">0</span>) },
          { key: 'stage', label: 'Stage', render: (v) => <Badge tone={v.stage === 'Rejected' ? 'red' : ['Paid', 'Approved'].includes(v.stage) ? 'green' : 'amber'}>{v.stage}</Badge> },
        ]}
        rowMenu={(v) => [
          { label: 'Open voucher', icon: 'eye', on: () => openVoucher(v.id) },
          { label: 'Print', icon: 'printer', on: () => { openVoucher(v.id); setTimeout(() => window.print(), 300); } },
        ]} />
    </>
  );
}
