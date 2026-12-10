-- FCL Fleet: logins made in the app by the head (Users & access → Create login).
-- Hand-written. Apply after 0001–0003.
-- Staff sign in with a username (e.g. "maboufazl"); the app turns it into an internal address
-- <username>@fcl-staff.local that never receives mail. Only an Administrator can create logins,
-- reset passwords or remove logins. Passwords are stored hashed (bcrypt) by Supabase Auth.

create schema if not exists app_private;
revoke all on schema app_private from anon, authenticated;

-- Makes a confirmed Supabase Auth user (no email is sent) and its profile. Internal: not exposed
-- through the API; the public functions below check who is calling first.
create or replace function app_private.create_login(p_username text, p_password text, p_name text, p_role text, p_branch text default 'Dar es Salaam (HQ)')
returns uuid language plpgsql security definer set search_path = public, extensions, auth as $$
declare
  v_email text := lower(trim(p_username));
  v_id uuid := gen_random_uuid();
begin
  if position('@' in v_email) = 0 then
    if v_email !~ '^[a-z0-9][a-z0-9._-]{2,29}$' then raise exception 'Username: 3 to 30 letters, numbers, dots or dashes'; end if;
    v_email := v_email || '@fcl-staff.local';
  end if;
  if length(coalesce(p_password, '')) < 6 then raise exception 'Password: at least 6 characters'; end if;
  if exists (select 1 from auth.users where lower(email) = v_email) then raise exception 'That username is taken'; end if;

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}'::jsonb, jsonb_build_object('name', p_name), now(), now(),
    '', '', '', '');
  insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_id, v_id::text, jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true), 'email', now(), now(), now());

  -- the profile row is made by the on_auth_user_created trigger; set its name, role and branch
  insert into public.profiles (id, name, role, branch) values (v_id, coalesce(nullif(p_name, ''), p_username), coalesce(nullif(p_role, ''), 'Operations'), coalesce(nullif(p_branch, ''), 'Dar es Salaam (HQ)'))
  on conflict (id) do update set name = excluded.name, role = excluded.role, branch = excluded.branch;
  -- and the row on the Users & access page
  insert into public.app_users (id, name, email, role, branch, status, twofa)
  values ('U-' || substr(replace(v_id::text, '-', ''), 1, 8), coalesce(nullif(p_name, ''), p_username), v_email, coalesce(nullif(p_role, ''), 'Operations'), coalesce(nullif(p_branch, ''), 'Dar es Salaam (HQ)'), 'Active', false);
  return v_id;
end $$;
revoke all on function app_private.create_login(text, text, text, text, text) from public, anon, authenticated;

create or replace function app_private.is_head() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role in ('Administrator', 'Head'));
$$;

-- Called from the app by a signed-in Administrator.
create or replace function public.staff_create_login(p_username text, p_password text, p_name text, p_role text, p_branch text default 'Dar es Salaam (HQ)')
returns json language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not app_private.is_head() then raise exception 'Only an Administrator can create logins'; end if;
  v_id := app_private.create_login(p_username, p_password, p_name, p_role, p_branch);
  insert into public.audit_log (id, "time", "user", "action", "record", "device")
  values ('A-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10), now(), coalesce((select name from public.profiles where id = auth.uid()), 'Administrator'), 'Created login ' || lower(trim(p_username)) || ' (' || coalesce(p_role, 'Operations') || ')', 'Users & access', 'Web');
  return json_build_object('id', v_id, 'email', (select email from auth.users where id = v_id));
end $$;

create or replace function public.staff_set_password(p_username text, p_password text)
returns void language plpgsql security definer set search_path = public, extensions, auth as $$
declare v_email text := lower(trim(p_username));
begin
  if not app_private.is_head() then raise exception 'Only an Administrator can reset passwords'; end if;
  if length(coalesce(p_password, '')) < 6 then raise exception 'Password: at least 6 characters'; end if;
  if position('@' in v_email) = 0 then v_email := v_email || '@fcl-staff.local'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now() where lower(email) = v_email;
  if not found then raise exception 'No login with that username'; end if;
end $$;

create or replace function public.staff_remove_login(p_username text)
returns void language plpgsql security definer set search_path = public, auth as $$
declare v_email text := lower(trim(p_username));
begin
  if not app_private.is_head() then raise exception 'Only an Administrator can remove logins'; end if;
  if position('@' in v_email) = 0 then v_email := v_email || '@fcl-staff.local'; end if;
  if exists (select 1 from auth.users where lower(email) = v_email and id = auth.uid()) then raise exception 'You cannot remove your own login'; end if;
  delete from auth.users where lower(email) = v_email;
  if not found then raise exception 'No login with that username'; end if;
  update public.app_users set status = 'Removed' where lower(email) = v_email;
end $$;

revoke all on function public.staff_create_login(text, text, text, text, text) from public, anon;
revoke all on function public.staff_set_password(text, text) from public, anon;
revoke all on function public.staff_remove_login(text) from public, anon;
grant execute on function public.staff_create_login(text, text, text, text, text) to authenticated;
grant execute on function public.staff_set_password(text, text) to authenticated;
grant execute on function public.staff_remove_login(text) to authenticated;
revoke all on function app_private.is_head() from public, anon, authenticated;
