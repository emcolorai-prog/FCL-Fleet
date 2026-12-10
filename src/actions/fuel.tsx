/* Fuel request → LPO → invoice check (see src/lib/fuel.ts). Forms and the fuel record's drawer. */
import type { ReactNode } from 'react';
import { Badge, Icon } from '../components/ui';
import { closeAll, openDrawer } from '../components/overlays/overlayStore';
import { openForm } from '../components/overlays/Overlays';
import { toast } from '../components/overlays/toast';
import type { Tone } from '../lib/tone';
import { amt, blankFuel, compare, downloadLpo, FUEL_CURRENCIES, latestFirst, lineAmount, nextFuelId, type Currency, fuelRecs, isFuel, nextLpoNo, normPlate, parseFuelMessage, STATUS_TONE, type FuelInvoice, type FuelRec } from '../lib/fuel';
import { receiptsNow } from '../lib/receipts';
import { log, update, useStore } from '../store/store';
import { FormWatch, fieldVal, setField } from './ops';

const db = () => useStore.getState().db;
const me = () => db().me.name || 'FCL staff';
const nowIso = () => new Date().toISOString();
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Dar_es_Salaam' });
const when = (iso: string) => (iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Dar_es_Salaam' }) : '—');
const all = () => fuelRecs(db().lpos);
const find = (id: string) => all().find((r) => r.id === id);
function patch(id: string, p: Partial<FuelRec>, msg: string, sub?: string, audit?: string, tone: 'success' | 'warn' | 'info' = 'success') {
  update((d) => { const l = d.lpos.find((x) => x.id === id); if (l) Object.assign(l, p); log(d, audit || msg, 'Fuel ' + id); }, msg, sub, tone);
}
const openTrips = (plate?: string) => db().trips.filter((t) => !['Delivered', 'Invoiced', 'Cancelled'].includes(t.status) && (!plate || t.plate === plate));

/* ---------------- 1. fuel request ---------------- */

export interface FuelPre { plate?: string; trip?: string; litres?: number; rate?: number; currency?: Currency; text?: string; source?: FuelRec['source'] }

export function newFuelRequest(pre: FuelPre = {}) {
  const d = db();
  const plates = d.vehicles.map((v) => v.plate).sort();
  const lastRate = all().sort((a, b) => (b.requested > a.requested ? 1 : -1)).find((r) => r.rate)?.rate;
  openForm({
    title: 'New fuel request', icon: 'fuel', size: 'lg',
    sub: 'A truck needs fuel. Save the request, then issue the LPO to the supplier.',
    fields: [
      { name: 'text', label: 'Fuel-group message (optional)', type: 'textarea', full: true, value: pre.text || '', placeholder: 'Paste the message, e.g. "T702EPB , 50litres , rate 3950", to fill in the truck, litres and rate' },
      { name: 'plate', label: 'Truck', type: 'select', required: true, placeholder: 'Select truck', options: plates, value: pre.plate },
      { name: 'trip', label: 'Trip (optional)', type: 'select', placeholder: '— none —', options: openTrips().slice(0, 400).map((t) => ({ value: t.id, label: t.id + ' · ' + t.plate + (t.route ? ' · ' + t.route : '') })), value: pre.trip },
      { name: 'litres', label: 'Litres', type: 'number', required: true, min: 1, value: pre.litres || '' },
      { name: 'currency', label: 'Currency', type: 'select', options: [...FUEL_CURRENCIES], value: pre.currency || 'TZS' },
      { name: 'rate', label: 'Rate (per litre)', type: 'number', min: 0, step: 'any', value: pre.rate || lastRate || '', hint: 'Can be set or corrected when the LPO is issued' },
      { name: 'supplier', label: 'Supplier / station', placeholder: 'e.g. the station name on its invoices' },
      { name: 'note', label: 'Note', placeholder: 'Where, why, who asked…' },
    ],
    intro: (
      <FormWatch icon="fuel"
        onField={(name, f) => {
          if (name !== 'text' && name !== '') return;
          const p = parseFuelMessage(fieldVal(f, 'text'));
          const plate = p.plates.map(normPlate).find((x) => plates.some((y) => normPlate(y) === x));
          if (plate) setField(f, 'plate', plates.find((y) => normPlate(y) === plate)!);
          if (p.litres) setField(f, 'litres', String(p.litres));
          if (p.rate) setField(f, 'rate', String(p.rate));
          if (p.currency) setField(f, 'currency', p.currency);
        }}
        render={(g) => {
          const l = +g('litres') || 0, r = +g('rate') || 0, c = g('currency') || 'TZS', p = parseFuelMessage(g('text'));
          const other = p.plates.length > 1 ? <> · <span className="tx-amber strong">message names {p.plates.length} trucks: one request per truck</span></> : null;
          return <><b>Amount:</b> {l ? l.toLocaleString('en-US') + ' L' : '— L'} × {r ? amt(r, c) : c + ' —'} = <b>{l && r ? amt(lineAmount(l, r, c), c) : c + ' —'}</b>{other}</>;
        }} />
    ),
    submit: 'Save request', secondary: 'Save and issue LPO',
    onSubmit: (x, andIssue) => {
      const v = db().vehicles.find((y) => y.plate === x.plate);
      const t = x.trip ? db().trips.find((y) => y.id === x.trip) : undefined;
      if (t && t.plate !== x.plate && !window.confirm('Trip ' + t.id + ' is for ' + t.plate + ', not ' + x.plate + '. Save anyway?')) return false;
      const id = nextFuelId(db().lpos);
      const litres = +x.litres || 0, rate = +x.rate || 0;
      const rec = blankFuel({
        id, plate: x.plate, trip: x.trip || '', driver: t?.driver || (v?.driverId ? db().drivers.find((z) => z.id === v.driverId)?.name || '' : ''),
        litres, rate, currency: x.currency === 'USD' ? 'USD' : 'TZS', supplier: String(x.supplier || '').trim(), note: String(x.note || '').trim(),
        source: pre.source || (String(x.text || '').trim() ? 'whatsapp' : 'app'), waText: String(x.text || '').trim(), requestedBy: me(),
      });
      update((dd) => { dd.lpos.unshift(rec as never); log(dd, 'Fuel request ' + id + ' · ' + x.plate + ' · ' + litres + ' L', 'Fuel ' + id); }, 'Fuel request ' + id + ' saved', x.plate + ' · ' + litres.toLocaleString('en-US') + ' L' + (rate ? ' · ' + amt(rec.amount, rec.currency) : ''));
      setTimeout(() => (andIssue ? issueFuelLpo(id) : openFuel(id)), 200);
    },
  });
}

/* ---------------- 2. LPO ---------------- */

export function issueFuelLpo(id: string) {
  const r = find(id);
  if (!r) return;
  const recs = all();
  const suggested = nextLpoNo(recs);
  const suppliers = [...new Set(recs.map((x) => x.supplier).filter(Boolean))];
  const tinOf = (s: string) => recs.find((x) => x.supplier === s && x.supplierTin)?.supplierTin || '';
  openForm({
    title: 'Issue LPO · ' + r.plate, icon: 'file', size: 'lg',
    sub: "FCL's Local Purchase Order to the supplier for this fuel. It downloads as FCL's LPO form (Excel) to print, sign and send.",
    fields: [
      { name: 'lpoNo', label: 'LPO number', required: true, value: suggested, hint: 'Numbered by the app' },
      { name: 'lpoDate', label: 'LPO date', type: 'date', required: true, value: today() },
      { name: 'supplier', label: 'Supplier / station (Dr/Cr To)', required: true, value: r.supplier, placeholder: suppliers.length ? 'e.g. ' + suppliers.slice(0, 3).join(', ') : 'Supplier name' },
      { name: 'supplierTin', label: 'Supplier TIN', value: r.supplierTin || tinOf(r.supplier) },
      { name: 'litres', label: 'Litres', type: 'number', required: true, min: 1, value: r.litres },
      { name: 'currency', label: 'Currency', type: 'select', options: [...FUEL_CURRENCIES], value: r.currency || 'TZS' },
      { name: 'rate', label: 'Rate (per litre)', type: 'number', required: true, min: 0, step: 'any', value: r.rate || '' },
      { name: 'vat', label: 'VAT', type: 'number', min: 0, value: r.vat || 0, hint: 'As on your form: 0 unless the supplier charges VAT' },
      { name: 'description', label: 'Description', value: r.description || 'Diesel' },
    ],
    intro: (
      <FormWatch icon="file"
        onField={(name, f) => { if (name === 'supplier' && !fieldVal(f, 'supplierTin')) { const t = tinOf(fieldVal(f, 'supplier')); if (t) setField(f, 'supplierTin', t); } }}
        render={(g) => { const l = +g('litres') || 0, rt = +g('rate') || 0, vat = +g('vat') || 0, c = g('currency') || 'TZS'; return <><b>LPO total:</b> {l.toLocaleString('en-US')} L × {amt(rt, c)} {vat ? '+ VAT ' + amt(vat, c) + ' ' : ''}= <b>{amt(lineAmount(l, rt, c) + vat, c)}</b></>; }} />
    ),
    submit: 'Issue LPO and download',
    onSubmit: (x) => {
      const no = String(x.lpoNo).trim();
      const dup = all().find((y) => y.id !== id && y.lpoNo && y.lpoNo.toLowerCase() === no.toLowerCase() && y.status !== 'Cancelled');
      if (dup) { toast('LPO number already used', 'LPO ' + no + ' is ' + dup.id + ' (' + dup.plate + '). Use the next number.', 'error'); return false; }
      const litres = +x.litres, rate = +x.rate, currency: Currency = x.currency === 'USD' ? 'USD' : 'TZS';
      const p: Partial<FuelRec> = {
        lpoNo: no, lpoDate: x.lpoDate, supplier: String(x.supplier).trim(), supplierTin: String(x.supplierTin || '').trim(), litres, rate, currency, amount: lineAmount(litres, rate, currency),
        vat: +x.vat || 0, description: String(x.description || 'Diesel').trim(), status: 'LPO issued', issued: nowIso(), issuedBy: me(),
      };
      patch(id, p, 'LPO ' + no + ' issued', r.plate + ' · ' + litres.toLocaleString('en-US') + ' L · ' + amt(p.amount! + p.vat!, currency), 'Issued LPO ' + no + ' · ' + r.plate + ' · ' + litres + ' L');
      const done = find(id);
      if (done) void downloadLpo(done).catch((e) => toast('LPO not downloaded', (e as Error).message, 'error'));
    },
  });
}

/* ---------------- 3. invoice check ---------------- */

export function recordFuelInvoice(id: string) {
  const r = find(id);
  if (!r) return;
  /* fuel lines already in Receipts & expenses for this truck: pick one to fill the form */
  const lines = receiptsNow().flatMap((rc) => rc.lines.filter((ln) => ln.type === 'Fuel' && normPlate(ln.plate) === normPlate(r.plate)).map((ln) => ({ rc, ln }))).slice(0, 30);
  const opts = lines.map(({ rc, ln }) => ({ value: rc.id + '|' + ln.id, label: (rc.date || '—') + ' · ' + (rc.vendor || 'no supplier') + (rc.docNo ? ' #' + rc.docNo : '') + ' · ' + (ln.litres ? ln.litres + ' L · ' : '') + (ln.currency || '') + ' ' + Math.round(ln.amount).toLocaleString('en-US') }));
  openForm({
    title: 'Supplier invoice · LPO ' + r.lpoNo, icon: 'receipt', size: 'lg',
    sub: 'Enter what the supplier invoiced. It is checked against the LPO: truck, litres, rate and amount.',
    fields: [
      ...(opts.length ? [{ name: 'from', label: 'Take from a receipt (optional)', type: 'select' as const, placeholder: '— type it in —', options: opts, full: true }] : []),
      { name: 'no', label: 'Invoice number', required: true },
      { name: 'date', label: 'Invoice date', type: 'date', required: true, value: today() },
      { name: 'plate', label: 'Truck on the invoice', value: r.plate },
      { name: 'litres', label: 'Litres invoiced', type: 'number', required: true, min: 0, step: 'any' },
      { name: 'rate', label: 'Rate invoiced (' + r.currency + ' per litre)', type: 'number', min: 0, step: 'any' },
      { name: 'amount', label: 'Invoice total (' + r.currency + ')', type: 'number', required: true, min: 0, step: 'any' },
    ],
    intro: (
      <FormWatch icon="checkCircle"
        onField={(name, f) => {
          if (name === 'from') {
            const hit = lines.find(({ rc, ln }) => rc.id + '|' + ln.id === fieldVal(f, 'from'));
            if (hit) {
              if (hit.rc.docNo) setField(f, 'no', hit.rc.docNo);
              if (/^\d{4}-\d{2}-\d{2}$/.test(hit.rc.date)) setField(f, 'date', hit.rc.date);
              if (hit.ln.plate) setField(f, 'plate', hit.ln.plate);
              if (hit.ln.litres) setField(f, 'litres', String(hit.ln.litres));
              setField(f, 'amount', String(hit.ln.amount));
              if (hit.ln.litres && hit.ln.amount) setField(f, 'rate', String(Math.round((hit.ln.amount / hit.ln.litres) * 100) / 100));
            }
          }
          if ((name === 'litres' || name === 'rate') && +fieldVal(f, 'litres') && +fieldVal(f, 'rate') && !fieldVal(f, 'amount')) setField(f, 'amount', String(lineAmount(+fieldVal(f, 'litres'), +fieldVal(f, 'rate'), r.currency)));
        }}
        render={(g) => {
          const inv = { plate: g('plate'), litres: +g('litres') || 0, rate: +g('rate') || 0, amount: +g('amount') || 0 };
          if (!inv.litres && !inv.amount) return <>LPO {r.lpoNo}: <b>{r.plate}</b> · <b>{r.litres.toLocaleString('en-US')} L</b> × {amt(r.rate, r.currency)} = <b>{amt(r.amount + (r.vat || 0), r.currency)}</b></>;
          const diffs = compare(r, inv);
          return diffs.length ? <span className="tx-red"><b>Does not match the LPO:</b> {diffs.join(' · ')}</span> : <span className="tx-green"><b>Matches LPO {r.lpoNo}</b>: same truck, litres, rate and amount.</span>;
        }} />
    ),
    submit: 'Save and check',
    onSubmit: (x) => {
      const [rcId] = String(x.from || '').split('|');
      const inv: FuelInvoice = { no: String(x.no).trim(), date: x.date, plate: String(x.plate || '').trim(), litres: +x.litres || 0, rate: +x.rate || (x.litres ? Math.round((+x.amount / +x.litres) * 100) / 100 : 0), amount: +x.amount || 0, receiptId: rcId || '', recorded: nowIso(), by: me() };
      const diffs = compare(r, inv);
      patch(id, { invoice: inv, diffs, status: diffs.length ? 'Invoice differs' : 'Invoice matched' },
        diffs.length ? 'Invoice does not match LPO ' + r.lpoNo : 'Invoice matches LPO ' + r.lpoNo,
        diffs.length ? diffs.join(' · ') : r.plate + ' · ' + inv.litres.toLocaleString('en-US') + ' L · ' + amt(inv.amount, r.currency),
        'Invoice ' + inv.no + ' for LPO ' + r.lpoNo + (diffs.length ? ': ' + diffs.join('; ') : ': matched'), diffs.length ? 'warn' : 'success');
    },
  });
}

function cancelFuel(id: string) {
  const r = find(id);
  if (!r) return;
  openForm({
    title: 'Cancel ' + (r.lpoNo ? 'LPO ' + r.lpoNo : 'request ' + r.id), icon: 'xCircle', size: 'sm',
    fields: [{ name: 'why', label: 'Reason', required: true, full: true, placeholder: 'e.g. truck fuelled elsewhere, wrong litres' }],
    submit: 'Cancel it',
    onSubmit: (x) => { patch(id, { status: 'Cancelled', cancelled: nowIso(), cancelReason: String(x.why).trim() }, (r.lpoNo ? 'LPO ' + r.lpoNo : 'Request ' + r.id) + ' cancelled', String(x.why), undefined, 'info'); closeAll(); },
  });
}

/* ---------------- the record ---------------- */

const KV = ({ items }: { items: [string, ReactNode, string?][] }) => (
  <div className="kv" style={{ marginBottom: 18 }}>
    {items.map(([k, v, cls]) => <div key={k}><div className="k">{k}</div><div className={'v ' + (cls || '')}>{v}</div></div>)}
  </div>
);

function FuelBody({ id }: { id: string }) {
  const l = useStore((s) => s.db.lpos.find((x) => x.id === id));
  if (!isFuel(l)) return null;
  const r = l as unknown as FuelRec;
  const steps: [string, string, boolean][] = [
    ['Requested', r.requestedBy + ' · ' + when(r.requested), true],
    ['LPO issued', r.issued ? 'LPO ' + r.lpoNo + ' · ' + r.issuedBy + ' · ' + when(r.issued) : 'Not yet', !!r.issued],
    ['Invoice checked', r.invoice ? 'Invoice ' + r.invoice.no + ' · ' + (r.diffs.length ? 'differs' : 'matches') + ' · ' + when(r.invoice.recorded) : 'Waiting for the supplier invoice', !!r.invoice],
  ];
  return (
    <>
      <KV items={[
        ['Truck', <span className="mono">{r.plate}</span>],
        ['Trip', r.trip || '—'],
        ['Litres', r.litres.toLocaleString('en-US') + ' L'],
        ['Rate', r.rate ? amt(r.rate, r.currency) + ' / L' : '—'],
        ['Amount', amt(r.amount, r.currency) + (r.vat ? ' + VAT ' + amt(r.vat, r.currency) : '')],
        ['Supplier', r.supplier ? r.supplier + (r.supplierTin ? ' · TIN ' + r.supplierTin : '') : '—'],
        ['Driver', r.driver || '—'],
        ['LPO', r.lpoNo ? r.lpoNo + ' · ' + r.lpoDate : '—', 'mono'],
      ]} />
      <div className="drawer-section">
        <h4>Progress</h4>
        <div className="steps">
          {steps.map(([t, s, ok], i) => (
            <div key={t} className="step"><span className="step-n" style={ok ? { background: 'var(--green-600, #12B76A)', color: '#fff' } : undefined}>{ok ? <Icon name="check" size={13} /> : i + 1}</span><div className="grow"><div className="strong">{t}</div><div className="small muted">{s}</div></div></div>
          ))}
        </div>
      </div>
      {r.invoice ? (
        <div className="drawer-section">
          <h4>Supplier invoice {r.invoice.no}</h4>
          <KV items={[['Date', r.invoice.date], ['Truck', r.invoice.plate || '—', 'mono'], ['Litres', r.invoice.litres.toLocaleString('en-US') + ' L'], ['Rate', r.invoice.rate ? amt(r.invoice.rate, r.currency) + ' / L' : '—'], ['Total', amt(r.invoice.amount, r.currency)], ['Entered by', r.invoice.by]]} />
          {r.diffs.length ? <div className="tx-red small">{r.diffs.map((x) => <div key={x}>• {x}</div>)}</div> : <div className="tx-green small strong">Matches the LPO.</div>}
        </div>
      ) : null}
      {r.status === 'Cancelled' ? <div className="small tx-red">Cancelled {when(r.cancelled)}: {r.cancelReason}</div> : null}
      {r.note || r.waText ? (
        <div className="drawer-section">
          <h4>Notes</h4>
          {r.note ? <div className="small">{r.note}</div> : null}
          {r.waText ? <div className="small muted" style={{ whiteSpace: 'pre-wrap', marginTop: 6 }}>WhatsApp: {r.waText}</div> : null}
        </div>
      ) : null}
    </>
  );
}

function FuelFoot({ id }: { id: string }) {
  const l = useStore((s) => s.db.lpos.find((x) => x.id === id));
  if (!isFuel(l)) return null;
  const r = l as unknown as FuelRec;
  const done = r.status === 'Cancelled';
  return (
    <>
      {!done && r.status !== 'Invoice matched' ? <button className="btn" onClick={() => cancelFuel(id)}><Icon name="xCircle" size={15} />Cancel</button> : null}
      <span className="grow" />
      {r.lpoNo ? <button className="btn" onClick={() => void downloadLpo(r).catch((e) => toast('LPO not downloaded', (e as Error).message, 'error'))}><Icon name="download" size={15} />Download LPO</button> : null}
      {!done && r.status === 'Requested' ? <button className="btn primary" onClick={() => issueFuelLpo(id)}><Icon name="file" size={15} />Issue LPO</button> : null}
      {!done && r.lpoNo ? <button className={'btn' + (r.invoice ? '' : ' primary')} onClick={() => recordFuelInvoice(id)}><Icon name="receipt" size={15} />{r.invoice ? 'Change invoice' : 'Enter supplier invoice'}</button> : null}
    </>
  );
}

const FuelSub = ({ id }: { id: string }) => {
  const st = useStore((s) => (s.db.lpos.find((x) => x.id === id) as unknown as FuelRec | undefined)?.status);
  return st ? <Badge tone={STATUS_TONE[st] as Tone}>{st}</Badge> : null;
};

export function openFuel(id: string) {
  const r = find(id);
  if (!r) return;
  openDrawer({ kicker: 'Fuel · ' + r.id, title: r.lpoNo ? 'LPO ' + r.lpoNo + ' · ' + r.plate : 'Fuel request · ' + r.plate, sub: <FuelSub id={id} />, body: <FuelBody id={id} />, foot: <FuelFoot id={id} /> });
}


/* ---------------- truck file: Fuel tab ---------------- */

export function TruckFuel({ plate }: { plate: string }) {
  const lpos = useStore((s) => s.db.lpos);
  const rs = fuelRecs(lpos).filter((r) => normPlate(r.plate) === normPlate(plate)).sort(latestFirst);
  const live = rs.filter((r) => r.status !== 'Cancelled');
  const litres = live.filter((r) => r.lpoNo).reduce((a, r) => a + r.litres, 0);
  return (
    <>
      <div className="row" style={{ gap: 8, marginBottom: 12, alignItems: 'center' }}>
        <span className="small muted grow">{live.length ? live.filter((r) => r.lpoNo).length + ' LPOs · ' + litres.toLocaleString('en-US') + ' L ordered' : 'No fuel issued for this truck in the app yet.'}</span>
        <button className="btn sm primary" onClick={() => newFuelRequest({ plate })}><Icon name="plus" size={14} />New fuel request</button>
      </div>
      {rs.map((r) => (
        <div key={r.id} className="list-row" style={{ cursor: 'pointer' }} onClick={() => openFuel(r.id)}>
          <Icon name="fuel" size={16} />
          <div className="grow">
            <div className="strong">{r.lpoNo ? 'LPO ' + r.lpoNo : 'Request ' + r.id} · {r.litres.toLocaleString('en-US')} L{r.rate ? ' × ' + amt(r.rate, r.currency) : ''}</div>
            <div className="small muted">{when(r.issued || r.requested)}{r.supplier ? ' · ' + r.supplier : ''}{r.trip ? ' · trip ' + r.trip : ''}{r.diffs.length ? ' · ' + r.diffs[0] : ''}</div>
          </div>
          <span className="strong num">{r.amount ? amt(r.amount + (r.vat || 0), r.currency) : '—'}</span>
          <Badge tone={STATUS_TONE[r.status] as Tone}>{r.status}</Badge>
        </div>
      ))}
    </>
  );
}
