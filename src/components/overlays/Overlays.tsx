/* Renders the overlay stack (modals, drawers), the floating menu / popover, toasts and tooltips.
   Mounted once in the app shell. Also provides confirm() and openForm(). */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../ui/Icon';
import { closeFloating, closeOverlay, closeTop, nextOverlayId, openModal, useOverlays, type ConfirmOpts, type DrawerOpts, type Field, type FormOpts, type FormValues, type MenuItem, type ModalOpts } from './overlayStore';
import { dismissToast, useToasts } from './toast';

/* ---------------- modal & drawer ---------------- */

/** Closes the overlay this element sits in. Use as a "Cancel" / "Close" button. */
export function CloseButton({ children = 'Close', className = 'btn' }: { children?: ReactNode; className?: string }) {
  return <button className={className} onClick={closeTop}>{children}</button>;
}

function Modal({ id, o }: { id: number; o: ModalOpts }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const f = ref.current?.querySelector<HTMLElement>('input:not([type=checkbox]):not([type=hidden]),select,textarea');
    if (f) setTimeout(() => f.focus(), 30);
  }, []);
  const close = () => closeOverlay(id);
  return (
    <div className="ov">
      <div className="backdrop" onClick={close} />
      <div ref={ref} className={'modal ' + (o.size || '')} role="dialog" aria-modal="true" aria-label={o.title}>
        <div className="modal-head">
          <div>
            {o.iconNode ?? (o.icon ? <div className={'modal-ic tone-' + (o.tone || 'brand')}><Icon name={o.icon} size={22} /></div> : null)}
            <h3>{o.title}</h3>
            {o.sub ? <div className="muted" style={{ marginTop: 4, fontSize: 13.5 }}>{o.sub}</div> : null}
          </div>
          <button className="icon-btn" onClick={close} aria-label="Close"><Icon name="x" size={18} /></button>
        </div>
        <div className="modal-body">{o.body}</div>
        {o.foot !== false && <div className="modal-foot">{o.foot ?? <button className="btn" onClick={close}>Close</button>}</div>}
      </div>
    </div>
  );
}

function Drawer({ id, o }: { id: number; o: DrawerOpts }) {
  const close = () => closeOverlay(id);
  return (
    <div className="ov">
      <div className="backdrop" onClick={close} />
      <aside className={'drawer ' + (o.wide ? 'wide' : '')} role="dialog" aria-modal="true" aria-label={o.title}>
        <div className="drawer-head">
          <div className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
            {o.lead}
            <div>
              <div className="small muted strong" style={{ letterSpacing: '.05em', textTransform: 'uppercase' }}>{o.kicker || ''}</div>
              <h3 style={{ fontSize: 20, marginTop: 2 }}>{o.title}</h3>
              {o.sub ? <div className="row wrap" style={{ marginTop: 6 }}>{o.sub}</div> : null}
            </div>
          </div>
          <div className="row">
            {o.headActions}
            <button className="icon-btn" onClick={close} aria-label="Close"><Icon name="x" size={18} /></button>
          </div>
        </div>
        {o.tabs ? <div style={{ padding: '0 22px' }}>{o.tabs}</div> : null}
        <div className="drawer-body">{o.body}</div>
        {o.foot ? <div className="drawer-foot">{o.foot}</div> : null}
      </aside>
    </div>
  );
}

/* ---------------- confirm & form ---------------- */

export function confirm(o: ConfirmOpts) {
  const id = openModal({
    title: o.title, size: 'sm', sub: o.text, icon: o.icon || (o.danger ? 'alert' : 'info'), tone: o.danger ? 'red' : 'brand', body: o.body,
    foot: (
      <>
        <button className="btn" onClick={() => closeOverlay(id)}>Cancel</button>
        <button className={'btn ' + (o.danger ? 'danger solid' : 'primary')} onClick={() => { closeOverlay(id); o.onYes?.(); }}>{o.yes || 'Confirm'}</button>
      </>
    ),
  });
}

/** Starting value of a field. A select with no value and no placeholder shows its first option, so it starts on that option's value. */
const initial = (f: Field) => {
  if (f.type === 'checkbox') return !!f.value;
  if (f.value != null && f.value !== '') return String(f.value);
  if (f.type === 'select' && !f.placeholder && f.options?.length) { const o = f.options[0]; return String(typeof o === 'object' ? o.value : o); }
  return f.value == null ? '' : String(f.value);
};

function FormBody({ o, id }: { o: FormOpts; id: number }) {
  const [vals, setVals] = useState<Record<string, string | boolean>>(() => Object.fromEntries(o.fields.map((f) => [f.name, initial(f)])));
  const [files, setFiles] = useState<Record<string, string>>({});
  const [bad, setBad] = useState<Set<string>>(new Set());
  const formRef = useRef<HTMLFormElement>(null);

  const collect = (): FormValues => {
    const d: FormValues = {};
    o.fields.forEach((f) => {
      const v = vals[f.name];
      d[f.name] = f.type === 'checkbox' ? !!v : f.type === 'number' ? (v === '' ? '' : Number(v)) : f.type === 'file' ? files[f.name] || '' : String(v ?? '').trim();
    });
    return d;
  };
  const submit = (secondary: boolean) => {
    const d = collect();
    const missing = new Set(o.fields.filter((f) => f.required && (d[f.name] === '' || d[f.name] == null)).map((f) => f.name));
    setBad(missing);
    if (missing.size) {
      setTimeout(() => formRef.current?.querySelector<HTMLElement>('.invalid input,.invalid select,.invalid textarea')?.focus(), 0);
      return;
    }
    if (o.onSubmit(d, secondary) !== false) closeOverlay(id);
  };
  // Footer buttons live outside the <form>; expose submit to them.
  submitters.set(id, submit);
  useEffect(() => () => { submitters.delete(id); }, [id]);

  const set = (name: string, v: string | boolean) => setVals((s) => ({ ...s, [name]: v }));
  return (
    <form ref={formRef} className="form-grid" noValidate onSubmit={(e) => { e.preventDefault(); submit(false); }}>
      {o.intro ? <div className="full">{o.intro}</div> : null}
      {o.fields.map((f) => {
        const fid = 'f-' + f.name;
        const v = vals[f.name];
        let ctl: ReactNode;
        if (f.type === 'select')
          ctl = (
            <select id={fid} name={f.name} className="select" value={String(v)} onChange={(e) => set(f.name, e.target.value)}>
              {f.placeholder ? <option value="">{f.placeholder}</option> : null}
              {(f.options || []).map((op) => {
                const val = typeof op === 'object' ? op.value : op;
                const lab = typeof op === 'object' ? op.label : op;
                return <option key={String(val)} value={String(val)}>{lab}</option>;
              })}
            </select>
          );
        else if (f.type === 'textarea') ctl = <textarea id={fid} name={f.name} className="textarea" placeholder={f.placeholder || ''} value={String(v)} onChange={(e) => set(f.name, e.target.value)} />;
        else if (f.type === 'file')
          ctl = (
            <label className="dropzone" htmlFor={fid}>
              <Icon name="upload" size={22} />
              <div className="strong" style={{ marginTop: 6, color: 'var(--text)' }}>Click to upload or drag and drop</div>
              <div className="small">{f.hint || 'PDF, JPG, PNG or XLSX up to 20 MB'}</div>
              <div className="small tx-brand strong">{files[f.name] || ''}</div>
              <input id={fid} name={f.name} type="file" className="sr-only" accept={f.accept} onChange={(e) => setFiles((s) => ({ ...s, [f.name]: e.target.files?.[0]?.name || '' }))} />
            </label>
          );
        else if (f.type === 'checkbox')
          ctl = <label className="check"><input type="checkbox" id={fid} name={f.name} checked={!!v} onChange={(e) => set(f.name, e.target.checked)} /> {f.text || ''}</label>;
        else ctl = <input id={fid} name={f.name} className="input" type={f.type || 'text'} value={String(v)} placeholder={f.placeholder || ''} min={f.min} step={f.step} onChange={(e) => set(f.name, e.target.value)} />;
        return (
          <div key={f.name} className={'field ' + (f.full ? 'full ' : '') + (bad.has(f.name) ? 'invalid' : '')}>
            {f.type !== 'checkbox' && <label htmlFor={fid}>{f.label}{f.required ? <> <span className="tx-red">*</span></> : null}</label>}
            {ctl}
            {f.hint && f.type !== 'file' ? <span className="hint">{f.hint}</span> : null}
            <span className="err">{f.label} is required</span>
          </div>
        );
      })}
    </form>
  );
}
const submitters = new Map<number, (secondary: boolean) => void>();

export function openForm(o: FormOpts) {
  const id = nextOverlayId();
  return openModal(
    {
      title: o.title, sub: o.sub, size: o.size, icon: o.icon, tone: o.tone,
      body: <FormBody o={o} id={id} />,
      foot: (
        <>
          <button className="btn" onClick={() => closeOverlay(id)}>Cancel</button>
          {o.secondary ? <button className="btn" onClick={() => submitters.get(id)?.(true)}>{o.secondary}</button> : null}
          <button className="btn primary" onClick={() => submitters.get(id)?.(false)}><Icon name="check" size={16} /><span>{o.submit || 'Save'}</span></button>
        </>
      ),
    },
    id,
  );
}

/* ---------------- menu & popover ---------------- */

function Menu({ rect, items }: { rect: DOMRect; items: MenuItem[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: -9999, top: -9999 });
  useLayoutEffect(() => {
    const m = ref.current!;
    const mw = m.offsetWidth, mh = m.offsetHeight;
    let left = rect.right - mw; if (left < 8) left = rect.left;
    let top = rect.bottom + 6; if (top + mh > innerHeight - 8) top = rect.top - mh - 6;
    setPos({ left: Math.max(8, left), top: Math.max(8, top) });
  }, [rect]);
  useOutside(ref, closeFloating);
  return (
    <div className="menu-ov">
      <div ref={ref} className="menu" role="menu" style={pos}>
        {items.map((it, i) =>
          it === '-' ? <hr key={i} /> : 'head' in it ? <div key={i} className="menu-head">{it.head}</div> : (
            <button key={i} role="menuitem" className={it.danger ? 'danger' : ''} onClick={() => { closeFloating(); it.on?.(); }}>
              {it.icon ? <Icon name={it.icon} size={16} /> : null}
              <span className="grow">{it.label}</span>
              {it.kbd ? <kbd>{it.kbd}</kbd> : null}
              {it.check ? <Icon name="check" size={15} /> : null}
            </button>
          ),
        )}
      </div>
    </div>
  );
}

function Popover({ rect, anchor, body, width }: { rect: DOMRect; anchor: HTMLElement; body: ReactNode; width?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(-9999);
  useLayoutEffect(() => {
    const w = ref.current!.offsetWidth;
    setLeft(Math.max(8, Math.min(innerWidth - w - 8, rect.right - w)));
  }, [rect]);
  useOutside(ref, closeFloating, anchor);
  return (
    <div className="pop-ov">
      <div ref={ref} className="popover" style={{ width, top: rect.bottom + 8, left }}>{body}</div>
    </div>
  );
}

function useOutside(ref: React.RefObject<HTMLElement | null>, fn: () => void, also?: HTMLElement) {
  useEffect(() => {
    const h = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current && !ref.current.contains(t) && !(also && also.contains(t))) fn();
    };
    const timer = setTimeout(() => document.addEventListener('mousedown', h), 0);
    return () => { clearTimeout(timer); document.removeEventListener('mousedown', h); };
  }, [ref, fn, also]);
}

/* ---------------- toasts & tooltip ---------------- */

const TOAST_IC = { success: ['checkCircle', '#12B76A'], info: ['info', '#2E90FA'], warn: ['alert', '#F79009'], error: ['xCircle', '#F04438'], ai: ['sparkles', '#F76707'] } as const;

function Toasts() {
  const items = useToasts((s) => s.items);
  return (
    <div className="toasts" aria-live="polite">
      {items.map((t) => {
        const [ic, c] = TOAST_IC[t.tone] || TOAST_IC.info;
        return (
          <div key={t.id} className={'toast' + (t.out ? ' out' : '')} role="status">
            <span className="t-ic" style={{ color: c }}><Icon name={ic} size={20} /></span>
            <div className="grow">
              <div className="strong">{t.title}</div>
              {t.sub ? <div className="t-sub">{t.sub}</div> : null}
              {t.offline ? <div className="t-sub" style={{ color: '#FDB022', fontWeight: 600, marginTop: 3 }}>Not actually sent: messaging, email and Tally are not connected yet</div> : null}
            </div>
            <button className="icon-btn" style={{ width: 24, height: 24, color: '#98A2B3' }} aria-label="Dismiss" onClick={() => dismissToast(t.id)}><Icon name="x" size={14} /></button>
          </div>
        );
      })}
    </div>
  );
}

/** Any element with a data-tip attribute shows that text as a tooltip on hover (charts, map dots). */
function Tooltip() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const move = (e: MouseEvent) => {
      const tip = ref.current; if (!tip) return;
      const t = (e.target as Element)?.closest?.('[data-tip]');
      if (!t) { tip.classList.remove('show'); return; }
      tip.textContent = t.getAttribute('data-tip');
      tip.classList.add('show');
      const w = tip.offsetWidth, h = tip.offsetHeight;
      let x = e.clientX + 14, y = e.clientY - h - 10;
      if (x + w > innerWidth - 8) x = e.clientX - w - 14;
      if (y < 8) y = e.clientY + 16;
      tip.style.left = x + 'px'; tip.style.top = y + 'px';
    };
    document.addEventListener('mousemove', move);
    return () => document.removeEventListener('mousemove', move);
  }, []);
  return <div ref={ref} className="tooltip" />;
}

/* ---------------- root ---------------- */

export function Overlays() {
  const stack = useOverlays((s) => s.stack);
  const floating = useOverlays((s) => s.floating);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (useOverlays.getState().floating) closeFloating();
      else if (useOverlays.getState().stack.length) closeTop();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
  return (
    <>
      <div id="overlays">
        {stack.map((e) => (e.kind === 'modal' ? <Modal key={e.id} id={e.id} o={e.o} /> : <Drawer key={e.id} id={e.id} o={e.o} />))}
      </div>
      {floating?.kind === 'menu' && <Menu rect={floating.rect} items={floating.items} />}
      {floating?.kind === 'popover' && <Popover rect={floating.rect} anchor={floating.anchor} body={floating.body} width={floating.width} />}
      <Toasts />
      <Tooltip />
    </>
  );
}
