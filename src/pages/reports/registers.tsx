/* Standard registers straight from FCL's export, as CSV or as a branded Excel workbook.
   Port of the legacy X.registers (pages-fcl.js) and the xlsx branch of its csvDl. */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { Icon, type IconName } from '../../components/ui';
import { toast } from '../../components/overlays/toast';
import { csvDownload } from '../../actions/common';
import type { CsvCol } from '../../lib/download';
import type { Db, FclRaw } from '../../data/types';
import { date } from '../../lib/format';
import { ACTIVE } from '../../lib/trips';
import { xlsx } from '../../lib/xlsx';

export interface Register { title: string; desc: string; icon: IconName; mod: string; file: string; rows: any[]; cols: CsvCol<any>[] }

export function registers(db: Db): Register[] {
  return [
    { title: 'Transit report', desc: 'Every active truck with leg, status, location, trip day and remarks', icon: 'navigation', mod: 'Operations', file: 'transit-report.csv', rows: db.trips.filter((t) => ACTIVE.includes(t.status)),
      cols: [{ key: 'plate', label: 'Truck' }, { key: 'direction', label: 'Leg' }, { key: 'customer', label: 'Client' }, { key: 'cargo', label: 'Cargo' }, { key: 'near', label: 'Near' }, { key: 'tstatus', label: 'Status' }, { key: 'day', label: 'Trip day' }, { key: 'health', label: 'Health' }, { key: 'why', label: 'Remarks' }] },
    { title: 'Trip P&L register', desc: 'Revenue, cost and core profit per trip from Finance', icon: 'dollar', mod: 'Finance', file: 'trip-pl.csv', rows: db.trips.filter((t) => t.fin),
      cols: [{ key: 'id', label: 'Trip' }, { key: 'plate', label: 'Truck' }, { key: 'customer', label: 'Client' }, { key: 'created', label: 'Start' }, { key: 'delivered', label: 'End' }, { key: 'day', label: 'Days' }, { key: 'revenue', label: 'Revenue' }, { key: 'profit', label: 'Core profit' }, { key: 'ppd', label: 'Profit per day' }] },
    { title: 'Breakdown register', desc: 'Breakdown episodes, location, downtime and how they closed', icon: 'alert', mod: 'Workshop', file: 'breakdowns.csv', rows: db.breakdowns || [],
      cols: [{ key: 'id', label: 'ID' }, { key: 'plate', label: 'Truck' }, { key: 'reason', label: 'Reason' }, { key: 'location', label: 'Location' }, { key: 'reported', label: 'Reported' }, { key: 'resolved', label: 'Resolved' }, { key: 'downH', label: 'Downtime h' }, { key: 'status', label: 'Status' }] },
    { title: 'Fines & penalties', desc: 'Fines tracker with type, location, amounts and days lost', icon: 'flag', mod: 'Compliance', file: 'fines.csv', rows: db.incidents,
      cols: [{ key: 'date', label: 'Date' }, { key: 'plate', label: 'Truck' }, { key: 'type', label: 'Type' }, { key: 'title', label: 'Detail' }, { key: 'native', label: 'Amount' }, { key: 'cur', label: 'Currency' }, { key: 'amount', label: 'USD' }, { key: 'status', label: 'Status' }] },
    { title: 'Insurance register', desc: 'Cover, insurer, cover note and expiry for all ' + db.documents.length + ' assets', icon: 'shield', mod: 'Compliance', file: 'insurance.csv', rows: db.documents,
      cols: [{ key: 'owner', label: 'Asset' }, { key: 'assetType', label: 'Type' }, { key: 'name', label: 'Cover' }, { key: 'note', label: 'Cover note' }, { key: 'expiry', label: 'Expiry' }] },
    { title: 'GPS distance by truck', desc: 'Kilometres in the last 24 h, 7 and 30 days, from Trakzee', icon: 'gauge', mod: 'Fleet', file: 'gps-distance.csv', rows: db.vehicles,
      cols: [{ key: 'plate', label: 'Truck' }, { key: 'km24', label: 'km 24h' }, { key: 'km7', label: 'km 7d' }, { key: 'km30', label: 'km 30d' }, { key: 'lastPing', label: 'Last fix (UTC)' }] },
    { title: 'Driver list (GPS)', desc: 'Driver names seen on Trakzee with last truck and activity', icon: 'users', mod: 'Drivers', file: 'drivers-gps.csv', rows: db.drivers,
      cols: [{ key: 'name', label: 'Driver' }, { key: 'plate', label: 'Current truck' }, { key: 'lastTruck', label: 'Last truck' }, { key: 'lastSeen', label: 'Last seen (UTC)' }, { key: 'daysDriven', label: 'Days driven 90d' }] },
    { title: 'Yard gate log', desc: 'HQ yard entries and exits from the GPS geofence', icon: 'building', mod: 'Operations', file: 'gate-log.csv', rows: db.gateLog || [],
      cols: [{ key: 'time', label: 'Time (UTC)' }, { key: 'plate', label: 'Truck' }, { key: 'type', label: 'Movement' }, { key: 'mins', label: 'Duration (min)' }] },
  ];
}

const cellOf = (r: any, c: CsvCol<any>) => { const v = typeof c.csv === 'function' ? c.csv(r) : c.key ? r[c.key] : ''; return v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : (v as string | number); };

/** The register as a one-sheet branded workbook (legacy csvDl with X.regFmt = 'xlsx'). */
export function registerXlsx(F: FclRaw, r: Register) {
  const file = r.title + ' - ' + date(F.meta.snapshot) + '.xlsx';
  xlsx(file, [{
    name: r.title.slice(0, 31), title: r.title.toUpperCase(), sub: "From FCL's fcl-ops export of " + date(F.meta.snapshot),
    cols: [{ label: 'S/No.', width: 6 }].concat(r.cols.map((c) => ({ label: c.label, width: Math.min(34, Math.max(10, String(c.label).length + 4)), align: /name|detail|reason|location|cover|client|driver|cargo|remark|near/i.test(c.label) ? 'left' as const : null })) as any),
    rows: r.rows.map((row, i) => [i + 1 as string | number].concat(r.cols.map((c) => cellOf(row, c)))),
    note: 'Source: FCL fcl-ops export · generated by FCL Fleet',
  }]);
  toast('Excel report downloaded', file + ' · ' + r.rows.length + ' rows');
}

export const registerCsv = (r: Register) => csvDownload(r.file, r.rows, r.cols);

/** One card per register. `excel` adds the Excel button (Reports page with GPS history). */
export function RegisterGrid({ db, F, excel }: { db: Db; F: FclRaw; excel: boolean }) {
  return (
    <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(300px,1fr))' }}>
      {registers(db).map((r) => (
        <div key={r.title} className="int-card">
          <div className="row" style={{ gap: 12 }}>
            <span className="kpi-ic tone-brand" style={{ width: 40, height: 40 }}><Icon name={r.icon} size={18} /></span>
            <div><div className="strong">{r.title}</div><div className="small muted">{r.mod}</div></div>
          </div>
          <div className="small" style={{ color: 'var(--text-2)', lineHeight: 1.5, flex: 1 }}>{r.desc}</div>
          <div className="row" style={{ gap: excel ? 8 : 6 }}>
            {excel ? (
              <>
                <button className="btn sm primary" onClick={() => registerXlsx(F, r)}><Icon name="download" size={14} /><span>Excel</span></button>
                <button className="btn sm" onClick={() => registerCsv(r)}>CSV</button>
              </>
            ) : (
              <button className="btn sm primary" onClick={() => registerCsv(r)}><Icon name="download" size={14} />Download CSV</button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
