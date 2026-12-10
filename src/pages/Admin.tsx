/* Users & access: users, user activity, roles & permission matrix, approval rules, audit trail.
   Port of App.pages.admin (pages-gov.js) and X.userActivity (pages-fcl.js). */
import type { CSSProperties } from 'react';
import type { MenuItem } from '../components/overlays/overlayStore';
import { Avatar, Badge, Btn, Card, Icon, Kpis, PageHead, Person, SrcNote, Tabs } from '../components/ui';
import { TableCard } from '../components/ui/DataTable';
import { toast } from '../components/overlays/toast';
import { BRANCHES, MODULES, ROLES } from '../data/reference';
import { confirm } from '../components/overlays/Overlays';
import type { AppUser, ChatUser } from '../data/types';
import { ago, avColor, date, num, sum, uid } from '../lib/format';
import { download, toCsv } from '../lib/download';
import { log, setUi, update, useStore } from '../store/store';
import { inviteUser } from '../actions/admin';
import { createLogin, isHead, loginName, removeLogin, resetLoginPassword } from '../actions/logins';
import { Sw, form } from './admin/shared';

/** Permission levels, strongest first; clicking a cell cycles through them. */
const PL: Record<string, [string, string, CSSProperties?]> = {
  A: ['Approve', 'tone-gray', { background: '#101828', color: '#fff' }], E: ['Edit', 'tone-brand'], V: ['View', 'tone-blue'], O: ['Own records', 'tone-green'], N: ['No access', ''],
};
interface Role { name: string; perms: string }
/** Roles live in page state for the visit, as in the legacy app (they were never saved there either). */
const roles = (): Role[] => useStore.getState().ui.admRoles || ROLES.map((r) => ({ name: r.name, perms: r.perms }));
const useRoles = (): Role[] => useStore((s) => s.ui.admRoles) || roles();

const hm = (m: number | null | undefined) => (m ? Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' min' : '—');

function changeRole(u: AppUser) {
  form({
    title: 'Change role · ' + u.name, icon: 'lock',
    fields: [
      { name: 'role', label: 'Role', type: 'select', options: roles().map((r) => r.name), value: u.role },
      { name: 'branch', label: 'Branch', type: 'select', options: [...BRANCHES.map((b) => b.name), '—'], value: u.branch },
    ],
    submit: 'Save',
    onSubmit: (x) => update((d) => { const y = d.users.find((k) => k.id === u.id); if (y) { y.role = x.role; y.branch = x.branch; } log(d, 'Changed role to ' + x.role, u.email); }, 'Role updated', u.name + ' → ' + x.role),
  });
}

function userMenu(u: AppUser, sb: boolean): MenuItem[] {
  if (sb && isHead()) return [
    { label: 'Change role', icon: 'edit', on: () => changeRole(u) },
    { label: 'Reset password', icon: 'key', on: () => resetLoginPassword(u) },
    '-',
    { label: 'Remove login', icon: 'xCircle', danger: true, on: () => removeLogin(u) },
  ];
  const later = (what: string) => () => toast(what + ' is not available yet', sb ? 'Do this in the Supabase dashboard under Authentication → Users' : 'Account management comes with hosted sign-in at go-live', 'info');
  return [
    { label: 'Change role', icon: 'edit', on: () => changeRole(u) },
    u.status === 'Invited'
      ? { label: 'Resend invite', icon: 'send', on: () => toast('Invite resent', u.email) }
      : { label: 'Reset password', icon: 'key', on: later('Password reset') },
    { label: 'Reset 2-step sign-in', icon: 'shield', on: later('Resetting 2-step sign-in') },
    { label: 'Sign out of all devices', icon: 'logout', on: later('Ending sessions') },
    '-',
    {
      label: u.status === 'Suspended' ? 'Reactivate' : 'Suspend user', icon: 'xCircle', danger: u.status !== 'Suspended',
      on: () => {
        const st = u.status === 'Suspended' ? 'Active' : 'Suspended';
        update((d) => { const y = d.users.find((k) => k.id === u.id); if (y) y.status = st; log(d, (st === 'Active' ? 'Reactivated' : 'Suspended') + ' user', u.email); },
          u.name + ' ' + st.toLowerCase(), sb && st === 'Suspended' ? 'Their Supabase sign-in still works: disable it under Authentication → Users' : '', 'warn');
      },
    },
  ];
}

function UsersTab() {
  const users = useStore((s) => s.db.users);
  const sb = useStore((s) => s.mode === 'supabase');
  return (
    <>
      {sb ? <div style={{ marginBottom: 12 }}><SrcNote>{isHead() ? <>Create a login with <b>Create login</b>: the person signs in at once with the username and password you set. Use a row's menu to reset a password or remove a login.</> : <>Only an Administrator can create logins. Ask the head to add you.</>}</SrcNote></div> : null}
      <TableCard id="users" rows={users} pageSize={12} search={['name', 'email', 'role', 'branch']}
        columns={[
          { key: 'name', label: 'User', render: (u) => <Person name={u.name} sub={loginName(u.email)} /> },
          { key: 'role', label: 'Role', render: (u) => <Badge tone="gray" nodot>{u.role}</Badge> },
          { key: 'branch', label: 'Branch' },
          { key: 'twofa', label: '2-step', render: (u) => (u.twofa ? <span className="tx-green"><Icon name="checkCircle" size={16} /></span> : <span className="tx-amber" data-tip="Not enabled"><Icon name="alert" size={16} /></span>) },
          { key: 'last', label: 'Last active', render: (u) => (u.last ? <span className="muted">{ago(u.last)}</span> : <span className="faint">Never</span>) },
          { key: 'status', label: 'Status', render: (u) => <Badge>{u.status}</Badge> },
        ]}
        rowMenu={(u) => userMenu(u, sb)} />
    </>
  );
}

function ActivityTab() {
  const us = useStore((s) => s.db.users).filter((u) => u.status === 'Active');
  return (
    <>
      <Kpis items={[
        { label: 'Online now', value: us.filter((u) => u.online).length, icon: 'activity', tone: 'green' },
        { label: 'Signed in today', value: us.filter((u) => u.todayMins > 0 || u.online).length, icon: 'users', tone: 'blue' },
        { label: 'Time on system today', value: hm(sum(us, (u) => u.todayMins)), icon: 'clock', tone: 'purple' },
        { label: 'Hours this week', value: num(sum(us, (u) => u.weekH)) + ' h', icon: 'chart', tone: 'brand' },
      ]} />
      <TableCard id="uact" rows={us} pageSize={12} search={['name', 'role', 'branch']} title="User activity" sub="Who is working in the system and for how long"
        columns={[
          { key: 'name', label: 'User', render: (u) => (
            <div className="row" style={{ gap: 10 }}>
              <Avatar name={u.name} cls="sm" color={avColor(u.name)} />
              <div><div className="cell-main">{u.name} {u.online ? <span className="badge green" style={{ marginLeft: 4 }}>Online</span> : null}</div><div className="cell-sub">{u.role}</div></div>
            </div>
          ) },
          { key: 'branch', label: 'Branch', render: (u) => <span className="small">{u.branch}</span> },
          { key: 'todayMins', label: 'Time today', align: 'right', render: (u) => hm(u.todayMins) },
          { key: 'logins', label: 'Sign-ins today', align: 'right' },
          { key: 'weekH', label: 'Hours this week', align: 'right', render: (u) => (u.weekH || 0) + ' h' },
          { key: 'last', label: 'Last seen', render: (u) => (u.online ? <span className="tx-green strong">Now</span> : u.last ? <span className="muted">{ago(u.last)}</span> : <span className="faint">Never</span>) },
        ]} />
    </>
  );
}

function RolesTab() {
  const rs = useRoles();
  const users = useStore((s) => s.db.users);
  const cycle = (ri: number, mi: number) => {
    const r = rs[ri];
    const k = r.perms[mi] || 'N';
    const order = 'AEVON';
    const nk = order[(order.indexOf(k) + 1) % order.length];
    const next = rs.map((x, i) => (i === ri ? { ...x, perms: x.perms.substring(0, mi) + nk + x.perms.substring(mi + 1) } : x));
    setUi({ admRoles: next });
    update((d) => log(d, 'Changed ' + r.name + ' access to ' + MODULES[mi] + ': ' + PL[nk][0]));
  };
  const newRole = () => form({
    title: 'New role', icon: 'lock',
    fields: [{ name: 'name', label: 'Role name', required: true }, { name: 'copy', label: 'Copy permissions from', type: 'select', options: rs.map((r) => r.name), value: rs[0]?.name }],
    submit: 'Create role',
    onSubmit: (x) => {
      if (rs.some((r) => r.name.toLowerCase() === String(x.name).toLowerCase())) { toast('Role already exists', x.name, 'error'); return false; }
      const src = rs.find((r) => r.name === x.copy) || rs[0];
      setUi({ admRoles: [...rs, { name: x.name, perms: src.perms }] });
      update((d) => log(d, 'Created role', x.name), 'Role created', x.name);
    },
  });
  return (
    <Card title="Permission matrix" sub="Proposed defaults, to be agreed with FCL · click any cell to change · Approve › Edit › View › Own records › No access · changes last for this visit"
      cls="flush" raw actions={<button className="btn sm" onClick={newRole}><Icon name="plus" size={14} />New role</button>}>
      <div className="tbl-wrap" style={{ marginTop: 14, borderTop: '1px solid var(--border)' }}>
        <table className="tbl compact matrix">
          <thead>
            <tr>
              <th>Module</th>
              {rs.map((r) => (
                <th key={r.name} style={{ whiteSpace: 'normal', minWidth: 96 }}>{r.name}
                  <div className="xs faint" style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500 }}>{users.filter((u) => u.role === r.name).length} users</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {MODULES.map((m, mi) => (
              <tr key={m}>
                <td className="strong">{m}</td>
                {rs.map((r, ri) => {
                  const k = r.perms[mi] || 'N';
                  const p = PL[k];
                  return (
                    <td key={r.name}>
                      <button className={'perm ' + p[1]} aria-label={r.name + ' · ' + m + ': ' + p[0]}
                        style={{ border: k === 'N' ? '1px solid var(--border)' : 0, cursor: 'pointer', ...(p[2] || {}), ...(k === 'N' ? { background: 'transparent', color: 'var(--faint)' } : {}) }}
                        onClick={() => cycle(ri, mi)}>{p[0]}</button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function RulesTab() {
  const rules = useStore((s) => s.db.approvals);
  const add = () => form({
    title: 'New approval rule', icon: 'shield',
    fields: [
      { name: 'when', label: 'When', required: true, placeholder: 'e.g. Tyre purchase above $1,500', full: true },
      { name: 'who', label: 'Who approves', type: 'select', options: ['Fleet manager', 'Operations head', 'Accounts', 'MD', 'Fleet manager + MD'] },
    ],
    submit: 'Add rule',
    onSubmit: (x) => update((d) => { d.approvals.push({ when: x.when, who: x.who + ' approves', on: true }); log(d, 'Added approval rule', x.when); }, 'Rule added', x.when),
  });
  return (
    <Card title="Approval rules" sub="Proposed limits, to be agreed with FCL management" actions={<button className="btn sm" onClick={add}><Icon name="plus" size={14} />New rule</button>}>
      {rules.map((r, i) => (
        <div key={i} className="list-row" style={{ gap: 14 }}>
          <span className="kpi-ic tone-brand"><Icon name="shield" size={16} /></span>
          <div className="grow"><div className="strong">{r.when}</div><div className="small muted">{r.who}</div></div>
          <Sw on={r.on} cls="green" label={r.when} onChange={(on) => update((d) => { d.approvals[i].on = on; log(d, (on ? 'Enabled' : 'Disabled') + ' approval rule', r.when); }, 'Rule ' + (on ? 'enabled' : 'disabled'), r.when, 'info')} />
        </div>
      ))}
    </Card>
  );
}

/* ---- WhatsApp access: who may use the WhatsApp assistant (table chat_users, read by server/fleet-chat/auth.ts). ---- */

const CHAT_ROLES: { value: ChatUser['role']; label: string }[] = [
  { value: 'manager', label: 'Manager · everything, including finance' },
  { value: 'ops', label: 'Operations · questions + job cards, LPOs, breakdowns' },
  { value: 'viewer', label: 'Viewer · questions only' },
];
const chatRoleName = (r: string) => (r === 'manager' ? 'Manager' : r === 'viewer' ? 'Viewer' : 'Operations');
const digitsOf = (p: string) => String(p || '').replace(/\D/g, '');
/** Same rule as the server: numbers match on their last 9 digits (0712…, 255712…, +255 712… are one number). */
const sameNumber = (a: string, b: string) => digitsOf(a).slice(-9) === digitsOf(b).slice(-9);
const showNumber = (p: string) => '+' + digitsOf(p);

function chatUserForm(u?: ChatUser) {
  form({
    title: u ? 'Edit WhatsApp access · ' + u.name : 'Add WhatsApp number', icon: 'whatsapp',
    sub: u ? undefined : 'This number can then chat with the FCL WhatsApp assistant. Include the country code.',
    fields: [
      { name: 'name', label: 'Name', required: true, value: u?.name, placeholder: 'Full name' },
      { name: 'phone', label: 'WhatsApp number', required: true, value: u ? showNumber(u.phone) : '', placeholder: '+255 712 345 678', hint: 'With country code: +255… Tanzania, +260… Zambia' },
      { name: 'role', label: 'What they can do', type: 'select', options: CHAT_ROLES, value: u?.role || 'ops', full: true },
    ],
    submit: u ? 'Save' : 'Add number',
    onSubmit: (f) => {
      const phone = digitsOf(f.phone);
      if (phone.length < 10 || phone.length > 15) { toast('Enter the full number with country code', f.phone + ' · e.g. +255 712 345 678', 'error'); return false; }
      const dup = (useStore.getState().db.chatUsers || []).find((x) => x.id !== u?.id && sameNumber(x.phone, phone));
      if (dup) { toast('Number already on the list', showNumber(dup.phone) + ' · ' + dup.name, 'error'); return false; }
      update((d) => {
        const list = (d.chatUsers ||= []);
        const y = u && list.find((k) => k.id === u.id);
        if (y) { y.name = f.name; y.phone = phone; y.role = f.role; log(d, 'Changed WhatsApp access', showNumber(phone) + ' · ' + chatRoleName(f.role)); }
        else {
          list.unshift({ id: uid('WA-'), name: f.name, phone, role: f.role, status: 'Active', added: new Date().toISOString(), addedBy: d.me.name, lastUsed: null });
          log(d, 'Allowed WhatsApp number', showNumber(phone) + ' · ' + chatRoleName(f.role));
        }
      }, u ? 'WhatsApp access updated' : showNumber(phone) + ' can now use the assistant', f.name + ' · ' + chatRoleName(f.role));
    },
  });
}

function chatUserMenu(u: ChatUser): MenuItem[] {
  const blocked = u.status === 'Blocked';
  return [
    { label: 'Edit', icon: 'edit', on: () => chatUserForm(u) },
    { label: blocked ? 'Allow again' : 'Block', icon: blocked ? 'checkCircle' : 'xCircle', on: () => update((d) => {
      const y = d.chatUsers?.find((k) => k.id === u.id);
      if (y) y.status = blocked ? 'Active' : 'Blocked';
      log(d, (blocked ? 'Unblocked' : 'Blocked') + ' WhatsApp number', showNumber(u.phone));
    }, showNumber(u.phone) + (blocked ? ' allowed again' : ' blocked'), u.name, blocked ? 'success' : 'warn') },
    '-',
    { label: 'Remove', icon: 'trash', danger: true, on: () => confirm({
      title: 'Remove ' + u.name + '?', text: showNumber(u.phone) + ' will no longer get answers from the WhatsApp assistant.', danger: true, yes: 'Remove',
      onYes: () => update((d) => { d.chatUsers = (d.chatUsers || []).filter((k) => k.id !== u.id); log(d, 'Removed WhatsApp number', showNumber(u.phone)); }, 'Number removed', showNumber(u.phone), 'warn'),
    }) },
  ];
}

function ChatAccessTab() {
  const rows = useStore((s) => s.db.chatUsers) || [];
  const sb = useStore((s) => s.mode === 'supabase');
  const add = <button className="btn sm primary" onClick={() => chatUserForm()}><Icon name="plus" size={14} />Add number</button>;
  return (
    <>
      <div style={{ marginBottom: 12 }}>
        <SrcNote>{sb
          ? <>Only the numbers below get answers from the FCL WhatsApp assistant. It checks this list on every message, so a change applies straight away.</>
          : <>Demo mode: this list is saved in this browser only, and the WhatsApp assistant cannot read it. Once FCL Fleet is connected to Supabase, the assistant uses this list.</>}</SrcNote>
      </div>
      <TableCard id="chatUsers" rows={rows} pageSize={12} search={['name', 'phone', 'role']} title="WhatsApp access" sub="Who can chat with the FCL assistant, and what they can do" actions={add}
        empty={{ icon: 'whatsapp', title: 'No numbers yet', text: 'Add the WhatsApp numbers of staff who may use the assistant.', actions: add }}
        columns={[
          { key: 'name', label: 'Name', render: (u) => <Person name={u.name} sub={'Added by ' + (u.addedBy || '—')} /> },
          { key: 'phone', label: 'WhatsApp number', render: (u) => <span className="mono">{showNumber(u.phone)}</span> },
          { key: 'role', label: 'Access', render: (u) => <Badge tone={u.role === 'manager' ? 'purple' : u.role === 'viewer' ? 'gray' : 'blue'} nodot>{chatRoleName(u.role)}</Badge> },
          { key: 'status', label: 'Status', render: (u) => <Badge tone={u.status === 'Active' ? 'green' : 'red'}>{u.status === 'Active' ? 'Allowed' : 'Blocked'}</Badge> },
          { key: 'added', label: 'Added', render: (u) => <span className="muted">{date(u.added)}</span> },
          { key: 'lastUsed', label: 'Last message', render: (u) => (u.lastUsed ? <span className="muted">{ago(u.lastUsed)}</span> : <span className="faint">Never</span>) },
        ]}
        rowMenu={chatUserMenu} />
    </>
  );
}

function AuditTab() {
  const audit = useStore((s) => s.db.audit);
  return (
    <TableCard id="audit" title="Audit trail" sub="Every change, who and when · cannot be edited" rows={audit} pageSize={15} search={['user', 'action', 'record', 'device']}
      columns={[
        { key: 'time', label: 'Time', render: (a) => <><div className="nowrap">{date(a.time, true)}</div><div className="cell-sub">{ago(a.time)}</div></> },
        { key: 'user', label: 'User', render: (a) => <span className="strong">{a.user}</span> },
        { key: 'action', label: 'Action' },
        { key: 'record', label: 'Record', render: (a) => <span className="mono">{a.record}</span> },
        { key: 'device', label: 'Device', render: (a) => <span className="muted">{a.device}</span> },
      ]} />
  );
}

export function Admin() {
  const d = useStore((s) => s.db);
  const sbMode = useStore((s) => s.mode === 'supabase');
  const rs = useRoles();
  const tab = useStore((s) => s.ui.admTab) || 'users';
  const exportAudit = () => {
    download('audit-log.csv', toCsv(d.audit, [{ key: 'time', label: 'Time' }, { key: 'user', label: 'User' }, { key: 'action', label: 'Action' }, { key: 'record', label: 'Record' }, { key: 'device', label: 'Device' }]));
    toast('Audit log downloaded');
  };
  return (
    <>
      <PageHead section="System" title="Users & access" sub={d.users.length + ' users · ' + rs.length + ' roles · every change recorded in the audit trail'}
        actions={<><Btn icon="download" onClick={exportAudit}>Export audit log</Btn>{sbMode && isHead() ? <Btn icon="plus" cls="primary" onClick={() => createLogin()}>Create login</Btn> : <Btn icon="plus" cls="primary" onClick={() => inviteUser()}>Invite user</Btn>}</>} />
      <Tabs active={tab} onPick={(x) => setUi({ admTab: x })} items={[
        { id: 'users', label: 'Users', count: d.users.length },
        { id: 'activity', label: 'User activity', count: d.users.filter((u) => u.online).length || undefined },
        { id: 'roles', label: 'Roles & permissions' },
        { id: 'chat', label: 'WhatsApp access', count: (d.chatUsers || []).filter((u) => u.status === 'Active').length || undefined },
        { id: 'rules', label: 'Approval rules', count: d.approvals.length },
        { id: 'audit', label: 'Audit trail', count: d.audit.length },
      ]} />
      {tab === 'users' ? <UsersTab /> : tab === 'activity' ? <ActivityTab /> : tab === 'roles' ? <RolesTab /> : tab === 'chat' ? <ChatAccessTab /> : tab === 'rules' ? <RulesTab /> : <AuditTab />}
    </>
  );
}
