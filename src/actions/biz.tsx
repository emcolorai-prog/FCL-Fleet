/* Customer, order, invoice, voucher and compliance actions. Port of A.newCustomer, A.openCustomer,
   A.newOrder, A.newInvoice, A.openInvoice, A.invoiceForTrip, A.recordPayment, A.newVoucher,
   A.openVoucher, A.voucherAct, A.issueAdvance, A.newIncident, A.renewDoc, A.uploadDoc (legacy
   actions.js) and X.custModal (pages-fcl.js). Drawer and modal bodies read the store, so they
   update live after an action. */
import { voucherFlags } from '../lib/moneyCheck';
import type { ReactNode } from 'react';
import type { Draft } from 'immer';
import { Avatar, Badge, Icon, Progress, SrcNote } from '../components/ui';
import { closeAll, closeOverlay, closeTop, openDrawer, openModal } from '../components/overlays/overlayStore';
import { CloseButton, openForm as openFormRaw } from '../components/overlays/Overlays';
import type { FormOpts } from '../components/overlays/overlayStore';
import { toast } from '../components/overlays/toast';
import { ROUTES } from '../data/reference';
import type { Customer, Db, DocumentRec, GenericRec, Trip } from '../data/types';
import { download, toCsv } from '../lib/download';
import { getFile } from '../lib/receipts';
import { ago, avColor, date, daysFrom, money, num } from '../lib/format';
import { Forecast } from '../lib/trips';
import { isFcl, log, notify, update, useStore } from '../store/store';
import { openTrip } from './trips';
import { newDriver, newTrip } from './admin';

export interface OrderPre { customer?: string }
export interface InvoicePre { customer?: string; trip?: string; amount?: number }

const db = () => useStore.getState().db;
/* The shared form starts a select with no value and no placeholder as '' although it shows the
   first option, so required selects fail and optional ones submit ''. Like the legacy DOM form,
   such a select takes its first option. */
const openForm = (o: FormOpts) =>
  openFormRaw({
    ...o,
    fields: o.fields.map((f) =>
      f.type === 'select' && (f.value == null || f.value === '') && !f.placeholder && f.options?.length
        ? { ...f, value: typeof f.options[0] === 'object' ? f.options[0].value : f.options[0] }
        : f),
  });
const today = () => new Date().toISOString().slice(0, 10);
const plus = (days: number) => { const x = new Date(); x.setDate(x.getDate() + days); return x.toISOString().slice(0, 10); };
const noData = (what: string, then?: () => void) => {
  toast('Add ' + what + ' first', 'This form needs ' + what + ' to choose from', 'warn');
  if (then) setTimeout(then, 300);
};
/** Next number in a series like INV-7801, from the highest existing id. */
const nextNo = (list: { id: string }[], prefix: string, floor: number) =>
  Math.max(floor, ...list.map((x) => (x.id.startsWith(prefix) ? +x.id.slice(prefix.length) || 0 : 0))) + 1;
const findCustomer = (d: Db | Draft<Db>, key: string) => d.customers.find((c) => c.name === key || c.id === key);

/* ================= customers ================= */

export const newCustomer = () =>
  openForm({
    title: 'Add customer', icon: 'briefcase', size: 'lg', submit: 'Add customer',
    fields: [
      { name: 'name', label: 'Company name', required: true },
      { name: 'industry', label: 'Industry', type: 'select', options: ['Mining', 'Construction', 'FMCG', 'Agriculture', 'Beverages', 'Manufacturing', 'Energy', 'Freight forwarding'] },
      { name: 'contact', label: 'Contact person', required: true },
      { name: 'email', label: 'Email', type: 'email', required: true },
      { name: 'phone', label: 'Phone / WhatsApp' },
      { name: 'city', label: 'City' },
      { name: 'tin', label: 'TIN / VAT number' },
      { name: 'limit', label: 'Credit limit (USD)', type: 'number', value: 30000 },
      { name: 'terms', label: 'Payment terms', type: 'select', options: ['30 days', '45 days', '60 days', 'Cash on delivery'] },
      { name: 'portal', label: 'Portal', type: 'checkbox', text: 'Invite to customer tracking portal', value: true },
    ],
    onSubmit: (v) => {
      if (findCustomer(db(), v.name)) { toast('Customer already exists', v.name + ' is in the list', 'warn'); return false; }
      const c: Customer = {
        id: 'C-' + nextNo(db().customers, 'C-', 100), name: v.name, industry: v.industry, contact: v.contact, email: v.email, phone: v.phone, city: v.city, tin: v.tin, terms: v.terms,
        trips: 0, revenue: 0, rev26: 0, last: null, legs: {}, ontime: 1, outstanding: 0, limit: v.limit || 0, dso: 0, since: new Date().toISOString(), status: 'Active', portal: v.portal,
      };
      update((d) => { d.customers.unshift(c); log(d, 'Added customer', c.name); }, 'Customer ' + c.name + ' added', v.portal ? 'Portal invite sent to ' + v.email : '');
    },
  });

/** Opens a customer by id or name (legacy A.openCustomer) or by record (legacy X.custModal). */
export function openCustomer(c: string | Customer) {
  const d = db();
  const rec = typeof c === 'string' ? findCustomer(d, c) : c;
  if (!rec) return;
  if (isFcl(d)) return fclCustomer(rec.id);
  appCustomer(rec.id);
}

const useCustomer = (id: string) => useStore((s) => s.db.customers.find((c) => c.id === id));

function CustomerDocs({ name }: { name: string }) {
  const invoices = useStore((s) => s.db.invoices).filter((i) => i.customer === name);
  const orders = useStore((s) => s.db.orders).filter((o) => o.customer === name);
  if (!invoices.length && !orders.length) return null;
  return (
    <div className="drawer-section" style={{ marginTop: 14 }}>
      <h4>Raised in FCL Fleet</h4>
      {invoices.slice(0, 6).map((i) => (
        <div key={i.id} className="list-row" style={{ cursor: 'pointer' }} onClick={() => openInvoice(i.id)}>
          <span className="mono strong">{i.id}</span><span className="grow small muted">due {date(i.due)}</span><span className="strong num">{money(i.amount)}</span><Badge>{i.status}</Badge>
        </div>
      ))}
      {orders.slice(0, 6).map((o) => (
        <div key={o.id} className="list-row">
          <span className="mono strong">{o.id}</span><span className="grow small muted">{o.route} · {o.cargo}</span><span className="strong num">{money(o.value)}</span><Badge>{o.stage}</Badge>
        </div>
      ))}
    </div>
  );
}

function FclCustomerBody({ id }: { id: string }) {
  const c = useCustomer(id);
  const all = useStore((s) => s.db.trips);
  if (!c) return null;
  const trips = all.filter((t) => t.customer === c.name).slice(0, 10);
  return (
    <>
      <div className="kv three" style={{ marginBottom: 14 }}>
        {([['Revenue (all)', money(c.revenue)], ['Revenue 2026', money(c.rev26)], ['Last trip', c.last ? date(c.last) : '—']] as const).map(([k, v]) => (
          <div key={k} className="kpi" style={{ padding: 12 }}><div className="small muted">{k}</div><div className="strong" style={{ fontSize: 17 }}>{v}</div></div>
        ))}
      </div>
      {trips.map((t) => (
        <div key={t.id} className="list-row" style={{ cursor: 'pointer' }} onClick={() => openTrip(t.id)}>
          <span className="mono strong">{t.id}</span><span className="grow small muted">{t.route}</span><Forecast t={t} />
        </div>
      ))}
      {c.contact || c.email || c.phone || c.tin ? (
        <div className="kv" style={{ marginTop: 14 }}>
          {([['Contact', c.contact], ['Phone', c.phone], ['Email', c.email], ['TIN', c.tin], ['Billing currency', c.currency], ['Payment terms', c.terms]] as const)
            .filter(([, v]) => v)
            .map(([k, v]) => <div key={k}><div className="k">{k}</div><div className="v">{v}</div></div>)}
        </div>
      ) : null}
      <CustomerDocs name={c.name} />
      <div style={{ marginTop: 12 }}>
        <SrcNote>Add legal entity, TIN, contacts, billing currency and payment terms with Edit customer.</SrcNote>
      </div>
    </>
  );
}

function editCustomerMaster(id: string) {
  const c = findCustomer(db(), id);
  if (!c) return;
  openForm({
    title: 'Customer master data · ' + c.name, icon: 'briefcase', size: 'lg', submit: 'Save',
    fields: [
      { name: 'legal', label: 'Legal entity name', value: c.legal || c.name },
      { name: 'tin', label: 'TIN', value: c.tin || '' },
      { name: 'contact', label: 'Contact person', value: c.contact || '' },
      { name: 'phone', label: 'Phone', value: c.phone || '' },
      { name: 'email', label: 'Email', type: 'email', value: c.email || '' },
      { name: 'currency', label: 'Billing currency', type: 'select', options: ['USD', 'TZS', 'ZMW'], value: c.currency || 'USD' },
      { name: 'terms', label: 'Payment terms', type: 'select', options: ['30 days', '45 days', '60 days', 'Cash'], value: c.terms || '30 days' },
    ],
    onSubmit: (v) => {
      update((d) => {
        const x = d.customers.find((y) => y.id === id);
        if (x) Object.assign(x, { legal: v.legal, tin: v.tin, contact: v.contact, phone: v.phone, email: v.email, currency: v.currency, terms: v.terms });
        log(d, 'Updated customer master data', c.name);
      }, 'Customer saved', c.name);
    },
  });
}

function fclCustomer(id: string) {
  const c = findCustomer(db(), id)!;
  const mid = openModal({
    title: c.name, size: 'lg', sub: 'Customer · ' + c.trips + ' trip legs',
    body: <FclCustomerBody id={id} />,
    foot: (
      <>
        <CloseButton />
        <button className="btn" onClick={() => { closeOverlay(mid); newOrder({ customer: c.name }); }}><Icon name="file" size={15} />New quotation</button>
        <button className="btn primary" onClick={() => editCustomerMaster(id)}><Icon name="edit" size={15} />Edit customer</button>
      </>
    ),
  });
}

function AppCustomerBody({ id }: { id: string }) {
  const c = useCustomer(id);
  const all = useStore((s) => s.db);
  if (!c) return null;
  const inv = all.invoices.filter((i) => i.customer === c.name);
  const tr = all.trips.filter((t) => t.customer === c.name);
  const out = c.outstanding || 0, limit = c.limit || 0;
  const hot = out > limit * 0.6;
  return (
    <>
      <div className="kv three" style={{ marginBottom: 20 }}>
        {([['Revenue (MTD)', money(c.revenue)], ['Trips (MTD)', c.trips], ['On-time', c.ontime != null ? Math.round(c.ontime * 100) + '%' : '—'],
          ['Outstanding', <span className={hot ? 'tx-red' : ''}>{money(out)}</span>], ['Credit limit', money(limit)], ['Avg days to pay', (c.dso ?? 0) + ' days']] as [string, ReactNode][]).map(([k, v]) => (
          <div key={k} className="kpi" style={{ padding: 12 }}><div className="small muted">{k}</div><div className="strong" style={{ fontSize: 17 }}>{v}</div></div>
        ))}
      </div>
      <div className="drawer-section">
        <h4>Credit used</h4>
        <Progress p={(out / (limit || 1)) * 100} color={hot ? 'var(--red)' : 'var(--c1)'} />
        <div className="small muted" style={{ marginTop: 6 }}>{Math.round((out / (limit || 1)) * 100)}% of credit limit used</div>
      </div>
      <div className="drawer-section">
        <h4>Contact</h4>
        <div className="kv">
          {([['Contact person', c.contact], ['Email', c.email], ['Phone', c.phone], ['City', c.city]] as const).map(([k, v]) => <div key={k}><div className="k">{k}</div><div className="v">{v || '—'}</div></div>)}
        </div>
      </div>
      <div className="drawer-section">
        <h4>Active & recent trips</h4>
        {tr.length ? tr.slice(0, 6).map((t) => (
          <div key={t.id} className="list-row"><a className="mono strong" href="#" onClick={(e) => { e.preventDefault(); openTrip(t.id); }}>{t.id}</a><span className="grow muted">{t.route}</span><Badge>{t.status}</Badge></div>
        )) : <div className="muted small">No trips yet.</div>}
      </div>
      <div className="drawer-section">
        <h4>Invoices</h4>
        {inv.length ? inv.slice(0, 6).map((i) => (
          <div key={i.id} className="list-row"><a className="mono strong" href="#" onClick={(e) => { e.preventDefault(); openInvoice(i.id); }}>{i.id}</a><span className="grow muted">due {date(i.due)}</span><span className="strong num">{money(i.amount)}</span><Badge>{i.status}</Badge></div>
        )) : <div className="muted small">No invoices yet.</div>}
      </div>
    </>
  );
}

function appCustomer(id: string) {
  const c = findCustomer(db(), id)!;
  openDrawer({
    kicker: 'Customer · ' + (c.industry || '—'), title: c.name, wide: true,
    lead: <Avatar name={c.name} cls="lg" color={avColor(c.name)} />,
    sub: <><Badge>{c.status}</Badge>{c.portal ? <Badge tone="blue">Portal active</Badge> : null}</>,
    body: <AppCustomerBody id={id} />,
    foot: (
      <>
        <button className="btn primary" onClick={() => newOrder({ customer: c.name })}><Icon name="file" size={16} />New quotation</button>
        <button className="btn" onClick={() => newTrip({ customer: c.name })}><Icon name="route" size={16} />New trip</button>
        <button className="btn" onClick={() => {
          const inv = db().invoices.filter((i) => i.customer === c.name);
          download('statement-' + c.name.replace(/\W+/g, '-') + '.csv', toCsv(inv, [{ key: 'id', label: 'Invoice' }, { key: 'issued', label: 'Issued' }, { key: 'due', label: 'Due' }, { key: 'amount', label: 'Amount' }, { key: 'status', label: 'Status' }]));
          toast('Statement downloaded', inv.length + ' invoices');
        }}><Icon name="download" size={16} />Statement</button>
        <button className="btn" onClick={() => { update((d) => log(d, 'Sent statement reminder', c.name)); toast('Reminder sent', 'Statement and overdue invoices emailed to ' + (c.contact || c.name)); }}><Icon name="mail" size={16} />Send reminder</button>
      </>
    ),
  });
}

/* ================= quotations / orders ================= */

export function newOrder(pre: OrderPre = {}) {
  if (!db().customers.length) return noData('a customer', newCustomer);
  openForm({
    title: 'New quotation', icon: 'file', size: 'lg', submit: 'Create quotation',
    sub: 'Price is suggested from the route rate card. Margins below 15% need MD approval.',
    fields: [
      { name: 'customer', label: 'Customer', type: 'select', required: true, options: db().customers.map((c) => c.name), value: pre.customer },
      { name: 'route', label: 'Route', type: 'select', required: true, options: ROUTES.map((r) => ({ value: r.id, label: r.name + ' · rate $' + num(r.price) })) },
      { name: 'cargo', label: 'Cargo', required: true },
      { name: 'trucks', label: 'Number of trucks', type: 'number', value: 1, min: 1 },
      { name: 'rate', label: 'Rate per truck (USD)', type: 'number', placeholder: 'Leave blank for rate card' },
      { name: 'valid', label: 'Valid until', type: 'date', value: plus(14) },
      { name: 'send', label: 'Send', type: 'checkbox', text: 'Send quotation PDF by email and WhatsApp', value: true, full: true },
    ],
    onSubmit: (v) => {
      const r = ROUTES.find((x) => x.id === v.route)!;
      const rate: number = v.rate || r.price;
      const trucks: number = v.trucks || 1;
      const id = 'SO-' + nextNo(db().orders, 'SO-', 2100);
      const o: GenericRec = {
        id, customer: v.customer, route: r.name, routeId: r.id, cargo: v.cargo, trucks, value: rate * trucks, stage: 'Quotation', valid: v.valid,
        date: new Date().toISOString(), owner: db().me.name, margin: Math.round(((rate - (r.fuel + r.border + r.driver + r.tolls + r.km * 0.32)) / rate) * 100),
      };
      update((d) => { d.orders.unshift(o); log(d, 'Created quotation', id); }, 'Quotation ' + id + ' created', v.send ? 'PDF sent to ' + v.customer : money(o.value));
    },
  });
}

/* ================= invoices ================= */

export function newInvoice(pre: InvoicePre = {}) {
  if (!db().customers.length) return noData('a customer', newCustomer);
  openForm({
    title: 'Raise invoice', icon: 'receipt', submit: 'Raise invoice', secondary: 'Save as draft',
    sub: 'Posts a sales voucher to Tally and emails the PDF to the customer.',
    fields: [
      { name: 'customer', label: 'Customer', type: 'select', required: true, options: db().customers.map((c) => c.name), value: pre.customer },
      { name: 'trip', label: 'Trip ticket', type: 'select', placeholder: '— none —', options: db().trips.filter((t) => ['Delivered', 'Invoiced', 'In transit'].includes(t.status)).slice(0, 300).map((t) => t.id), value: pre.trip },
      { name: 'amount', label: 'Amount (USD)', type: 'number', required: true, value: pre.amount ?? '', min: 0 },
      { name: 'vat', label: 'VAT', type: 'select', options: ['Zero-rated (transit)', '18% VAT', 'Exempt'] },
      { name: 'due', label: 'Due date', type: 'date', value: plus(30) },
      { name: 'currency', label: 'Currency', type: 'select', options: ['USD', 'TZS', 'ZMW'] },
      { name: 'send', label: 'Send', type: 'checkbox', text: 'Email invoice PDF to customer now', value: true, full: true },
    ],
    onSubmit: (v, draft) => {
      const id = 'INV-' + nextNo(db().invoices, 'INV-', 7800);
      update((d) => {
        d.invoices.unshift({ id, customer: v.customer, trip: v.trip || '—', amount: v.amount, vat: v.vat, currency: v.currency, issued: new Date().toISOString(), due: new Date(v.due || plus(30)).toISOString(), status: draft ? 'Draft' : 'Due', paid: 0 });
        const t = d.trips.find((x) => x.id === v.trip);
        if (t && !draft) { t.status = 'Invoiced'; t.stage = 5; }
        const c = findCustomer(d, v.customer);
        if (c && !draft) c.outstanding = (c.outstanding || 0) + v.amount;
        log(d, (draft ? 'Saved draft ' : 'Raised ') + 'invoice ' + money(v.amount), id);
      }, draft ? 'Draft ' + id + ' saved' : 'Invoice ' + id + ' raised', draft ? '' : 'Posted to Tally' + (v.send ? ' · PDF emailed to customer' : ''));
    },
  });
}

export function invoiceForTrip(t: Trip) {
  const ex = db().invoices.find((i) => i.trip === t.id);
  if (ex) return openInvoice(ex.id);
  newInvoice({ customer: t.customer, trip: t.id, amount: t.revenue ?? undefined });
}

function InvoiceBody({ id }: { id: string }) {
  const i = useStore((s) => s.db.invoices.find((x) => x.id === id));
  const co = useStore((s) => s.db.company) as Db['company'] & { address?: string; tin?: string };
  const trip = useStore((s) => (i ? s.db.trips.find((t) => t.id === i.trip) : undefined));
  if (!i) return null;
  const od = daysFrom(i.due);
  const late = od < 0 && i.status !== 'Paid';
  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 24 }}>
      <div className="row-between" style={{ alignItems: 'flex-start' }}>
        <div className="row" style={{ gap: 10 }}>
          <img src="./assets/img/fcl-logo.svg" alt="FCL" style={{ height: 46, width: 'auto' }} />
          <div><div className="strong">{co.name}</div><div className="small muted">{[co.address, co.tin ? 'TIN ' + co.tin : ''].filter(Boolean).join(' · ') || 'Dar es Salaam, Tanzania'}</div></div>
        </div>
        <div className="right"><div style={{ fontSize: 22, fontWeight: 800, fontFamily: 'var(--font-display)' }}>INVOICE</div><div className="mono">{i.id}</div></div>
      </div>
      <div className="kv" style={{ margin: '22px 0' }}>
        <div><div className="k">Bill to</div><div className="v">{i.customer}</div></div>
        <div><div className="k">Trip ticket</div><div className="v mono">{i.trip}</div></div>
        <div><div className="k">Issued</div><div className="v">{date(i.issued)}</div></div>
        <div><div className="k">Due</div><div className={'v ' + (late ? 'tx-red' : '')}>{date(i.due)}{late ? ' · ' + Math.abs(od) + ' days overdue' : ''}</div></div>
      </div>
      <table className="tbl compact">
        <thead><tr><th>Description</th><th className="right">Amount</th></tr></thead>
        <tbody>
          <tr><td>Freight charges · {trip?.route || 'transport services'}</td><td className="right num">{money(i.amount * 0.92, 2)}</td></tr>
          <tr><td>Border & documentation fees</td><td className="right num">{money(i.amount * 0.08, 2)}</td></tr>
          <tr><td className="strong">Total ({i.currency || 'USD'})</td><td className="right strong num">{money(i.amount, 2)}</td></tr>
          <tr><td className="muted">Paid</td><td className="right num muted">{money(i.paid, 2)}</td></tr>
          <tr><td className="strong">Balance due</td><td className="right strong num">{money(i.amount - i.paid, 2)}</td></tr>
        </tbody>
      </table>
    </div>
  );
}

function InvoiceFoot({ id }: { id: string }) {
  const i = useStore((s) => s.db.invoices.find((x) => x.id === id));
  if (!i) return null;
  return (
    <>
      <button className="btn" onClick={() => window.print()}><Icon name="printer" size={15} />Print</button>
      <button className="btn" onClick={() => { toast('Use Print to save a PDF', 'Choose "Save as PDF" in the print dialog', 'info'); window.print(); }}><Icon name="download" size={15} />PDF</button>
      {i.status !== 'Paid' ? (
        <>
          <button className="btn" onClick={() => { update((d) => log(d, 'Sent payment reminder', i.id)); toast('Reminder sent', 'Email + WhatsApp to ' + i.customer + ' with invoice PDF'); }}><Icon name="send" size={15} />Send reminder</button>
          <button className="btn primary" onClick={() => { closeTop(); recordPayment(i.id); }}><Icon name="dollar" size={15} />Record payment</button>
        </>
      ) : null}
    </>
  );
}

function InvoiceSub({ id }: { id: string }) {
  const i = useStore((s) => s.db.invoices.find((x) => x.id === id));
  return i ? <>{i.customer} · <Badge>{i.status}</Badge></> : null;
}

export function openInvoice(id: string) {
  if (!db().invoices.find((x) => x.id === id)) return;
  openModal({ title: 'Invoice ' + id, size: 'lg', sub: <InvoiceSub id={id} />, body: <InvoiceBody id={id} />, foot: <InvoiceFoot id={id} /> });
}

/** Records a customer payment against an invoice (by id or record). */
export function recordPayment(inv: string | GenericRec) {
  const i = typeof inv === 'string' ? db().invoices.find((x) => x.id === inv) : inv;
  if (!i) return;
  openForm({
    title: 'Record payment · ' + i.id, icon: 'dollar', tone: 'green', submit: 'Record payment',
    fields: [
      { name: 'amount', label: 'Amount received (USD)', type: 'number', value: i.amount - i.paid, required: true, min: 0 },
      { name: 'date', label: 'Date received', type: 'date', value: today() },
      { name: 'method', label: 'Method', type: 'select', options: ['Bank transfer', 'Cheque', 'Mobile money', 'Cash'] },
      { name: 'ref', label: 'Bank reference' },
    ],
    onSubmit: (v) => {
      update((d) => {
        const x = d.invoices.find((y) => y.id === i.id);
        if (!x) return;
        x.paid = Math.min(x.amount, x.paid + v.amount);
        x.status = x.paid >= x.amount ? 'Paid' : 'Partially paid';
        (x.payments = x.payments || []).push({ amount: v.amount, date: v.date, method: v.method, ref: v.ref });
        const c = findCustomer(d, x.customer);
        if (c) c.outstanding = Math.max(0, (c.outstanding || 0) - v.amount);
        log(d, 'Posted receipt ' + money(v.amount), x.id);
      }, 'Payment recorded', money(v.amount) + ' against ' + i.id + ' · receipt posted to Tally');
    },
  });
}

/* ================= expense vouchers ================= */

/* A voucher that looks right is approved when it is raised; a flagged one waits for one approval, by
   Finance or ops (lib/moneyCheck.ts). Vouchers raised under the older three-step chain
   ("Pending supervisor / operations / finance") wait the same way. */
export const VCH_CHECK = 'Needs checking';
export const vchWaiting = (stage: string) => stage === VCH_CHECK || /^Pending /.test(stage);

export function newVoucher(pre: { trip?: string } = {}) {
  const live = db().trips.filter((t) => ['In transit', 'At border', 'Loading'].includes(t.status));
  if (!live.length) return toast('No active trips', 'Vouchers are raised against an active trip', 'warn');
  openForm({
    title: 'Raise expense voucher', icon: 'receipt', size: 'lg', submit: 'Raise voucher',
    sub: 'Approved at once when it looks right. An unusually high amount, a missing receipt or a repeat goes to Finance or ops.',
    fields: [
      { name: 'trip', label: 'Trip', type: 'select', required: true, placeholder: 'Select trip', options: live.slice(0, 300).map((t) => ({ value: t.id, label: t.id + ' · ' + t.plate + ' · ' + t.driver })), value: pre.trip },
      { name: 'desc', label: 'Expense', type: 'select', required: true, options: ['Border clearance fee', 'Weighbridge fine', 'Tyre repair – roadside', 'Parking & night security', 'Escort fee (abnormal load)', 'Police abstract', 'Offloading labour', 'Mechanic call-out', 'Toll top-up', 'Driver accommodation', 'Other'] },
      { name: 'amount', label: 'Amount', type: 'number', required: true, min: 1 },
      { name: 'currency', label: 'Currency', type: 'select', options: ['USD', 'TZS', 'ZMW', 'CDF'] },
      { name: 'receiver', label: 'Receiver name', required: true },
      { name: 'phone', label: 'Receiver phone', placeholder: '+255 7…' },
      { name: 'pay', label: 'Pay by', type: 'select', options: ['Mobile money', 'Cash', 'Bank'] },
      { name: 'proof', label: 'Receipt / proof', type: 'file' },
      { name: 'comment', label: 'Comment', type: 'textarea', full: true },
    ],
    onSubmit: (v) => {
      const s = db();
      const t = s.trips.find((x) => x.id === v.trip)!;
      const id = 'VCH-' + nextNo(s.vouchers || [], 'VCH-', 5120);
      const at = new Date().toISOString();
      const flags = voucherFlags({ trip: t.id, desc: v.desc, amount: +v.amount, currency: v.currency, proof: !!v.proof }, (s.vouchers || []) as unknown as Parameters<typeof voucherFlags>[1]);
      update((d) => {
        (d.vouchers = d.vouchers || []).unshift({
          id, plate: t.plate, trip: t.id, driver: t.driver, desc: v.desc, amount: v.amount, currency: v.currency, receiver: v.receiver, phone: v.phone, pay: v.pay,
          stage: flags.length ? VCH_CHECK : 'Approved', flags, proofs: v.proof ? 1 : 0, proofName: v.proof || null, overRate: flags.some((f) => /unusually high/.test(f)), raisedBy: d.me.name, date: at, comment: v.comment,
          trail: [{ who: d.me.name, role: 'Raised', act: 'Raised', at }, ...(flags.length ? [] : [{ who: 'FCL Fleet', role: 'Automatic', act: 'Approved', at }])],
        });
        log(d, 'Raised voucher ' + id, t.id);
      }, 'Voucher ' + id + (flags.length ? ' flagged' : ' approved'), flags.length ? 'Waiting for Finance or ops: ' + flags.join('; ') : 'Nothing looked wrong · ready to pay');
    },
  });
}

/** Approves a waiting voucher, marks an approved one paid, or rejects it. Call inside an update() recipe. */
export function voucherStep(d: Draft<Db>, id: string, approve: boolean, note?: string) {
  const x = (d.vouchers || []).find((v) => v.id === id);
  if (!x || x.stage === 'Paid' || x.stage === 'Rejected') return;
  const role = d.me.role || 'Finance or ops';
  const at = new Date().toISOString();
  x.trail = x.trail || [];
  if (!approve) {
    x.stage = 'Rejected';
    x.trail.push({ who: d.me.name, role, act: 'Rejected' + (note ? ' – ' + note : ''), at });
    log(d, 'Rejected voucher', x.id);
    return;
  }
  x.stage = vchWaiting(x.stage) ? 'Approved' : 'Paid';
  x.trail.push({ who: d.me.name, role, act: x.stage === 'Paid' ? 'Paid' : 'Approved', at });
  log(d, (x.stage === 'Paid' ? 'Paid' : 'Approved') + ' voucher', x.id);
}

/** Legacy A.voucherAct: approve or reject a voucher, and save. */
export function voucherAct(id: string, approve: boolean, note?: string) {
  update((d) => voucherStep(d, id, approve, note));
}

const vTone = (s: string) => (s === 'Rejected' ? 'red' : s === 'Paid' || s === 'Approved' ? 'green' : 'amber');
export const vAmount = (v: GenericRec) => (v.currency === 'USD' ? money(v.amount) : num(v.amount) + ' ' + v.currency);
const useVoucher = (id: string) => useStore((s) => (s.db.vouchers || []).find((v) => v.id === id));

function VoucherSub({ id }: { id: string }) {
  const x = useVoucher(id);
  return x ? <><Badge tone={vTone(x.stage)}>{x.stage}</Badge>{x.overRate ? <Badge tone="red">Unusually high</Badge> : null}</> : null;
}

function VoucherBody({ id }: { id: string }) {
  const x = useVoucher(id);
  if (!x) return null;
  const i = vchWaiting(x.stage) ? 1 : 2; // raised is done; waiting on the check, or on payment
  const done = x.stage === 'Paid' || x.stage === 'Rejected';
  return (
    <>
      {vchWaiting(x.stage) && x.flags?.length ? <div className="rc-banner bad"><Icon name="alert" size={15} /><span><b>Flagged for Finance or ops:</b> {x.flags.join('; ')}.</span></div> : null}
      <div className="kv" style={{ marginBottom: 18 }}>
        <div><div className="k">Expense</div><div className="v">{x.desc}</div></div>
        <div><div className="k">Amount</div><div className="v" style={{ fontSize: 18 }}>{vAmount(x)}</div></div>
        <div><div className="k">Truck · trip</div><div className="v mono">{x.plate} · <a href="#" onClick={(e) => { e.preventDefault(); openTrip(x.trip); }}>{x.trip}</a></div></div>
        <div><div className="k">Driver</div><div className="v">{x.driver || '—'}</div></div>
        <div><div className="k">Receiver</div><div className="v">{x.receiver}<br /><span className="small muted">{x.phone || ''}</span></div></div>
        <div><div className="k">Pay by</div><div className="v">{x.pay}</div></div>
        <div><div className="k">Raised by</div><div className="v">{x.raisedBy} · {ago(x.date)}</div></div>
        <div><div className="k">Proofs</div><div className="v">{x.proofs ? x.proofs + ' attached' + (x.proofName ? ' (' + x.proofName + ', file not stored)' : '') : <span className="tx-red">None attached</span>}</div></div>
      </div>
      <div className="drawer-section">
        <h4>Approval</h4>
        <div className="row wrap" style={{ gap: 6, marginBottom: 12 }}>
          {['Raised', x.flags?.length === 0 ? 'Approved automatically' : 'Finance or ops', 'Paid'].map((s, k) => (
            <span key={s} className="row" style={{ gap: 6 }}>
              {k ? <Icon name="chevronRight" size={14} /> : null}
              <Badge nodot tone={x.stage === 'Rejected' ? 'gray' : k < i || done ? 'green' : k === i ? 'amber' : 'gray'}>{s}</Badge>
            </span>
          ))}
        </div>
        <ol className="timeline">
          {(x.trail || []).map((s: { act: string; who: string; role: string; at: string }, k: number) => (
            <li key={k} className="done"><span className="tl-dot" /><div className="row-between grow"><span><b>{s.act}</b> · {s.who} <span className="muted">({s.role})</span></span><span className="small muted">{date(s.at, true)}</span></div></li>
          ))}
        </ol>
      </div>
      {x.comment ? <div className="drawer-section"><h4>Comments</h4><p>{x.comment}</p></div> : null}
    </>
  );
}

function VoucherFoot({ id }: { id: string }) {
  const x = useVoucher(id);
  if (!x) return null;
  const done = x.stage === 'Paid' || x.stage === 'Rejected';
  const nextLbl = x.stage === 'Approved' ? 'Mark paid' : 'Approve';
  return (
    <>
      {done ? null : (
        <>
          <button className="btn primary" onClick={() => {
            update((d) => voucherStep(d, id, true));
            const st = (db().vouchers || []).find((v) => v.id === id)?.stage;
            closeAll();
            toast(id + ' · ' + st, st === 'Paid' ? 'Marked paid · ' + x.pay + ' payment is made outside FCL Fleet' : 'Ready to pay');
          }}><Icon name="check" size={15} />{nextLbl}</button>
          <button className="btn danger" onClick={() => openForm({
            title: 'Reject ' + id, icon: 'xCircle', tone: 'red', submit: 'Reject voucher',
            fields: [
              { name: 'why', label: 'Reason', required: true, type: 'select', options: ['No receipt', 'Amount too high', 'Duplicate', 'Not trip related', 'Other'] },
              { name: 'note', label: 'Comment', type: 'textarea', full: true },
            ],
            onSubmit: (v) => { update((d) => voucherStep(d, id, false, v.why + (v.note ? ' (' + v.note + ')' : ''))); closeAll(); toast(id + ' rejected', v.why, 'warn'); },
          })}>Reject</button>
        </>
      )}
      <button className="btn" onClick={() => window.print()}><Icon name="printer" size={15} />Print voucher</button>
    </>
  );
}

export function openVoucher(id: string) {
  if (!(db().vouchers || []).find((v) => v.id === id)) return;
  openDrawer({
    kicker: 'Expense voucher', title: id,
    lead: <span className="kpi-ic tone-amber" style={{ width: 44, height: 44, borderRadius: 12 }}><Icon name="receipt" size={22} /></span>,
    sub: <VoucherSub id={id} />, body: <VoucherBody id={id} />, foot: <VoucherFoot id={id} />,
  });
}

/* ================= drivers ================= */

export function issueAdvance(pre: { driver?: string } = {}) {
  if (!db().drivers.length) return noData('drivers', newDriver);
  openForm({
    title: 'Issue driver advance', icon: 'dollar', submit: 'Issue advance',
    sub: 'Advances above $500 need Operations head + Accounts approval.',
    fields: [
      { name: 'driver', label: 'Driver', type: 'select', required: true, placeholder: 'Select driver', options: db().drivers.filter((d) => d.status !== 'On leave').slice(0, 300).map((d) => ({ value: d.id, label: d.name + ' · ' + d.id })), value: pre.driver },
      { name: 'trip', label: 'Trip', type: 'select', placeholder: '— optional —', options: db().trips.filter((t) => !['Delivered', 'Invoiced'].includes(t.status)).slice(0, 200).map((t) => t.id) },
      { name: 'amount', label: 'Amount (USD)', type: 'number', required: true, min: 0 },
      { name: 'method', label: 'Pay via', type: 'select', options: ['M-Pesa', 'Airtel Money', 'Cash', 'Bank transfer'] },
      { name: 'purpose', label: 'Purpose', type: 'select', options: ['Trip allowance', 'Border fees', 'Repairs on road', 'Tolls & weighbridge'], full: true },
    ],
    onSubmit: (v) => {
      const dr = db().drivers.find((x) => x.id === v.driver);
      if (!dr) return false;
      const big = v.amount > 500;
      update((d) => {
        const x = d.drivers.find((y) => y.id === v.driver)!;
        x.advance = (x.advance || 0) + v.amount;
        (x.advances = x.advances || []).push({ amount: v.amount, trip: v.trip || null, method: v.method, purpose: v.purpose, at: new Date().toISOString(), status: big ? 'Pending approval' : 'Issued' });
        log(d, (big ? 'Requested' : 'Issued') + ' advance ' + money(v.amount), x.id);
      }, big ? 'Advance sent for approval' : 'Advance issued', big ? 'Operations head and Accounts notified' : money(v.amount) + ' to ' + dr.name + ' via ' + v.method + ' · payment is made outside FCL Fleet');
    },
  });
}

/* ================= compliance ================= */

export function newIncident() {
  openForm({
    title: 'Report incident', icon: 'alert', tone: 'red', submit: 'Report incident',
    fields: [
      { name: 'type', label: 'Type', type: 'select', options: ['Collision', 'Cargo', 'Theft', 'Damage', 'Injury', 'Other'] },
      { name: 'title', label: 'Short title', required: true, placeholder: 'e.g. Minor collision, Iringa' },
      { name: 'plate', label: 'Truck / trip', placeholder: 'T 318 DTW or TT-10482' },
      { name: 'amount', label: 'Estimated loss (USD)', type: 'number' },
      { name: 'detail', label: 'What happened', type: 'textarea', full: true, required: true },
      { name: 'photos', label: 'Photos & police report', type: 'file', full: true },
      { name: 'insurer', label: 'Insurer', type: 'checkbox', text: 'Notify insurer now', value: true, full: true },
    ],
    onSubmit: (v) => {
      const id = 'INC-' + String(nextNo(db().incidents, 'INC-', 418)).padStart(4, '0');
      update((d) => {
        d.incidents.unshift({ id, title: v.title, detail: (v.plate ? v.plate + ' · ' : '') + v.detail, amount: v.amount || 0, status: 'Investigating', type: v.type, date: new Date().toISOString(), plate: v.plate || '', downDays: 0 });
        log(d, 'Reported incident', id);
        notify(d, 'compliance', 'Incident reported', id + ' · ' + v.title, 'compliance');
      }, 'Incident ' + id + ' reported', v.insurer ? 'Insurer notified · claim number to follow' : '');
    },
  });
}

export function renewDoc(x: DocumentRec) {
  openForm({
    title: 'Renew ' + x.name, icon: 'refresh', sub: x.owner, submit: 'Save renewal',
    fields: [
      { name: 'expiry', label: 'New expiry date', type: 'date', value: plus(365), required: true },
      { name: 'cost', label: 'Renewal cost (USD)', type: 'number' },
      { name: 'file', label: 'New certificate', type: 'file', full: true },
    ],
    onSubmit: (v) => {
      const expiry = new Date(v.expiry + 'T23:59:00+03:00').toISOString();
      update((d) => {
        const doc = d.documents.find((y) => y.id === x.id);
        if (doc) { doc.expiry = expiry; doc.renewal = 'Renewed'; if (v.cost !== '') doc.renewCost = v.cost; if (v.file) doc.file = v.file; }
        const veh = d.vehicles.find((y) => y.plate === x.owner);
        if (veh && veh.docs !== 'Valid') { veh.docs = 'Valid'; veh.insuranceExp = expiry; }
        log(d, 'Renewed ' + x.name, x.owner);
      }, x.name + ' renewed', 'Valid until ' + date(expiry));
      closeAll();
    },
  });
}

export function uploadDoc(pre: { owner?: string } = {}) {
  openForm({
    title: 'Upload document', icon: 'upload', submit: 'Upload',
    fields: [
      { name: 'kind', label: 'Belongs to', type: 'select', options: [{ value: 'truck', label: 'Truck / trailer' }, { value: 'driver', label: 'Driver' }, { value: 'permit', label: 'Permit / company' }] },
      { name: 'owner', label: 'Plate, driver ID or company', required: true, value: pre.owner },
      { name: 'name', label: 'Document type', type: 'select', options: ['Road licence', 'Comprehensive insurance', 'Annual inspection', 'COMESA yellow card', 'Driving licence', 'Medical certificate', 'Transit permit', 'Other'] },
      { name: 'expiry', label: 'Expiry date', type: 'date', required: true, value: plus(365) },
      { name: 'resp', label: 'Responsible', type: 'select', options: ['Fleet admin', 'HR', 'Operations', 'Accounts', 'Workshop'] },
      { name: 'file', label: 'File', type: 'file', full: true },
    ],
    onSubmit: (v) => {
      const id = 'DOC-' + Math.random().toString(36).slice(2, 7).toUpperCase();
      update((d) => {
        d.documents.unshift({ id, kind: v.kind, assetType: v.kind, name: v.name, owner: v.owner, expiry: new Date(v.expiry + 'T23:59:00+03:00').toISOString(), resp: v.resp, renewal: 'Not due', file: v.file || null, checked: new Date().toISOString() });
        log(d, 'Uploaded ' + v.name, v.owner);
      }, 'Document recorded', v.name + (v.file ? ' · file name kept, the file itself is not stored yet' : '') + ' · expiry reminders show in Compliance');
    },
  });
}

/** Opens the PDF kept with a document (one picked up from a WhatsApp group) in a new tab. */
export function openDocFile(x: DocumentRec) {
  const f = x.file as { key?: string; name?: string } | null | undefined;
  if (!f?.key) { toast('No file kept with this document', 'Download it from the WhatsApp group' + (x.note ? ': ' + x.note : ''), 'info'); return; }
  const w = window.open('', '_blank'); // opened now and filled when the file arrives: a later open is blocked as a popup
  void getFile(f.key).then((b) => {
    if (!b) { w?.close(); toast('The file could not be opened', f.name || '', 'error'); return; }
    const url = URL.createObjectURL(b.type === 'application/pdf' ? b : new Blob([b], { type: 'application/pdf' }));
    if (w) w.location.href = url; else window.open(url, '_blank');
  });
}

export const DOC_TYPES = ['Vehicle registration card', 'Road licence', 'Comprehensive insurance', 'Transit goods licence', 'Annual inspection', 'COMESA yellow card', 'Driving licence', 'Passport', 'Medical certificate', 'Transit permit', 'Truck papers (several)', 'Driver papers (several)', 'Truck and driver papers', 'Other'];

/** A document picked up from WhatsApp, checked by a person: what it is and when it runs out (if it does). */
export function checkWaDoc(x: DocumentRec) {
  const others = (x.also as string[] | undefined) || [];
  const known = DOC_TYPES.includes(x.name);
  openForm({
    title: 'Check document', icon: 'file', sub: x.owner + (x.note ? ' · ' + x.note : ''), submit: 'Save',
    fields: [
      { name: 'name', label: 'What it is', type: 'select', options: DOC_TYPES, value: known ? x.name : x.name === 'Document from WhatsApp' ? '' : 'Other' },
      { name: 'other', label: 'If other, its name', value: known || x.name === 'Document from WhatsApp' ? '' : x.name },
      { name: 'expiry', label: 'Expiry date (empty if it does not expire)', type: 'date', value: x.expiry ? String(x.expiry).slice(0, 10) : '' },
      ...(others.length ? [{ name: 'all', label: 'Also for ' + others.join(', ') + ' (same PDF)', type: 'select' as const, options: [{ value: 'yes', label: 'Yes, the same for all' }, { value: 'no', label: 'No, only ' + x.owner }] }] : []),
    ],
    onSubmit: (v) => {
      const name = v.name === 'Other' && String(v.other || '').trim() ? String(v.other).trim() : v.name;
      const expiry = v.expiry ? new Date(v.expiry + 'T23:59:00+03:00').toISOString() : '';
      const wa = (x.wa as { id?: string } | undefined)?.id;
      update((d) => {
        d.documents.filter((y) => y.id === x.id || (v.all === 'yes' && !!wa && (y.wa as { id?: string } | undefined)?.id === wa)).forEach((y) => {
          y.name = name; y.expiry = expiry; y.renewal = expiry ? 'Not due' : 'No expiry'; y.checked = new Date().toISOString();
        });
        log(d, 'Checked ' + name, x.owner);
      }, 'Document checked', name + ' · ' + x.owner + (expiry ? ' · expires ' + date(expiry) : ''));
    },
  });
}
