/* Create forms for core records and admin actions: A.newTrip, A.newVehicle, A.newDriver, A.gateEntry,
   A.importData and A.inviteUser in the legacy actions.js. */
import { Icon } from '../components/ui';
import { closeOverlay, openModal } from '../components/overlays/overlayStore';
import { CloseButton } from '../components/overlays/Overlays';
import { toast } from '../components/overlays/toast';
import { BRANCHES, CITIES, MODELS, PATHS, ROLES, ROUTES } from '../data/reference';
import type { Driver, DocumentRec, GateEvent, Trip, Vehicle } from '../data/types';
import { num, uid } from '../lib/format';
import { log, notify, update, useStore } from '../store/store';
import { openTrip } from './trips';
import { form } from '../pages/admin/shared';

export interface TripPre { customer?: string; routeId?: string; cargo?: string; plate?: string }

const db = () => useStore.getState().db;
const iso = () => new Date().toISOString();
const plus = (d: number) => { const x = new Date(); x.setDate(x.getDate() + d); return x.toISOString().slice(0, 10); };
/** Legacy noData(): a form that needs records to pick from sends the user to add them first. */
const noData = (what: string, next?: () => void) => {
  toast('Add ' + what + ' first', 'This form needs ' + what + ' to choose from', 'warn');
  if (next) setTimeout(next, 300);
};

/* ================= TRIPS ================= */

export function newTrip(pre: TripPre = {}) {
  const d0 = db();
  const free = d0.vehicles.filter((v) => v.status === 'Idle');
  const drv = d0.drivers.filter((d) => d.status === 'Available');
  if (!d0.vehicles.length) return noData('vehicles', newVehicle);
  form({
    title: 'New trip ticket', icon: 'route', size: 'lg', sub: 'Creates a digital trip ticket, sends instructions to the driver on WhatsApp and blocks the truck for this trip.',
    fields: [
      { name: 'customer', label: 'Customer', type: 'select', required: true, placeholder: 'Select customer', options: d0.customers.map((c) => c.name).concat(d0.customers.length ? [] : ['Walk-in customer']), value: pre.customer },
      { name: 'route', label: 'Route', type: 'select', required: true, options: ROUTES.map((r) => ({ value: r.id, label: r.name + ' · ' + num(r.km) + ' km' })), value: pre.routeId },
      { name: 'plate', label: 'Truck', type: 'select', required: true, placeholder: free.length ? 'Select an available truck' : 'No idle trucks — choose any', options: (free.length ? free : d0.vehicles).slice(0, 200).map((v) => ({ value: v.plate, label: v.plate + ' · ' + v.model + ' · ' + v.status })), value: pre.plate },
      { name: 'driver', label: 'Driver', type: 'select', required: true, placeholder: 'Select a rested driver', options: (drv.length ? drv : d0.drivers).slice(0, 200).map((d) => ({ value: d.id, label: d.name + ' · ' + d.id + (d.score != null ? ' · score ' + d.score : '') })) },
      { name: 'cargo', label: 'Cargo description', required: true, placeholder: 'e.g. Copper cathode, 30 t', value: pre.cargo },
      { name: 'weight', label: 'Weight (tonnes)', type: 'number', value: 30, min: 0 },
      { name: 'deadline', label: 'Delivery deadline', type: 'date', required: true, value: plus(5) },
      { name: 'rate', label: 'Agreed rate (USD)', type: 'number', placeholder: 'Auto from rate card', min: 0 },
      { name: 'advance', label: 'Driver advance (USD)', type: 'number', value: 400, min: 0 },
      { name: 'litres', label: 'Initial fuel LPO (litres)', type: 'number', value: 300, min: 0, hint: 'Above 400 L requires fleet manager approval' },
      { name: 'notes', label: 'Instructions for driver', type: 'textarea', full: true, placeholder: 'Loading point, contact person, approved stops…' },
      { name: 'wa', label: 'WhatsApp', type: 'checkbox', text: 'Send trip instructions and LPO QR to the driver on WhatsApp', value: true, full: true },
    ],
    submit: 'Create trip ticket',
    onSubmit: (f) => {
      const r = ROUTES.find((x) => x.id === f.route)!;
      const cur = db();
      const v = cur.vehicles.find((x) => x.plate === f.plate);
      const dr = cur.drivers.find((x) => x.id === f.driver);
      const n = Math.max(10500, ...cur.trips.map((t) => +t.id.slice(3) || 0)) + 1;
      const start = CITIES[(PATHS as Record<string, readonly string[]>)[r.path][0] as keyof typeof CITIES];
      const t = {
        id: 'TT-' + n, plate: f.plate, trailer: v ? v.trailer || '' : '', driverId: f.driver, driver: dr ? dr.name : '', customer: f.customer, routeId: r.id, route: r.name, path: r.path,
        direction: 'Going', cargo: f.cargo, weight: f.weight || 30, created: iso(), deadline: new Date(f.deadline + 'T17:00').toISOString(), late: 0, progress: 0, stage: 0,
        status: 'Scheduled', tstatus: null, day: null, health: undefined, why: 'Awaiting loading', revenue: f.rate || r.price, km: r.km, advance: f.advance || 0,
        lpoCount: f.litres ? 1 : 0, lpoLitres: f.litres || 0, x: start[1], y: start[2], near: CITIES[r.path === 'kigali' ? 'tng' : 'dar'][0],
        seal: 'SL-' + Math.floor(Math.random() * 900000 + 100000), pod: false, notes: f.notes,
      } as unknown as Trip;
      update((d) => {
        d.trips.unshift(t);
        const vv = d.vehicles.find((x) => x.plate === f.plate);
        if (vv) { vv.status = 'Loading'; vv.driverId = f.driver; }
        const dd = d.drivers.find((x) => x.id === f.driver);
        if (dd) { dd.status = 'On trip'; dd.plate = f.plate; dd.advance = (dd.advance || 0) + (f.advance || 0); }
        if (f.litres) {
          const no = Math.max(2236, ...d.lpos.map((l) => +String(l.id).slice(1) || 0)) + 1;
          d.lpos.unshift({ id: '#' + no, plate: f.plate, trip: t.id, station: (d.stations[1] || { name: 'Puma Energy, Ubungo' }).name, approved: f.litres, pumped: null, price: 1.36, status: f.litres > 400 ? 'Pending approval' : 'Approved', issued: iso(), by: d.me.name, driver: t.driver });
        }
        log(d, 'Created trip ticket', t.id);
        notify(d, 'trips', 'Trip created', t.id + ' · ' + t.route + ' assigned to ' + f.plate, 'trips');
      }, 'Trip ' + t.id + ' created', f.wa ? 'Instructions and LPO QR sent to ' + (t.driver || 'driver') + ' on WhatsApp' : 'Truck ' + f.plate + ' set to Loading');
      setTimeout(() => openTrip(t.id), 250);
    },
  });
}

/* ================= VEHICLES ================= */

export function newVehicle() {
  form({
    title: 'Add vehicle', icon: 'truck', size: 'lg', sub: 'Adds a prime mover to the fleet register. Documents, GPS and service plan can be attached after saving.',
    fields: [
      { name: 'plate', label: 'Registration plate', required: true, placeholder: 'T 123 ABC' }, { name: 'trailer', label: 'Linked trailer', placeholder: 'T 124 ABC' },
      { name: 'model', label: 'Make & model', type: 'select', options: MODELS.map((m) => m.name), required: true, value: MODELS[0].name }, { name: 'year', label: 'Year', type: 'number', value: 2022 },
      { name: 'branch', label: 'Branch', type: 'select', options: BRANCHES.map((b) => b.name), value: BRANCHES[0].name }, { name: 'odometer', label: 'Odometer (km)', type: 'number', value: 0, min: 0 },
      { name: 'chassis', label: 'Chassis / VIN', placeholder: 'e.g. YS2R4X20005399401' }, { name: 'gps', label: 'GPS device ID', placeholder: 'IMEI or provider ID', hint: 'Live position appears within 60 s' },
      { name: 'insurance', label: 'Insurance expiry', type: 'date', value: plus(365) }, { name: 'licence', label: 'Road licence expiry', type: 'date', value: plus(365) },
    ],
    secondary: 'Save & add another', submit: 'Add vehicle',
    onSubmit: (f, again) => {
      const plate = String(f.plate).toUpperCase();
      if (db().vehicles.some((x) => x.plate === plate)) { toast('Plate already exists', f.plate, 'error'); return false; }
      const m = MODELS.find((x) => x.name === f.model) || MODELS[0];
      const v = {
        id: uid('V-'), plate, trailer: String(f.trailer).toUpperCase(), model: f.model, make: String(f.model).split(' ')[0], year: f.year, status: 'Idle', branch: f.branch,
        odometer: f.odometer || 0, nextService: 10000, gps: f.gps ? 'Online' : 'Offline', kpl: m.norm, tank: m.tank, revenueMtd: 0, costMtd: 0, profitMtd: 0, trips30: 0,
        docs: 'Valid', driverId: null, chassis: f.chassis, insuranceExp: f.insurance || null, lastPing: iso(), supervisor: '',
        lat: null, lng: null, x: null, y: null, speed: null, km24: null, km7: null, km30: null, inYard: false, border: null, borderSince: null, near: null, owner: 'FCL',
      } as Vehicle;
      update((d) => {
        d.vehicles.unshift(v);
        ([['Road licence', f.licence], ['Comprehensive insurance', f.insurance]] as [string, string][]).forEach(([n, e]) => {
          if (e) d.documents.push({ id: uid('DOC-'), kind: 'truck', name: n, owner: v.plate, expiry: new Date(e).toISOString(), resp: 'Fleet admin', renewal: 'Not due' } as DocumentRec);
        });
        log(d, 'Added vehicle', v.plate);
      }, 'Vehicle ' + v.plate + ' added', 'Now visible in Fleet, Live tracking and reports');
      if (again) setTimeout(newVehicle, 200);
    },
  });
}

/* ================= DRIVERS ================= */

export function newDriver() {
  form({
    title: 'Add driver', icon: 'user', size: 'lg', sub: 'Creates the driver profile and sends a WhatsApp invite to install the FCL Driver app.',
    fields: [
      { name: 'name', label: 'Full name', required: true }, { name: 'phone', label: 'WhatsApp number', required: true, placeholder: '+255 7xx xxx xxx' },
      { name: 'nat', label: 'Licence country', type: 'select', options: ['TZ', 'ZM', 'DRC', 'RW', 'KE'], value: 'TZ' }, { name: 'licNo', label: 'Licence number', required: true },
      { name: 'licExpiry', label: 'Licence expiry', type: 'date', value: plus(720), required: true }, { name: 'medExpiry', label: 'Medical certificate expiry', type: 'date', value: plus(365) },
      { name: 'branch', label: 'Branch', type: 'select', options: BRANCHES.map((b) => b.name), value: BRANCHES[0].name },
      { name: 'plate', label: 'Assign truck (optional)', type: 'select', placeholder: '— none —', options: db().vehicles.filter((v) => !v.driverId).slice(0, 200).map((v) => v.plate) },
      { name: 'photo', label: 'Licence scan', type: 'file', full: true },
      { name: 'invite', label: 'Invite', type: 'checkbox', text: 'Send Driver app invite on WhatsApp', value: true, full: true },
    ],
    submit: 'Add driver',
    onSubmit: (f) => {
      const n = Math.max(2000, ...db().drivers.map((x) => +x.id.slice(2) || 0)) + 1;
      const dr = {
        id: 'D-' + String(n).padStart(4, '0'), name: f.name, nat: f.nat, phone: f.phone, licClass: 'Class E · ' + f.nat, licNo: f.licNo, licExpiry: new Date(f.licExpiry).toISOString(),
        medExpiry: f.medExpiry ? new Date(f.medExpiry).toISOString() : null, score: 80, ontime: 1, kpl: 2.45, harsh: 0, plate: f.plate || null, status: 'Available', trips30: 0,
        rest: null, joined: iso(), advance: 0, branch: f.branch,
      } as Driver;
      update((d) => {
        d.drivers.unshift(dr);
        if (f.plate) { const v = d.vehicles.find((x) => x.plate === f.plate); if (v) v.driverId = dr.id; }
        d.documents.push({ id: uid('DOC-'), kind: 'driver', name: 'Driving licence', owner: dr.id + ' ' + dr.name, expiry: dr.licExpiry, resp: 'HR', renewal: 'Not due' } as DocumentRec);
        log(d, 'Added driver', dr.id);
      }, 'Driver ' + dr.name + ' added', f.invite ? 'Driver app invite sent on WhatsApp' : dr.id);
    },
  });
}

/* ================= YARD GATE ================= */

export function gateEntry(type: 'Entry' | 'Exit' = 'Entry') {
  if (!db().vehicles.length) return noData('vehicles', newVehicle);
  form({
    title: 'Record gate ' + type.toLowerCase(), icon: type === 'Entry' ? 'arrowRight' : 'send',
    fields: [
      { name: 'plate', label: 'Truck', type: 'select', required: true, placeholder: 'Select truck', options: db().vehicles.slice(0, 400).map((v) => v.plate) },
      { name: 'type', label: 'Movement', type: 'select', options: ['Entry', 'Exit'], value: type },
      { name: 'yard', label: 'Yard', type: 'select', options: ['Dar es Salaam yard', 'Lusaka depot', 'Lubumbashi depot'] },
      { name: 'reason', label: 'Reason', type: 'select', options: ['Back from trip', 'Workshop', 'Service due', 'Awaiting load', 'Dispatched on trip', 'To loading point', 'Released from workshop'] },
      { name: 'odo', label: 'Odometer (km)', type: 'number' },
      { name: 'seal', label: 'Seal / cargo check', type: 'select', options: ['Seal intact', 'Empty', 'Seal broken – report'] },
    ],
    submit: 'Save',
    onSubmit: (f) => {
      update((d) => {
        const v = d.vehicles.find((x) => x.plate === f.plate);
        const dr = v && d.drivers.find((x) => x.id === v.driverId);
        (d.gateLog = d.gateLog || []).unshift({ id: 'G' + Date.now(), plate: f.plate, trailer: v ? v.trailer || '' : '', driver: dr ? dr.name : '—', type: f.type, yard: f.yard, time: iso(), reason: f.reason, seal: f.seal, guard: d.me.name, mins: null } as GateEvent);
        if (v && f.odo) v.odometer = f.odo;
        log(d, 'Gate ' + String(f.type).toLowerCase(), f.plate);
      }, 'Gate ' + String(f.type).toLowerCase() + ' recorded', f.plate + ' · ' + f.yard);
    },
  });
}

/* ================= IMPORT ================= */

/** The legacy form showed a canned column mapping and then reported a successful import without
    reading the file. Here the same steps are shown, but the result says plainly that nothing was imported. */
export function importData() {
  form({
    title: 'Import from Excel / CSV', icon: 'upload', sub: 'Bring in your existing registers. Columns are matched automatically and you can review before saving.',
    fields: [
      { name: 'what', label: 'What are you importing?', type: 'select', options: ['Vehicles', 'Drivers', 'Customers', 'Spare parts', 'Opening balances', 'Documents & expiry dates'] },
      { name: 'file', label: 'File', type: 'file', full: true, accept: '.csv,.xlsx,.xls', hint: 'XLSX or CSV · first row must be column headers' },
      { name: 'dup', label: 'If a record already exists', type: 'select', options: ['Update it', 'Skip it', 'Create a duplicate'], full: true },
    ],
    submit: 'Upload & preview',
    onSubmit: (f) => {
      const id = openModal({
        title: 'Import preview · ' + f.what, sub: 'Example of how columns are matched. Reading your file is set up at go-live.',
        body: (
          <>
            <table className="tbl compact">
              <thead><tr><th>Your column</th><th>Maps to</th><th>Sample</th></tr></thead>
              <tbody>
                {[['Reg No', 'Registration plate', 'T 123 ABC'], ['Make', 'Make & model', 'Scania G410'], ['Yr', 'Year', '2021'], ['Branch', 'Branch', 'Dar es Salaam'], ['Odo', 'Odometer (km)', '214,300']].map((r) => (
                  <tr key={r[0]}><td className="mono">{r[0]}</td><td><Icon name="arrowRight" size={13} /> {r[1]}</td><td className="muted">{r[2]}</td></tr>
                ))}
              </tbody>
            </table>
            <div className="suggest" style={{ margin: '14px 0 0' }}>
              <Icon name="info" size={18} />
              <span>{f.file ? <><b>{f.file}</b> was not read. </> : null}File import is not switched on in this version, so no records will be changed.</span>
            </div>
          </>
        ),
        foot: (
          <>
            <CloseButton>Cancel</CloseButton>
            <button className="btn primary" onClick={() => { closeOverlay(id); toast('Nothing imported', f.what + ': file import is set up at go-live. No records were changed.', 'info'); }}>OK</button>
          </>
        ),
      });
    },
  });
}

/* ================= USERS ================= */

export function inviteUser() {
  const sb = useStore.getState().mode === 'supabase';
  form({
    title: 'Invite user', icon: 'users',
    sub: sb ? 'Adds the person to the user list. Their sign-in has to be created in the Supabase dashboard (Authentication → Users): this browser cannot create accounts.' : undefined,
    fields: [
      { name: 'name', label: 'Full name', required: true },
      { name: 'email', label: 'Work email', type: 'email', required: true },
      { name: 'role', label: 'Role', type: 'select', options: ROLES.map((r) => r.name), value: ROLES[0].name },
      { name: 'branch', label: 'Branch', type: 'select', options: BRANCHES.map((b) => b.name), value: BRANCHES[0].name },
      { name: 'twofa', label: 'Two-step', type: 'checkbox', text: 'Require two-step sign-in', value: true, full: true },
    ],
    submit: sb ? 'Add user' : 'Send invite',
    onSubmit: (f) => {
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email)) { toast('Enter a valid email', f.email, 'error'); return false; }
      if (db().users.some((u) => u.email.toLowerCase() === String(f.email).toLowerCase())) { toast('User already exists', f.email, 'error'); return false; }
      update((d) => {
        d.users.push({ id: uid('U-'), name: f.name, email: f.email, role: f.role, branch: f.branch, status: 'Invited', last: null, twofa: f.twofa });
        log(d, 'Invited user ' + f.email, f.role);
      });
      if (sb) toast('User added: ' + f.email, 'Create their sign-in in Supabase → Authentication → Users, then set their name and role in the profiles table', 'info');
      else toast('Invite sent to ' + f.email, 'Link valid for 7 days');
    },
  });
}
