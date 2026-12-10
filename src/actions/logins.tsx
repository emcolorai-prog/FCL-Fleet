/* Logins made in the app by the head (an Administrator), Supabase mode only.
   Calls the database functions in supabase/migrations/0004_staff_logins.sql, which check the caller
   is an Administrator. Staff sign in with a username; inside Supabase it is <username>@fcl-staff.local. */
import { toast } from '../components/overlays/toast';
import { confirm } from '../components/overlays/Overlays';
import { BRANCHES, ROLES } from '../data/reference';
import type { AppUser } from '../data/types';
import { supabase } from '../lib/supabase';
import { log, update, useStore } from '../store/store';
import { form } from '../pages/admin/shared';

export const STAFF_DOMAIN = '@fcl-staff.local';
/** What a person types to sign in ("mehboobfasil") → the address Supabase knows. */
export const loginEmail = (s: string) => { const x = s.trim().toLowerCase(); return x.includes('@') ? x : x + STAFF_DOMAIN; };
/** The username to show for an address made here. */
export const loginName = (email: string) => (email.endsWith(STAFF_DOMAIN) ? email.slice(0, -STAFF_DOMAIN.length) : email);

export const isHead = () => { const s = useStore.getState(); return s.mode === 'supabase' && /^(administrator|head)$/i.test(s.db.me.role || ''); };
const why = (e: unknown) => String((e as { message?: string })?.message || e).replace(/^.*?ERROR:\s*/i, '');

export function createLogin() {
  if (!supabase) return;
  form({
    title: 'Create login', icon: 'key',
    sub: 'The person signs in with this username and password straight away. Tell them the password and ask them to keep it private.',
    fields: [
      { name: 'name', label: 'Full name', required: true },
      { name: 'username', label: 'Username', required: true, placeholder: 'e.g. john.ops', hint: 'Letters, numbers, dots or dashes. They type this to sign in.' },
      { name: 'password', label: 'Password', required: true, hint: 'At least 6 characters.' },
      { name: 'role', label: 'Role', type: 'select', options: ROLES.map((r) => r.name), value: 'Operations' },
      { name: 'branch', label: 'Branch', type: 'select', options: BRANCHES.map((b) => b.name) },
    ],
    submit: 'Create login',
    onSubmit: (f) => {
      const username = String(f.username || '').trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username)) { toast('Username not allowed', '3 to 30 letters, numbers, dots or dashes, no spaces', 'error'); return false; }
      if (String(f.password || '').length < 6) { toast('Password too short', 'At least 6 characters', 'error'); return false; }
      void supabase!.rpc('staff_create_login', { p_username: username, p_password: f.password, p_name: f.name, p_role: f.role, p_branch: f.branch }).then(({ data, error }) => {
        if (error) { toast('Login not created', why(error), 'error'); return; }
        const id = 'U-' + String((data as { id: string }).id).replace(/-/g, '').slice(0, 8);
        update((d) => {
          if (!d.users.some((u) => u.id === id)) d.users.unshift({ id, name: f.name, email: loginEmail(username), role: f.role, branch: f.branch, status: 'Active', last: null, twofa: false });
          log(d, 'Created login ' + username, f.role);
        });
        toast('Login created', f.name + ' signs in as “' + username + '”', 'success');
      });
    },
  });
}

export function resetLoginPassword(u: AppUser) {
  if (!supabase) return;
  form({
    title: 'Reset password · ' + u.name, icon: 'key', sub: 'Username: ' + loginName(u.email) + '. The old password stops working at once.',
    fields: [{ name: 'password', label: 'New password', required: true, hint: 'At least 6 characters.' }],
    submit: 'Set password',
    onSubmit: (f) => {
      if (String(f.password || '').length < 6) { toast('Password too short', 'At least 6 characters', 'error'); return false; }
      void supabase!.rpc('staff_set_password', { p_username: u.email, p_password: f.password }).then(({ error }) => {
        if (error) toast('Password not changed', why(error), 'error');
        else { update((d) => log(d, 'Reset password', u.email)); toast('Password changed', u.name + ' signs in with the new password', 'success'); }
      });
    },
  });
}

export function removeLogin(u: AppUser) {
  if (!supabase) return;
  confirm({
    title: 'Remove login · ' + u.name, danger: true, yes: 'Remove login',
    text: 'They can no longer sign in. Their name stays in records they made.',
    onYes: () => {
      void supabase!.rpc('staff_remove_login', { p_username: u.email }).then(({ error }) => {
        if (error) { toast('Login not removed', why(error), 'error'); return; }
        update((d) => { const y = d.users.find((k) => k.id === u.id); if (y) y.status = 'Removed'; log(d, 'Removed login', u.email); });
        toast('Login removed', u.name, 'warn');
      });
    },
  });
}
