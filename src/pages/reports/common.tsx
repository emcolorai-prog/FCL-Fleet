/* Shared pieces of the Reports page: report settings in the store, Excel button and download,
   Google Maps link, empty state, file and title naming. */
import type { ReactNode } from 'react';
import { useStore, setUi } from '../../store/store';
import { Empty, Icon } from '../../components/ui';
import { toast } from '../../components/overlays/toast';
import { xlsx, type XlSheet } from '../../lib/xlsx';
import { RP_DEFAULT, periodText, type Period, type RpState } from './data';

/** Report settings, kept in ui.rp so they survive navigation. */
export function useRp(): RpState {
  const rp = useStore((s) => s.ui.rp) as Partial<RpState> | undefined;
  return { ...RP_DEFAULT, ...rp };
}
export function setRp(patch: Partial<RpState>) {
  const cur = useStore.getState().ui.rp as Partial<RpState> | undefined;
  setUi({ rp: { ...RP_DEFAULT, ...cur, ...patch } });
}

/* ---------- Excel ---------- */
export { NOTE, fileOf, titleOf } from './books';
export function xl(file: string, sheets: XlSheet[], n: number) {
  xlsx(file, sheets);
  toast('Excel report downloaded', file + ' · ' + n + ' rows');
}
export const XlBtn = ({ on, disabled }: { on: () => void; disabled?: boolean }) => (
  <button className="btn sm primary" disabled={disabled} onClick={disabled ? undefined : on}><Icon name="download" size={15} /><span>Export Excel</span></button>
);

/* ---------- small pieces ---------- */
export const Gmap = ({ lat, lng, label }: { lat: number; lng: number; label: string }) => (
  <a href={`https://www.google.com/maps?q=${lat},${lng}`} target="_blank" rel="noopener" title="Open this position in Google Maps">{label}</a>
);
export const EmptyRow = ({ s, p, what }: { s: RpState; p: Period; what: string }) => (
  <Empty icon="calendar" title={what + ' for ' + periodText(p)} text={s.scope === 'truck' ? 'The selected truck has no GPS movement in this period.' : 'Try another day or a longer period.'} sm />
);
export const Faint = ({ children, title }: { children: ReactNode; title?: string }) => <span className="faint" title={title}>{children}</span>;
