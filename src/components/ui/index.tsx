/* Small building blocks, ported from the legacy UI.* string helpers to components.
   Markup and class names match the legacy app, so app.css styles them unchanged. */
import type { CSSProperties, MouseEvent, ReactNode } from 'react';
import { avColor, initials } from '../../lib/format';
import { scoreTone, toneOf, type Tone } from '../../lib/tone';
import { Icon, type IconName } from './Icon';
import { Spark } from '../charts/Charts';
import { useLocation } from 'react-router';
import { navGroup } from '../../app/nav';

export { Icon };
export type { IconName };

type Click = (e: MouseEvent<HTMLElement>) => void;

export function Badge({ children, tone, nodot }: { children: ReactNode; tone?: Tone; nodot?: boolean }) {
  const t = tone || toneOf(typeof children === 'string' ? children : '');
  return <span className={'badge ' + t + (nodot ? ' nodot' : '')}>{children}</span>;
}

export const Score = ({ n }: { n: number }) => <span className={'score ' + scoreTone(n)}>{n}</span>;

export function Delta({ v, invert, unit = '%' }: { v: number | string | null | undefined; invert?: boolean; unit?: string }) {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace('−', '-'));
  const good = invert ? n < 0 : n > 0;
  const cls = n === 0 || isNaN(n) ? 'flat' : good ? 'up' : 'down';
  const txt = typeof v === 'number' ? (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v) + unit : v;
  return (
    <span className={'delta ' + cls}>
      {n > 0 ? <Icon name="arrowUp" size={11} /> : n < 0 ? <Icon name="arrowDown" size={11} /> : null}
      {txt}
    </span>
  );
}

export interface KpiProps {
  label: string; value: ReactNode; icon?: IconName; tone?: string; sub?: string; delta?: number | string; invert?: boolean; unit?: string;
  spark?: number[]; sparkColor?: string; onClick?: () => void;
}
export function Kpi(k: KpiProps) {
  return (
    <div className={'kpi' + (k.onClick ? ' clickable' : '')} onClick={k.onClick} role={k.onClick ? 'button' : undefined} tabIndex={k.onClick ? 0 : undefined} onKeyDown={k.onClick ? (e) => e.key === 'Enter' && k.onClick!() : undefined}>
      <div className="kpi-top">
        <span className="kpi-label">{k.label}</span>
        {k.icon ? <span className={'kpi-ic tone-' + (k.tone || 'gray')}><Icon name={k.icon} size={16} /></span> : null}
      </div>
      <div className="kpi-value">{k.value}</div>
      <div className="kpi-foot">
        <span>
          {k.delta != null ? <><Delta v={k.delta} invert={k.invert} unit={k.unit} />{' '}</> : null}
          {k.sub ? <span>{k.sub}</span> : null}
        </span>
        {k.spark ? <Spark values={k.spark} color={k.sparkColor} /> : null}
      </div>
    </div>
  );
}
export const Kpis = ({ items }: { items: KpiProps[] }) => (
  <section className="kpis">{items.map((k) => <Kpi key={k.label} {...k} />)}</section>
);

export interface CardProps {
  title?: ReactNode; sub?: ReactNode; actions?: ReactNode; cls?: string; style?: CSSProperties;
  /** Render children directly (no padded card-body), e.g. for tables. */
  raw?: boolean; foot?: ReactNode; children?: ReactNode;
}
export function Card({ title, sub, actions, cls, style, raw, foot, children }: CardProps) {
  return (
    <section className={'card ' + (cls || '')} style={style}>
      {title ? (
        <div className="card-head">
          <div>
            <div className="card-title">{title}</div>
            {sub ? <div className="card-sub">{sub}</div> : null}
          </div>
          {actions ? <div className="row wrap">{actions}</div> : null}
        </div>
      ) : null}
      {raw ? children : <div className="card-body">{children}</div>}
      {foot ? <div className="card-foot">{foot}</div> : null}
    </section>
  );
}

export function Btn({ children, icon, iconSize = 16, cls = '', onClick, title, disabled, type = 'button' }: { children?: ReactNode; icon?: IconName; iconSize?: number; cls?: string; onClick?: Click; title?: string; disabled?: boolean; type?: 'button' | 'submit' }) {
  return (
    <button type={type} className={'btn ' + cls} onClick={onClick} title={title} disabled={disabled}>
      {icon ? <Icon name={icon} size={iconSize} /> : null}
      {children != null && children !== '' ? <span>{children}</span> : null}
    </button>
  );
}

export const IconBtn = ({ icon, title, onClick, cls = '' }: { icon: IconName; title: string; onClick?: Click; cls?: string }) => (
  <button className={'icon-btn ' + cls} title={title} aria-label={title} onClick={onClick}><Icon name={icon} size={18} /></button>
);

export const Switch = ({ on, onChange, label = 'Toggle' }: { on: boolean; onChange: (v: boolean) => void; label?: string }) => (
  <button className="switch" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />
);

export interface TabItem { id: string; label: string; icon?: IconName; count?: number }
export const Tabs = ({ items, active, onPick }: { items: TabItem[]; active: string; onPick: (id: string) => void }) => (
  <div className="tabs" role="tablist">
    {items.map((t) => (
      <button key={t.id} className={'tab' + (t.id === active ? ' active' : '')} role="tab" aria-selected={t.id === active} onClick={() => onPick(t.id)}>
        {t.icon ? <Icon name={t.icon} size={15} /> : null}
        {t.label}
        {t.count != null ? <span className="cnt">{t.count}</span> : null}
      </button>
    ))}
  </div>
);
export const Seg = ({ items, active, onPick }: { items: TabItem[]; active: string; onPick: (id: string) => void }) => (
  <div className="seg" role="group">
    {items.map((t) => (
      <button key={t.id} className={t.id === active ? 'active' : ''} aria-pressed={t.id === active} onClick={() => onPick(t.id)}>{t.label}</button>
    ))}
  </div>
);
export const Chips = ({ items, active, onPick }: { items: TabItem[]; active: string; onPick: (id: string) => void }) => (
  <div className="row wrap">
    {items.map((t) => (
      <button key={t.id} className={'chip' + (t.id === active ? ' active' : '')} onClick={() => onPick(t.id)}>
        {t.label}
        {t.count != null ? <> <span className="faint">{t.count}</span></> : null}
      </button>
    ))}
  </div>
);

export const Progress = ({ p, color }: { p: number; color?: string }) => (
  <div className="progress"><span style={{ width: Math.max(0, Math.min(100, p)) + '%', background: color }} /></div>
);

export function Empty({ icon = 'database', title = 'Nothing here yet', text, actions, sm }: { icon?: IconName; title?: string; text?: string; actions?: ReactNode; sm?: boolean }) {
  return (
    <div className={'empty ' + (sm ? 'sm' : '')}>
      <div className="empty-ic"><Icon name={icon} size={24} /></div>
      <h3>{title}</h3>
      {text ? <p>{text}</p> : null}
      {actions ? <div className="row wrap" style={{ justifyContent: 'center' }}>{actions}</div> : null}
    </div>
  );
}

export function PageHead({ section, title, sub, actions }: { section?: string; title: string; sub?: ReactNode; actions?: ReactNode }) {
  // the crumb follows the sidebar group the page sits in, so the two always agree
  const route = useLocation().pathname.split('/')[1] || 'dashboard';
  section = navGroup(route) || section;
  return (
    <div className="page-head">
      <div>
        <div className="crumbs"><Icon name="dashboard" size={13} /><span>FCL Fleet</span><Icon name="chevronRight" size={12} /><span>{section || ''}</span></div>
        <h1 className="page-title">{title}</h1>
        {sub ? <div className="page-sub">{sub}</div> : null}
      </div>
      <div className="page-actions">{actions}</div>
    </div>
  );
}

export const Avatar = ({ name, cls = '', color }: { name: string; cls?: string; color?: string }) => (
  <span className={'avatar ' + cls} style={color ? { background: color } : undefined}>{initials(name)}</span>
);

export const Person = ({ name, sub }: { name: string; sub?: string }) => (
  <div className="row" style={{ gap: 10 }}>
    <Avatar name={name} cls="sm" color={avColor(name)} />
    <div style={{ minWidth: 0 }}>
      <div className="cell-main">{name}</div>
      {sub ? <div className="cell-sub">{sub}</div> : null}
    </div>
  </div>
);

/** "Where this data comes from" note shown under FCL views. */
export const SrcNote = ({ children }: { children: ReactNode }) => (
  <div className="src-note"><Icon name="info" size={14} /><span>{children}</span></div>
);

export const Legend = ({ items, style }: { items: [string, string, CSSProperties?][]; style?: CSSProperties }) => (
  <div className="legend" style={style}>{items.map(([label, color, style]) => <span key={label}><i style={{ background: color, ...style }} />{label}</span>)}</div>
);

/** Small ellipsised secondary text with the full text on hover. */
export const Clip = ({ text, max = 230, cls = 'small muted' }: { text: string | null | undefined; max?: number; cls?: string }) => (
  <span className={cls} style={{ display: 'inline-block', maxWidth: max, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', verticalAlign: 'bottom' }} title={text || ''}>{text}</span>
);
