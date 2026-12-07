/* Data table with search, filter chips, sorting, paging, row selection with bulk actions, row menu
   and CSV export. Port of the legacy UI.table. Its state (search, sort, page, filter) is kept in the
   store by table id, so it survives navigation and other views can preset it (e.g. a donut slice
   on the dashboard opens Fleet filtered to that status). */
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { MouseEvent, ReactNode } from 'react';
import { num } from '../../lib/format';
import { download, toCsv } from '../../lib/download';
import { defaultTable, setTable, useStore } from '../../store/store';
import { openMenu, type MenuItem } from '../overlays/overlayStore';
import { toast } from '../overlays/toast';
import { Icon, type IconName } from './Icon';
import { Card, Chips, Empty } from './index';

export interface Column<T> {
  key: string;
  label?: string;
  render?: (r: T) => ReactNode;
  /** Value to sort by when it differs from r[key]. */
  sortVal?: (r: T) => number | string | null | undefined;
  /** false: not sortable. */
  sort?: boolean;
  align?: 'right';
  cls?: string;
  width?: string;
  /** CSV value; false leaves the column out of the export. */
  csv?: ((r: T) => unknown) | false;
}

export interface TableProps<T> {
  id: string;
  rows: T[];
  columns: Column<T>[];
  search?: (keyof T | ((r: T) => unknown))[];
  searchPlaceholder?: string;
  filter?: { options: { id: string; label: string }[]; fn: (r: T, f: string) => boolean };
  pageSize?: number;
  noPaging?: boolean;
  onRow?: (r: T) => void;
  rowMenu?: (r: T) => MenuItem[];
  bulk?: { label: string; icon?: IconName; on: (ids: string[]) => void }[];
  empty?: { icon?: IconName; title?: string; text?: string; actions?: ReactNode };
  toolbar?: ReactNode;
  /** false: hide search / filter / export bar. */
  tools?: boolean;
  exportable?: boolean;
  exportName?: string;
  compact?: boolean;
  footNote?: ReactNode;
  defaultSort?: string;
  defaultDir?: 'asc' | 'desc';
  idKey?: string;
}

export function DataTable<T extends Record<string, any>>(cfg: TableProps<T>) {
  const st = useStore((s) => s.tables[cfg.id]) || defaultTable({ sort: cfg.defaultSort || null, dir: cfg.defaultDir || 'asc' });
  const put = (patch: Partial<typeof st>) => setTable(cfg.id, { ...st, ...patch });
  const idKey = cfg.idKey || 'id';

  let rows = cfg.rows.slice();
  if (cfg.filter && st.filter !== 'all') rows = rows.filter((r) => cfg.filter!.fn(r, st.filter));
  if (st.q && cfg.search) {
    const q = st.q.toLowerCase();
    rows = rows.filter((r) => cfg.search!.some((k) => String((typeof k === 'function' ? k(r) : r[k as string]) ?? '').toLowerCase().includes(q)));
  }
  if (st.sort) {
    const col = cfg.columns.find((c) => c.key === st.sort);
    const get = col?.sortVal || ((r: T) => r[st.sort!]);
    rows.sort((a, b) => {
      const x = get(a), y = get(b);
      const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''), undefined, { numeric: true });
      return st.dir === 'asc' ? r : -r;
    });
  }
  const total = rows.length;
  const ps = cfg.pageSize || 10;
  const pages = Math.max(1, Math.ceil(total / ps));
  const page = Math.min(st.page, pages);
  const view = cfg.noPaging ? rows : rows.slice((page - 1) * ps, page * ps);
  const sel = new Set(st.sel);
  const allSel = view.length > 0 && view.every((r) => sel.has(r[idKey]));

  const exportCsv = () => {
    download((cfg.exportName || cfg.id) + '.csv', toCsv(rows, cfg.columns.filter((c) => c.label && c.csv !== false).map((c) => ({ key: c.key, label: c.label!, csv: c.csv }))));
    toast('Export ready', total + ' rows downloaded as CSV', 'success');
  };
  const toggleSel = (id: string) => { const s = new Set(sel); if (s.has(id)) s.delete(id); else s.add(id); put({ sel: [...s] }); };
  const rowClick = (r: T) => (e: MouseEvent) => {
    if ((e.target as Element).closest('.cb,.act,button,a,input')) return;
    cfg.onRow!(r);
  };

  const tools = cfg.tools === false ? null : (
    <div className="tbl-tools">
      <div className="row wrap" style={{ gap: 10 }}>
        {cfg.search ? (
          <div className="input-icon">
            <Icon name="search" size={16} />
            <input className="input sm" placeholder={cfg.searchPlaceholder || 'Search…'} value={st.q} onChange={(e) => put({ q: e.target.value, page: 1 })} aria-label="Search" />
          </div>
        ) : null}
        {cfg.filter ? (
          <Chips
            items={cfg.filter.options.map((o) => ({ ...o, count: o.id === 'all' ? cfg.rows.length : cfg.rows.filter((r) => cfg.filter!.fn(r, o.id)).length }))}
            active={st.filter}
            onPick={(v) => put({ filter: v, page: 1 })}
          />
        ) : null}
      </div>
      <div className="row">
        {cfg.toolbar}
        {cfg.exportable !== false ? <button className="btn sm" onClick={exportCsv}><Icon name="download" size={15} /><span>Export</span></button> : null}
      </div>
    </div>
  );

  const bulk = cfg.bulk && sel.size ? (
    <div className="bulk-bar">
      <span>{sel.size} selected</span>
      {cfg.bulk.map((b) => (
        <button key={b.label} className="btn" onClick={() => { b.on([...sel]); put({ sel: [] }); }}>
          {b.icon ? <Icon name={b.icon} size={14} /> : null}{b.label}
        </button>
      ))}
      <span className="grow" />
      <button className="btn" onClick={() => put({ sel: [] })}>Clear</button>
    </div>
  ) : null;

  if (!cfg.rows.length) return <>{tools}{bulk}<Empty {...(cfg.empty || {})} /></>;
  if (!total)
    return (
      <>
        {tools}{bulk}
        <Empty icon="search" title="No matching records" text="Try a different search or clear the filters." sm actions={<button className="btn sm" onClick={() => put({ q: '', filter: 'all' })}>Clear filters</button>} />
      </>
    );

  const pageBtns: ReactNode[] = [];
  for (let n = 1; n <= pages; n++) {
    if (n === 1 || n === pages || Math.abs(n - page) <= 1) pageBtns.push(<button key={n} className={n === page ? 'active' : ''} onClick={() => put({ page: n })}>{n}</button>);
    else if (pageBtns[pageBtns.length - 1] !== '…') pageBtns.push('…');
  }

  return (
    <>
      {tools}
      {bulk}
      <div className="tbl-wrap">
        <table className={'tbl ' + (cfg.compact ? 'compact' : '')}>
          <thead>
            <tr>
              {cfg.bulk ? (
                <th className="cb">
                  <input type="checkbox" aria-label="Select all" checked={allSel} onChange={() => { const s = new Set(sel); view.forEach((r) => (allSel ? s.delete(r[idKey]) : s.add(r[idKey]))); put({ sel: [...s] }); }} />
                </th>
              ) : null}
              {cfg.columns.map((c) => {
                const sortable = c.sort !== false && !!c.label;
                const sorted = st.sort === c.key;
                return (
                  <th key={c.key} className={(sortable ? 'sortable ' : '') + (sorted ? 'sorted ' : '') + (c.align === 'right' ? 'right' : '')} style={c.width ? { width: c.width } : undefined}
                    onClick={sortable ? () => (sorted ? put({ dir: st.dir === 'asc' ? 'desc' : 'asc' }) : put({ sort: c.key, dir: c.align === 'right' ? 'desc' : 'asc' })) : undefined}>
                    {c.label || ''}
                    {sortable ? <Icon name={sorted ? (st.dir === 'asc' ? 'arrowUp' : 'arrowDown') : 'sort'} size={12} className="sort-ic" /> : null}
                  </th>
                );
              })}
              {cfg.rowMenu ? <th className="act" /> : null}
            </tr>
          </thead>
          <tbody>
            {view.map((r, i) => {
              const id = r[idKey];
              const isSel = sel.has(id);
              return (
                <tr key={id ?? i} className={(cfg.onRow ? 'clickable ' : '') + (isSel ? 'selected' : '')} onClick={cfg.onRow ? rowClick(r) : undefined}>
                  {cfg.bulk ? <td className="cb"><input type="checkbox" aria-label="Select row" checked={isSel} onChange={() => toggleSel(id)} /></td> : null}
                  {cfg.columns.map((c) => (
                    <td key={c.key} className={(c.align === 'right' ? 'right num ' : '') + (c.cls || '')}>{c.render ? c.render(r) : (r[c.key] as ReactNode)}</td>
                  ))}
                  {cfg.rowMenu ? (
                    <td className="act">
                      <button className="icon-btn" style={{ width: 32, height: 32 }} aria-label="Row actions" onClick={(e) => openMenu(e.currentTarget, cfg.rowMenu!(r))}><Icon name="more" size={16} /></button>
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {cfg.noPaging || total <= ps ? (
        cfg.footNote ? <div className="tbl-foot"><span>{cfg.footNote}</span></div> : null
      ) : (
        <div className="tbl-foot">
          <span>Showing {(page - 1) * ps + 1}–{Math.min(total, page * ps)} of {num(total)}</span>
          <div className="pager">
            <button disabled={page === 1} aria-label="Previous" onClick={() => put({ page: page - 1 })}><Icon name="chevronLeft" size={14} /></button>
            {pageBtns.map((b, i) => (b === '…' ? <span key={'e' + i} className="faint">…</span> : b))}
            <button disabled={page === pages} aria-label="Next" onClick={() => put({ page: page + 1 })}><Icon name="chevronRight" size={14} /></button>
          </div>
        </div>
      )}
    </>
  );
}

/** A table inside a card with a title row. */
export function TableCard<T extends Record<string, any>>({ title, sub, actions, ...cfg }: TableProps<T> & { title?: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <Card title={title} sub={sub} actions={actions} cls="flush" raw>
      <div style={title ? { marginTop: 14, borderTop: '1px solid var(--border)' } : undefined}>
        <DataTable {...cfg} />
      </div>
    </Card>
  );
}
