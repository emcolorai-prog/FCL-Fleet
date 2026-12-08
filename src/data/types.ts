/* Workspace data model. Field names follow the legacy app so every ported view reads the same
   records. Each interface lists the fields the app relies on; the index signature keeps the
   long tail of source fields (tracker dates, finance rows…) without a type for each. */
/* eslint-disable @typescript-eslint/no-explicit-any */

export type Id = string;
type Extra = { [field: string]: any };

/** The raw fcl-ops export (window.FCL_DATA in the legacy app). Shape set by tools/build-fcl-data.js. */
export interface FclRaw extends Extra {
  meta: {
    company: string; snapshot: string; built?: string; gpsFrom?: string; gpsTo: string; gpsRows: number;
    trackerLast: string; financeLastImport: string; currencyNote: string; gaps: string[]; quality: string[];
    [k: string]: any;
  };
  assets: any[]; drivers: any[]; breakdowns: any[]; bdManual: any[]; fin: any[]; fines: any[]; alerts: any[];
  gateLog: any[]; geofences: any[]; gpsDaily: [string, number, number][]; borderStats: Record<string, { n?: number; avg?: number; max?: number }>;
  whatsapp: { recent: any[]; total: number; [k: string]: any };
}

export interface Near { name: string; km: number }

export interface Vehicle extends Extra {
  id: Id; aid?: string; plate: string; model: string; status: string; branch: string; gps: string;
  driverId: Id | null; docs: string; lastPing: string | null; supervisor: string;
  lat: number | null; lng: number | null; x: number | null; y: number | null; speed: number | null;
  km24: number | null; km7: number | null; km30: number | null; inYard: boolean; border: string | null; borderSince: string | null;
  near: Near | null;
}

export interface Driver extends Extra {
  id: Id; name: string; status: string; plate: string | null; phone: string | null; branch: string;
  lastSeen?: string; lastTruck?: string | null;
}

export interface Checkpoint { name: string; in: string | null; out: string | null; point?: string | number; leg?: string }

export interface Trip extends Extra {
  id: Id; plate: string; driverId: Id | ''; driver: string; customer: string; direction: 'Going' | 'Return' | 'Round trip' | string;
  route: string; cargo: string; weight: number | null; created: string | null; deadline: string | null; delivered?: string | null;
  day: number | null; health: 'On track' | 'Watch' | 'Overdue' | 'Urgent' | null | undefined; late: number; progress: number;
  stage: number; status: string; tstatus: string | null; why: string; statusAt?: string; revenue: number | null; profit?: number | null;
  near: string; cps?: Checkpoint[]; fin?: any; trailer: string | null;
}

export interface Customer extends Extra { id: Id; name: string; trips: number; revenue: number; rev26: number; last: string | null; status: string }
export interface Breakdown extends Extra { id: Id; plate: string; reason: string; location: string; reported: string; status: string; resolved?: string | null; downH: number; mechanic: string }
export interface JobCard extends Extra { id: Id; plate: string; issue: string; stage: string; prio: string; opened: string | null; ageH: number }
export interface DocumentRec extends Extra { id: Id; kind: string; name: string; owner: string; expiry: string; renewal: string }
export interface Incident extends Extra { id: Id; title: string; status: string; date: string; plate: string }
export interface Notification extends Extra { id: Id; mod: string; title: string; text: string; time: string; read: boolean; route: string; resolved?: boolean }
export interface InboxMsg extends Extra { id: Id; ch: string; from: string; text: string; link: string; time: string; read: boolean }
export interface GateEvent extends Extra { id: Id; plate: string | null; type: 'Entry' | 'Exit' | string; time: string; yard: string; driver: string; reason: string; mins?: number | null }
export interface Integration extends Extra { id: Id; name: string; cat: string; desc: string; freq: string; color: string; logo: string; status: string; last: string | null; stat: string }
export interface AppUser extends Extra { id: Id; name: string; email: string; role: string; branch: string; status: string; last: string | null }
export interface AuditEntry extends Extra { id: Id; time: string; user: string; action: string; record: string; device: string }
export interface Automation extends Extra { id: Id; name: string; desc: string; channel: string; on: boolean; sent: number }
/** A WhatsApp number allowed to use the FCL assistant. phone: digits with country code, e.g. 255712345678.
    role: manager (everything incl. finance) | ops (operations + creating records) | viewer (read-only). */
export interface ChatUser extends Extra {
  id: Id; name: string; phone: string; role: 'manager' | 'ops' | 'viewer'; status: 'Active' | 'Blocked';
  added: string; addedBy: string; lastUsed: string | null;
}
export interface Approval extends Extra { when: string; who: string; on: boolean }

/** Records of modules that have no FCL source yet (fuel, finance documents, stores…). */
export type GenericRec = Extra & { id: Id };

export interface Db {
  mode: 'live';
  source?: 'fcl' | 'empty' | 'supabase';
  schema?: number;
  snap?: string;
  build?: string;
  vehicles: Vehicle[]; drivers: Driver[]; trips: Trip[]; customers: Customer[];
  orders: GenericRec[]; invoices: GenericRec[]; payables: GenericRec[]; settlements: GenericRec[];
  lpos: GenericRec[]; fuelChecks: GenericRec[]; stations: GenericRec[]; fuelRules: { name: string; hits: number; on: boolean }[];
  jobCards: JobCard[]; parts: GenericRec[]; tyres: GenericRec[]; services: GenericRec[]; purchaseOrders: GenericRec[];
  documents: DocumentRec[]; borders: GenericRec[]; incidents: Incident[];
  users: AppUser[]; audit: AuditEntry[]; inbox: InboxMsg[]; notifications: Notification[];
  metrics: any; supervisors: string[]; breakdowns: Breakdown[]; vouchers: GenericRec[]; gateLog: GateEvent[]; dailyAlerts: any;
  automations: Automation[]; integrations: Integration[]; approvals: Approval[];
  /** WhatsApp assistant allowlist. Optional: browsers may hold a workspace saved before it existed. */
  chatUsers?: ChatUser[];
  company: { name: string; fy: string; tally: string; currency: string; tz: string; twofa: boolean; backups: string; retention: string };
  me: { name: string; role: string; email: string };
}

/** Collections that hold an array of records with an id (what Supabase stores as tables). */
export type CollectionKey = {
  [K in keyof Db]-?: NonNullable<Db[K]> extends Array<infer R> ? (R extends { id: Id } ? K : never) : never;
}[keyof Db];
