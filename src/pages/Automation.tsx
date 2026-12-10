/* Automations: WhatsApp and email workflows. Nothing is sent from this version (no WhatsApp Business
   or email connection), and the page says so. Port of App.pages.automation (pages-gov.js). */
import { Badge, Btn, Card, Icon, Kpis, PageHead } from '../components/ui';
import { CloseButton } from '../components/overlays/Overlays';
import { openModal } from '../components/overlays/overlayStore';
import { toast } from '../components/overlays/toast';
import type { Automation as AutoRec } from '../data/types';
import { num, uid } from '../lib/format';
import { log, update, useStore } from '../store/store';
import { brief } from './admin/aiEngine';
import { Sw, WaPreview, waConnected, form } from './admin/shared';

function editAuto(a: AutoRec) {
  form({
    title: 'Edit · ' + a.name, icon: 'zap',
    fields: [
      { name: 'name', label: 'Name', value: a.name, required: true },
      { name: 'desc', label: 'When / who', value: a.desc, full: true },
      { name: 'channel', label: 'Channel', type: 'select', options: ['WhatsApp', 'Email', 'Email + WhatsApp', 'SMS'], value: a.channel },
      { name: 'lang', label: 'Language', type: 'select', options: ['English', 'Kiswahili', 'Both'], value: a.lang || 'English' },
    ],
    submit: 'Save',
    onSubmit: (x) => update((d) => { const y = d.automations.find((k) => k.id === a.id); if (y) Object.assign(y, x); log(d, 'Edited automation', x.name); }, 'Automation saved', x.name),
  });
}

function newAuto() {
  const customers = useStore.getState().db.customers;
  form({
    title: 'New automation', icon: 'zap', size: 'lg', sub: 'When something happens, send a message or take an action.',
    fields: [
      { name: 'name', label: 'Name', required: true, placeholder: 'e.g. Notify customer at border', full: true },
      { name: 'trigger', label: 'When', type: 'select', options: ['Trip status changes', 'Truck enters geofence', 'Document expires in N days', 'Invoice becomes overdue', 'LPO fill is flagged', 'Job card waits longer than N hours', 'Every day at a time'] },
      { name: 'cond', label: 'Only if', type: 'select', options: ['Always', ...customers.slice(0, 8).map((c) => 'Customer is ' + c.name), 'Amount above $5,000', 'Delay more than 6 h'] },
      { name: 'action', label: 'Then', type: 'select', options: ['Send WhatsApp message', 'Send email', 'Create task', 'Hold LPO', 'Block dispatch', 'Call webhook'] },
      { name: 'to', label: 'To', type: 'select', options: ['Driver', 'Customer contact', 'Fleet manager', 'Accounts', 'MD', 'Custom number'] },
      { name: 'msg', label: 'Message', type: 'textarea', full: true, value: 'Hello {customer.contact}, truck {trip.truck} carrying {trip.cargo} has reached {trip.location}. New ETA: {trip.eta}. — FCL' },
    ],
    submit: 'Create automation',
    onSubmit: (x) => update((d) => {
      d.automations.push({ id: uid('AU'), name: x.name, desc: x.trigger + ' → ' + String(x.action).toLowerCase() + ' to ' + String(x.to).toLowerCase(), channel: /email/i.test(x.action) ? 'Email' : 'WhatsApp', on: true, sent: 0, cond: x.cond, msg: x.msg });
      log(d, 'Created automation', x.name);
    }, 'Automation created', x.name + ' · nothing is sent until WhatsApp / email is connected', 'info'),
  });
}

const TEMPLATES: [string, string, string, string][] = [
  ['trip_instructions', 'Driver', 'Habari {driver}, trip {trip} · {route}. Load at {loading_point}. Deliver by {deadline}. Fuel LPO: {lpo_qr}', 'Draft'],
  ['delivery_update', 'Customer', 'Your load {trip} has reached {location}. New ETA {eta}. Track live: {link}', 'Draft'],
  ['payment_reminder', 'Customer', 'Reminder: invoice {invoice} for {amount} was due on {due}. Statement attached.', 'Draft'],
  ['doc_expiry', 'Staff', '{document} for {owner} expires on {date}. Please start renewal.', 'Draft'],
  ['breakdown_alert', 'Workshop', 'BREAKDOWN {truck} at {location}: {issue}. Recovery team please confirm.', 'Draft'],
];

function templates() {
  openModal({
    title: 'WhatsApp message templates', size: 'lg', sub: 'Drafts to submit to Meta for approval once the WhatsApp Business API is connected',
    body: TEMPLATES.map(([n, to, t, s]) => (
      <div key={n} className="list-row" style={{ alignItems: 'flex-start' }}>
        <span className="kpi-ic tone-green"><Icon name="message" size={15} /></span>
        <div className="grow">
          <div className="row"><span className="mono strong small">{n}</span><span className="badge gray nodot">{to}</span><Badge tone="gray">{s}</Badge></div>
          <div className="small muted" style={{ marginTop: 4 }}>{t}</div>
        </div>
        <button className="btn xs" onClick={() => toast('Template editor', n + ' · editing templates comes with the WhatsApp connection', 'info')}>Edit</button>
      </div>
    )),
    foot: (
      <>
        <CloseButton />
        <button className="btn primary" onClick={() => toast('Template not submitted', 'Submitting to Meta needs a connected WhatsApp Business API number', 'warn')}><Icon name="plus" size={15} />New template</button>
      </>
    ),
  });
}

export function Automation() {
  const d = useStore((s) => s.db);
  const F = useStore((s) => s.F);
  const wa = waConnected(d.integrations);
  const toggle = (a: AutoRec) => {
    const on = !a.on;
    update((x) => { const y = x.automations.find((k) => k.id === a.id); if (y) y.on = on; log(x, (on ? 'Enabled' : 'Paused') + ' automation', a.name); },
      a.name + (on ? ' switched on' : ' paused'), on && !wa ? 'Nothing is sent until sending from the Fleet Ai number is switched on' : '', 'info');
  };
  return (
    <>
      <PageHead section="Intelligence" title="Automations" sub="WhatsApp and email workflows that run without anyone pressing a button"
        actions={<><Btn icon="file" onClick={templates}>Message templates</Btn><Btn icon="plus" cls="primary" onClick={newAuto}>New automation</Btn></>} />
      <Kpis items={[
        { label: 'Active automations', value: d.automations.filter((a) => a.on).length + ' / ' + d.automations.length, icon: 'zap', tone: 'brand' },
        { label: 'Messages sent today', value: num(wa ? d.automations.reduce((a, x) => a + (x.on ? x.sent : 0), 0) : 0), icon: 'send', tone: 'green', sub: wa ? undefined : 'nothing is sent yet' },
        { label: 'Hours saved this month', value: '0 h', icon: 'clock', tone: 'blue', sub: 'vs manual calls & emails' },
        { label: 'Delivery rate', value: '—', icon: 'checkCircle', tone: 'purple' },
      ]} />
      <div className="grid g-main">
        <Card title="Workflows" sub="Not sending yet · WhatsApp groups are connected (reading only); sending from the Fleet Ai number is switched on once FCL confirms who gets which messages">
          {d.automations.map((a) => (
            <div key={a.id} className="list-row" style={{ gap: 14 }}>
              <span className={'kpi-ic ' + (a.on ? 'tone-green' : 'tone-gray')}><Icon name={a.channel.includes('WhatsApp') ? 'message' : 'mail'} size={16} /></span>
              <div className="grow"><div className="strong">{a.name}</div><div className="small muted">{a.desc}</div></div>
              <span className="small muted hide-sm" style={{ width: 120, textAlign: 'right' }}>{a.on ? (wa ? num(a.sent) + ' sent today' : 'Ready · not sending') : 'Paused'}</span>
              <span className="badge gray nodot hide-sm">{a.channel}</span>
              <button className="icon-btn" style={{ width: 32, height: 32 }} title="Edit" aria-label={'Edit ' + a.name} onClick={() => editAuto(a)}><Icon name="edit" size={15} /></button>
              <Sw on={a.on} onChange={() => toggle(a)} cls="green" label={a.name} />
            </div>
          ))}
        </Card>
        <Card title="Preview · management brief" sub="What managers receive at 06:00"
          actions={<button className="btn sm" onClick={() => toast('Test not sent', 'Sending needs a connected WhatsApp Business API number', 'warn')}><Icon name="send" size={14} />Send test</button>}>
          <WaPreview text={brief(d, F)} />
          <div className="small muted" style={{ marginTop: 12 }}>Managers can reply with a number to drill in — or approve LPOs and payments directly from WhatsApp.</div>
        </Card>
      </div>
    </>
  );
}
