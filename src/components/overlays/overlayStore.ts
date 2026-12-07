/* Overlay stack (modals, drawers) and floating layer (menus, popovers), callable from anywhere:
   openModal({...}), openDrawer({...}), openMenu(el, items); confirm() and openForm() live in Overlays.tsx.
   Bodies are React nodes; put store-reading components in them and they stay live. */
import type { ReactNode } from 'react';
import { create } from 'zustand';
import type { IconName } from '../ui/Icon';

export interface ModalOpts {
  title: string; sub?: ReactNode; size?: 'sm' | 'lg' | ''; icon?: IconName; tone?: string; iconNode?: ReactNode;
  body?: ReactNode; foot?: ReactNode | false;
}
export interface DrawerOpts {
  title: string; kicker?: string; sub?: ReactNode; lead?: ReactNode; headActions?: ReactNode; tabs?: ReactNode;
  body: ReactNode; foot?: ReactNode; wide?: boolean;
}
export type MenuItem = '-' | { head: string } | { label: string; icon?: IconName; kbd?: string; check?: boolean; danger?: boolean; on?: () => void };

type Entry = { id: number; kind: 'modal'; o: ModalOpts } | { id: number; kind: 'drawer'; o: DrawerOpts };
type Floating = { kind: 'menu'; rect: DOMRect; items: MenuItem[] } | { kind: 'popover'; rect: DOMRect; anchor: HTMLElement; body: ReactNode; width?: number } | null;

export const useOverlays = create<{ stack: Entry[]; floating: Floating }>(() => ({ stack: [], floating: null }));
const st = useOverlays;
let n = 0;

/** Reserves an overlay id, for bodies that need to know it before opening. */
export const nextOverlayId = () => ++n;

export function openModal(o: ModalOpts, id = ++n) {
  st.setState((s) => ({ stack: [...s.stack, { id, kind: 'modal', o }], floating: null }));
  return id;
}
export function openDrawer(o: DrawerOpts) {
  const id = ++n;
  st.setState((s) => ({ stack: [...s.stack, { id, kind: 'drawer', o }], floating: null }));
  return id;
}
export const closeOverlay = (id: number) => st.setState((s) => ({ stack: s.stack.filter((e) => e.id !== id) }));
export const closeTop = () => st.setState((s) => ({ stack: s.stack.slice(0, -1) }));
export const closeAll = () => st.setState({ stack: [], floating: null });
export const closeFloating = () => st.setState({ floating: null });

export function openMenu(anchor: HTMLElement, items: MenuItem[]) {
  st.setState({ floating: { kind: 'menu', rect: anchor.getBoundingClientRect(), items } });
}
export function openPopover(anchor: HTMLElement, body: ReactNode, width?: number) {
  st.setState({ floating: { kind: 'popover', rect: anchor.getBoundingClientRect(), anchor, body, width } });
}

export type FieldType = 'text' | 'number' | 'date' | 'datetime-local' | 'email' | 'tel' | 'select' | 'textarea' | 'checkbox' | 'file';
export interface Field {
  name: string; label: string; type?: FieldType; options?: (string | { value: string | number; label: string })[];
  required?: boolean; value?: unknown; placeholder?: string; full?: boolean; hint?: string; min?: number; step?: number | string; text?: string; accept?: string;
}
export interface FormOpts {
  title: string; sub?: ReactNode; size?: 'sm' | 'lg' | ''; icon?: IconName; tone?: string; intro?: ReactNode; fields: Field[];
  submit?: string; secondary?: string;
  /** Return false to keep the form open. */
  onSubmit: (d: FormValues, secondary: boolean) => void | false;
}
export type FormValues = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export interface ConfirmOpts {
  title: string; text?: ReactNode; body?: ReactNode; yes?: string; danger?: boolean; icon?: IconName; onYes?: () => void;
}
