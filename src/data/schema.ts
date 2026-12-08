/* Supabase table definitions: the single source of truth for
   - the SQL migration (scripts/gen-sql.ts writes supabase/migrations/0001_init.sql from it), and
   - mapping app records <-> table rows (toRow / fromRow below).
   Each workspace collection is a table with typed columns for the fields the app filters, sorts
   and joins on. Fields not listed (nested source data such as tracker dates, checkpoint lists,
   finance rows) are kept in the row's `extra` jsonb column, so nothing from a record is lost.
   Modules with no FCL source yet (fuel, invoices, stores…) start as id + extra and get their own
   columns when those pages are ported. */
import type { CollectionKey } from './types';

export type ColType = 'text' | 'int' | 'float' | 'bool' | 'timestamptz' | 'date' | 'jsonb';

export interface TableDef {
  table: string;
  /** app field name -> column type. `id` (text primary key) is implicit. */
  columns: Record<string, ColType>;
  /** Columns that must have a value. */
  required?: string[];
  indexes?: string[];
  /** Foreign keys: app field -> 'table(column)'. */
  refs?: Record<string, string>;
}

export const TABLES: Record<CollectionKey, TableDef> = {
  drivers: {
    table: 'drivers',
    columns: { name: 'text', status: 'text', plate: 'text', phone: 'text', nat: 'text', licClass: 'text', licNo: 'text', licExpiry: 'date', medExpiry: 'date', score: 'float', ontime: 'float', kpl: 'float', harsh: 'int', trips30: 'int', joined: 'text', advance: 'float', branch: 'text', lastSeen: 'text', lastTruck: 'text', source: 'text' },
    required: ['name'],
    indexes: ['plate', 'status'],
  },
  vehicles: {
    table: 'vehicles',
    columns: { aid: 'text', plate: 'text', model: 'text', make: 'text', year: 'int', trailer: 'text', status: 'text', branch: 'text', owner: 'text', odometer: 'float', nextService: 'text', gps: 'text', docs: 'text', driverId: 'text', insuranceExp: 'date', lastPing: 'timestamptz', supervisor: 'text', lat: 'float', lng: 'float', x: 'float', y: 'float', speed: 'float', km24: 'float', km7: 'float', km30: 'float', inYard: 'bool', border: 'text', borderSince: 'timestamptz', lastMove: 'timestamptz', near: 'jsonb', insDays: 'int' },
    required: ['plate', 'status'],
    indexes: ['status', 'driverId'],
    refs: { driverId: 'drivers(id) on delete set null' },
  },
  trips: {
    table: 'trips',
    columns: { plate: 'text', trailer: 'text', driverId: 'text', driver: 'text', customer: 'text', direction: 'text', route: 'text', cargo: 'text', weight: 'float', created: 'timestamptz', deadline: 'timestamptz', delivered: 'timestamptz', day: 'float', health: 'text', late: 'float', progress: 'float', stage: 'int', status: 'text', tstatus: 'text', why: 'text', statusAt: 'timestamptz', revenue: 'float', profit: 'float', near: 'text', tripNo: 'text', source: 'text' },
    required: ['plate', 'status'],
    indexes: ['plate', 'status', 'customer', 'created'],
  },
  customers: {
    table: 'customers',
    columns: { name: 'text', industry: 'text', trips: 'int', revenue: 'float', rev26: 'float', ontime: 'float', outstanding: 'float', limit: 'float', dso: 'float', contact: 'text', email: 'text', phone: 'text', city: 'text', since: 'date', last: 'date', status: 'text', portal: 'bool' },
    required: ['name'],
    indexes: ['name'],
  },
  breakdowns: {
    table: 'breakdowns',
    columns: { plate: 'text', trip: 'text', reason: 'text', location: 'text', reported: 'timestamptz', etd: 'timestamptz', mechanic: 'text', load: 'text', status: 'text', resolved: 'timestamptz', downH: 'float', supervisor: 'text', jobCard: 'text', via: 'text', source: 'text' },
    indexes: ['plate', 'status', 'reported'],
  },
  jobCards: {
    table: 'job_cards',
    columns: { plate: 'text', issue: 'text', who: 'text', cost: 'float', ageH: 'float', stage: 'text', prio: 'text', type: 'text', opened: 'timestamptz', loc: 'text', source: 'text' },
    indexes: ['plate', 'stage'],
  },
  documents: {
    table: 'documents',
    columns: { kind: 'text', name: 'text', owner: 'text', expiry: 'timestamptz', resp: 'text', renewal: 'text', note: 'text', premium: 'float', cur: 'text', assetType: 'text', oos: 'bool' },
    indexes: ['owner', 'expiry'],
  },
  incidents: {
    table: 'incidents',
    columns: { title: 'text', detail: 'text', amount: 'float', status: 'text', type: 'text', date: 'timestamptz', plate: 'text' },
    indexes: ['plate', 'date'],
  },
  notifications: {
    table: 'notifications',
    columns: { mod: 'text', title: 'text', text: 'text', time: 'timestamptz', read: 'bool', route: 'text', resolved: 'bool' },
    indexes: ['time'],
  },
  inbox: {
    table: 'inbox_messages',
    columns: { ch: 'text', from: 'text', text: 'text', link: 'text', time: 'timestamptz', read: 'bool' },
    indexes: ['time', 'link'],
  },
  gateLog: {
    table: 'gate_log',
    columns: { plate: 'text', trailer: 'text', driver: 'text', type: 'text', yard: 'text', time: 'timestamptz', reason: 'text', guard: 'text', mins: 'float' },
    indexes: ['time', 'plate'],
  },
  integrations: {
    table: 'integrations',
    columns: { name: 'text', cat: 'text', desc: 'text', freq: 'text', color: 'text', logo: 'text', status: 'text', last: 'timestamptz', stat: 'text' },
  },
  users: {
    table: 'app_users',
    columns: { name: 'text', email: 'text', role: 'text', branch: 'text', status: 'text', last: 'timestamptz', twofa: 'bool' },
    indexes: ['email'],
  },
  audit: {
    table: 'audit_log',
    columns: { time: 'timestamptz', user: 'text', action: 'text', record: 'text', device: 'text' },
    indexes: ['time'],
  },
  automations: {
    table: 'automations',
    columns: { name: 'text', desc: 'text', channel: 'text', on: 'bool', sent: 'int' },
  },
  /* WhatsApp assistant allowlist: the backend (server/fleet-chat/auth.ts) reads it on every message. */
  chatUsers: {
    table: 'chat_users',
    columns: { name: 'text', phone: 'text', role: 'text', status: 'text', added: 'timestamptz', addedBy: 'text', lastUsed: 'timestamptz' },
    required: ['phone', 'role', 'status'],
    indexes: ['phone'],
  },
  /* Modules without an FCL source yet: columns are added when their pages are ported. */
  orders: { table: 'orders', columns: {} },
  invoices: { table: 'invoices', columns: {} },
  payables: { table: 'payables', columns: {} },
  settlements: { table: 'settlements', columns: {} },
  lpos: { table: 'lpos', columns: {} },
  fuelChecks: { table: 'fuel_checks', columns: {} },
  stations: { table: 'stations', columns: {} },
  parts: { table: 'parts', columns: {} },
  tyres: { table: 'tyres', columns: {} },
  services: { table: 'services', columns: {} },
  purchaseOrders: { table: 'purchase_orders', columns: {} },
  borders: { table: 'borders', columns: {} },
  vouchers: { table: 'vouchers', columns: {} },
};

/** Seed / load order: referenced tables first. */
export const COLLECTIONS = Object.keys(TABLES) as CollectionKey[];

/** Workspace-wide settings kept as key -> jsonb (table workspace_settings). */
export const SETTINGS_KEYS = ['company', 'fuelRules', 'approvals', 'metrics', 'dailyAlerts', 'supervisors', 'snap', 'build'] as const;

export const snake = (s: string) => s.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());

type Rec = Record<string, unknown>;

/** App record -> table row: listed fields become columns, the rest goes into `extra`. */
export function toRow(key: CollectionKey, rec: Rec): Rec {
  const def = TABLES[key];
  const row: Rec = { id: rec.id };
  const extra: Rec = {};
  for (const [k, v] of Object.entries(rec)) {
    if (k === 'id') continue;
    const type = def.columns[k];
    if (!type) { if (v !== undefined) extra[k] = v; continue; }
    row[snake(k)] = v === '' && type !== 'text' ? null : v ?? null;
  }
  row.extra = extra;
  return row;
}

/** Table row -> app record. Timestamps come back in the app's ISO format, so string compares keep working. */
export function fromRow(key: CollectionKey, row: Rec): Rec {
  const def = TABLES[key];
  const rec: Rec = { id: row.id, ...((row.extra as Rec) || {}) };
  for (const [k, type] of Object.entries(def.columns)) {
    let v = row[snake(k)];
    if (v != null && type === 'timestamptz') v = new Date(v as string).toISOString();
    rec[k] = v ?? null;
  }
  return rec;
}
