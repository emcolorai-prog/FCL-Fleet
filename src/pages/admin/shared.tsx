/* Small pieces shared by the AI, automation, integration, admin and settings pages. */
import type { ReactNode } from 'react';
import { openForm } from '../../components/overlays/Overlays';
import type { FormOpts } from '../../components/overlays/overlayStore';

/** Legacy UI.switch with its size/colour classes (the shared Switch has none). */
export const Sw = ({ on, onChange, label = 'Toggle', cls = '' }: { on: boolean; onChange: (v: boolean) => void; label?: string; cls?: string }) => (
  <button className={'switch ' + cls} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />
);

/** Settings-style key / value line (legacy `row(k, v, act)`). */
export const KvRow = ({ k, v, act }: { k: ReactNode; v: ReactNode; act?: ReactNode }) => (
  <div className="list-row"><span className="grow muted">{k}</span><span className="strong">{v}</span>{act}</div>
);

/** The WhatsApp-style preview bubble used for the management brief. */
export const WaPreview = ({ text }: { text: string }) => (
  <div className="wa">
    <div className="wa-msg">{text}</div>
    <div className="xs" style={{ color: '#667085', marginTop: 6, textAlign: 'right' }}>Preview only · not sent</div>
  </div>
);

/** True when WhatsApp Business is marked connected in Integrations (never in this version). */
export const waConnected = (ints: { logo: string; status: string }[]) => ints.some((i) => i.logo === 'WA' && i.status === 'Connected');

/** openForm, but a select with no placeholder and no value starts on its first option, as a plain
    HTML select would. (The shared FormBody leaves such a select's value empty while showing the
    first option, so a required one fails and an optional one saves ''.) */
export function form(o: FormOpts) {
  return openForm({
    ...o,
    fields: o.fields.map((f) => {
      if (f.type !== 'select' || f.placeholder || (f.value != null && f.value !== '') || !f.options?.length) return f;
      const first = f.options[0];
      return { ...f, value: typeof first === 'object' ? first.value : first };
    }),
  });
}
