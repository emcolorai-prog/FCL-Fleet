/* Navigation: the page list (sidebar, palette, shortcuts) and go(), usable outside components. */
import type { IconName } from '../components/ui/Icon';

export interface NavItem { id: string; label: string; icon: IconName }
export const NAV: [string, NavItem[]][] = [
  ['Today', [{ id: 'dashboard', label: 'Home', icon: 'dashboard' }, { id: 'tracking', label: 'Live map', icon: 'map' }]],
  ['Trips', [{ id: 'trips', label: 'Trips', icon: 'route' }, { id: 'trackers', label: 'Trackers', icon: 'clipboard' }, { id: 'tickets', label: 'Trip tickets', icon: 'flag' }]],
  ['Trucks', [{ id: 'fleet', label: 'Trucks', icon: 'truck' }, { id: 'costs', label: 'Truck costs', icon: 'receipt' }, { id: 'workshop', label: 'Breakdowns & repairs', icon: 'wrench' }, { id: 'drivers', label: 'Drivers', icon: 'users' }]],
  ['Money', [{ id: 'receipts', label: 'Receipts & expenses', icon: 'camera' }, { id: 'finance', label: 'Finance', icon: 'dollar' }, { id: 'customers', label: 'Customers', icon: 'briefcase' }]],
  ['Checks', [{ id: 'compliance', label: 'Insurance & fines', icon: 'shield' }, { id: 'reports', label: 'Reports', icon: 'chart' }]],
  ['Ask', [{ id: 'ai', label: 'AI assistant', icon: 'sparkles' }, { id: 'agents', label: 'WhatsApp agents', icon: 'whatsapp' }, { id: 'whatsapp', label: 'WhatsApp groups', icon: 'message' }]],
  ['More', [{ id: 'fuel', label: 'Fuel & LPO', icon: 'fuel' }, { id: 'inventory', label: 'Parts & tyres', icon: 'box' }, { id: 'automation', label: 'Automations', icon: 'zap' }, { id: 'integrations', label: 'Integrations', icon: 'plug' }, { id: 'admin', label: 'Users & access', icon: 'lock' }, { id: 'settings', label: 'Settings', icon: 'settings' }]],
];
/** Groups folded away in the sidebar until opened (or until one of their pages is open). */
export const NAV_FOLDED = new Set(['More']);
export const NAV_ITEMS = NAV.flatMap(([, items]) => items);
/** The sidebar group a page sits in, used as the small heading above each page title. */
export const navGroup = (id: string) => NAV.find(([, items]) => items.some((n) => n.id === id))?.[0] || '';
export const navLabel = (id: string) => NAV_ITEMS.find((n) => n.id === id)?.label || 'FCL Fleet';

let navigate: ((to: string) => void) | null = null;
export const setNavigator = (fn: (to: string) => void) => { navigate = fn; };
/** Go to a page by id, e.g. go('trips'). */
export function go(route: string) {
  if (navigate) navigate('/' + route);
  else location.hash = '#/' + route;
}
