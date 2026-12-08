/* Navigation: the page list (sidebar, palette, shortcuts) and go(), usable outside components. */
import type { IconName } from '../components/ui/Icon';

export interface NavItem { id: string; label: string; icon: IconName }
export const NAV: [string, NavItem[]][] = [
  ['Overview', [{ id: 'dashboard', label: 'Command centre', icon: 'dashboard' }, { id: 'tracking', label: 'Live tracking', icon: 'map' }]],
  ['Operations', [{ id: 'trips', label: 'Trips & dispatch', icon: 'route' }, { id: 'tickets', label: 'Trip tickets', icon: 'flag' }, { id: 'fleet', label: 'Fleet', icon: 'truck' }, { id: 'drivers', label: 'Drivers', icon: 'users' }, { id: 'fuel', label: 'Fuel & LPO', icon: 'fuel' }, { id: 'workshop', label: 'Workshop', icon: 'wrench' }, { id: 'inventory', label: 'Inventory & tyres', icon: 'box' }]],
  ['Commercial', [{ id: 'customers', label: 'Customers & orders', icon: 'briefcase' }, { id: 'finance', label: 'Finance', icon: 'dollar' }]],
  ['Governance', [{ id: 'compliance', label: 'Compliance', icon: 'shield' }, { id: 'reports', label: 'Reports', icon: 'chart' }]],
  ['Intelligence', [{ id: 'ai', label: 'AI assistant', icon: 'sparkles' }, { id: 'automation', label: 'Automations', icon: 'zap' }, { id: 'integrations', label: 'Integrations', icon: 'plug' }]],
  ['System', [{ id: 'admin', label: 'Users & access', icon: 'lock' }, { id: 'settings', label: 'Settings', icon: 'settings' }]],
];
export const NAV_ITEMS = NAV.flatMap(([, items]) => items);
export const navLabel = (id: string) => NAV_ITEMS.find((n) => n.id === id)?.label || 'FCL Fleet';

let navigate: ((to: string) => void) | null = null;
export const setNavigator = (fn: (to: string) => void) => { navigate = fn; };
/** Go to a page by id, e.g. go('trips'). */
export function go(route: string) {
  if (navigate) navigate('/' + route);
  else location.hash = '#/' + route;
}
