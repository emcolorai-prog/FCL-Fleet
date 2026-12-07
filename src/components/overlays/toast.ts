/* Toast notifications. Callable from anywhere (components, store, actions). */
import { create } from 'zustand';

export type ToastTone = 'success' | 'info' | 'warn' | 'error' | 'ai';
export interface ToastItem { id: number; title: string; sub?: string; tone: ToastTone; offline: boolean; out?: boolean }

export const useToasts = create<{ items: ToastItem[] }>(() => ({ items: [] }));

/* Nothing outbound is connected yet (WhatsApp Business, email, Tally, insurers, payroll).
   Any message that claims something left the system says so plainly instead of pretending. */
const OUTBOUND = /whatsapp|e-?mail|\bsms\b|tally|payroll|broadcast|notified|alerted|invite|reminder|statement sent|pdf sent|qr (re)?sent|link sent|message sent|update sent|query sent|po emailed|sent to (?!.*approval)|delivered on|posted to|count sheet sent|reply on|insurer/i;
const HONEST = /not sent|nothing is sent|not connected|once the system is live|go-live/i;

let n = 0;
export function dismissToast(id: number) {
  useToasts.setState((s) => ({ items: s.items.map((t) => (t.id === id ? { ...t, out: true } : t)) }));
  setTimeout(() => useToasts.setState((s) => ({ items: s.items.filter((t) => t.id !== id) })), 200);
}

export function toast(title: string, sub?: string, tone: ToastTone = 'success') {
  const said = title + ' ' + (sub || '');
  const offline = tone !== 'error' && OUTBOUND.test(said) && !HONEST.test(said);
  const id = ++n;
  useToasts.setState((s) => ({ items: [...s.items, { id, title, sub, tone, offline }] }));
  setTimeout(() => dismissToast(id), 4200);
}
