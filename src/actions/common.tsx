/* App-wide actions: data sources modal, notifications, exports. */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { Badge, Card, Empty, Icon } from '../components/ui';
import { DataTable } from '../components/ui/DataTable';
import { closeAll, closeFloating, openModal, openPopover } from '../components/overlays/overlayStore';
import { toast } from '../components/overlays/toast';
import { CloseButton } from '../components/overlays/Overlays';
import { download, toCsv, type CsvCol } from '../lib/download';
import { ago, date } from '../lib/format';
import { go } from '../app/nav';
import { update, useStore } from '../store/store';
import type { Notification } from '../data/types';

/** Downloads rows as CSV and confirms with a toast. */
export function csvDownload<T>(name: string, rows: T[], cols: CsvCol<T>[]) {
  download(name, toCsv(rows, cols));
  toast('Downloaded ' + name, rows.length + ' rows');
}

/* ---------- data sources & gaps (FCL) ---------- */
function DataSourcesBody() {
  const F = useStore((s) => s.F);
  const integrations = useStore((s) => s.db.integrations);
  if (!F) return null;
  const m = F.meta;
  return (
    <>
      <div className="grid g-2" style={{ gap: 14 }}>
        <div>
          <Card title="Sources">
            {integrations.filter((i) => i.status !== 'Not connected' && i.status !== 'Ready').map((i) => (
              <div key={i.id} className="list-row">
                <span className="int-logo" style={{ width: 28, height: 28, fontSize: 9, borderRadius: 7, background: i.color }}>{i.logo}</span>
                <div className="grow"><div className="strong small">{i.name}</div><div className="xs muted">{i.stat}</div></div>
                <Badge>{i.status}</Badge>
              </div>
            ))}
          </Card>
        </div>
        <div>
          <Card title="Master data still needed" sub="Transport team fills master-data-template.xlsx">
            <div className="gap-list">
              {m.gaps.map((g) => (
                <div key={g} className="list-row"><Icon name="alert" size={15} style={{ color: 'var(--amber)' }} /><span className="grow small">{g}</span></div>
              ))}
            </div>
          </Card>
        </div>
      </div>
      <div style={{ marginTop: 14 }}>
        <Card title="Known data-quality points">
          {m.quality.map((q) => <div key={q} className="list-row"><Icon name="info" size={15} /><span className="small">{q}</span></div>)}
          <div className="small muted" style={{ marginTop: 8 }}>{m.currencyNote}</div>
        </Card>
      </div>
    </>
  );
}

export function openDataSources() {
  const F = useStore.getState().F;
  if (!F) {
    toast('No FCL data loaded', 'This workspace has no fcl-ops snapshot', 'info');
    return;
  }
  openModal({
    title: 'FCL data sources & gaps', size: 'lg', sub: F.meta.company + ' · fcl-ops export of ' + date(F.meta.snapshot, true),
    body: <DataSourcesBody />,
    foot: (
      <>
        <CloseButton />
        <button className="btn primary" onClick={() => { closeAll(); go('integrations'); }}><Icon name="plug" size={15} />Open integrations</button>
      </>
    ),
  });
}

/* ---------- notifications ---------- */
export const MODULE_ICON: Record<string, [string, string]> = {
  fuel: ['fuel', 'brand'], trips: ['route', 'blue'], gps: ['navigation', 'blue'], drivers: ['user', 'purple'], stock: ['box', 'amber'], workshop: ['wrench', 'amber'],
  finance: ['dollar', 'red'], compliance: ['shield', 'red'], ai: ['sparkles', 'brand'],
};

const readOne = (n: Notification) => update((d) => { const x = d.notifications.find((y) => y.id === n.id); if (x) x.read = true; });
const readAll = () => update((d) => { d.notifications.forEach((n) => { n.read = true; }); }, 'All notifications marked as read');

function NotifRow({ n, onOpen }: { n: Notification; onOpen: () => void }) {
  const m = MODULE_ICON[n.mod] || ['bell', 'gray'];
  return (
    <div className={'notif ' + (n.read ? '' : 'unread')} role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => e.key === 'Enter' && onOpen()}>
      <span className={'kpi-ic tone-' + m[1]}><Icon name={m[0]} size={15} /></span>
      <div className="grow">
        <div className="strong" style={{ fontSize: 13.5 }}>{n.title}</div>
        <div className="small muted" style={{ marginTop: 2, lineHeight: 1.45 }}>{n.text}</div>
        <div className="xs faint" style={{ marginTop: 4 }}>{ago(n.time)}</div>
      </div>
      {n.read ? null : <span className="n-dot" />}
    </div>
  );
}

function NotifsBody() {
  const all = useStore((s) => s.db.notifications);
  const unread = all.filter((n) => !n.read).length;
  const list = all.slice(0, 12);
  return (
    <>
      <div className="pop-head">
        <div><div className="strong">Notifications</div><div className="small muted">{unread} unread</div></div>
        <button className="btn sm ghost" onClick={() => { readAll(); closeFloating(); }}><Icon name="check" size={14} />Mark all read</button>
      </div>
      <div style={{ maxHeight: 440, overflowY: 'auto' }}>
        {list.length ? list.map((n) => <NotifRow key={n.id} n={n} onOpen={() => { readOne(n); closeFloating(); go(n.route); }} />) : <Empty icon="bell" title="You are all caught up" sm />}
      </div>
      <div className="card-foot">
        <button className="btn sm ghost" onClick={() => { closeFloating(); go('settings'); }}><Icon name="settings" size={14} />Notification settings</button>
        <button className="btn sm" onClick={() => { closeFloating(); openAllNotifs(); }}>View all</button>
      </div>
    </>
  );
}

export const openNotifs = (anchor: HTMLElement) => openPopover(anchor, <NotifsBody />, 420);

function AllNotifs() {
  const rows = useStore((s) => s.db.notifications);
  return (
    <DataTable id="notifs-all" rows={rows} pageSize={8} search={['title', 'text', 'mod']} exportable={false}
      columns={[
        { key: 'title', label: 'Alert', render: (n) => <><div className="cell-main">{n.title}</div><div className="cell-sub">{n.text}</div></> },
        { key: 'mod', label: 'Module', render: (n) => <Badge tone="gray" nodot>{n.mod.toUpperCase()}</Badge> },
        { key: 'time', label: 'When', render: (n) => <span className="muted nowrap">{ago(n.time)}</span> },
      ]} />
  );
}
export const openAllNotifs = () => openModal({ title: 'All notifications', size: 'lg', body: <AllNotifs /> });

/** For actions whose React version is not built yet: says so instead of pretending. */
export type AnyRec = Record<string, any>;
