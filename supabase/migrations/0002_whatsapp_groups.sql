-- FCL Fleet: WhatsApp groups read through Whapi, and what the group agent did with each message.
-- Hand-written (not generated): these tables are read by the WhatsApp groups page and the server,
-- not loaded with the workspace. Apply after 0001_init.sql.

-- One row per WhatsApp group the Whapi channel is in. Only groups with marked = true are read.
create table if not exists public.wa_groups (
  jid text primary key,                      -- Whapi chat id, e.g. 120363012345678901@g.us
  name text not null default '',
  marked boolean not null default false,
  reply boolean not null default true,       -- the agent answers in the group ("✅ Breakdown BD-641 recorded…")
  marked_by text,
  marked_at timestamptz,
  participants integer,
  last_message_at timestamptz,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists wa_groups_marked_idx on public.wa_groups (marked);

-- Every message read from a marked group, with the agent's outcome.
--   kind:    breakdown | fixed | job | accident | fuel | money | fine | docs | border | other
--   status:  recorded (a record was created) | updated (an open record was changed or closed)
--            | linked (added to an open record) | noted (kept, nothing to create) | review (a person
--            should look) | dismissed | skipped (nothing the agent reads) | pending (being processed)
--   records: [{ "type": "breakdown" | "jobCard" | "incident", "id": "BD-641" }]
create table if not exists public.wa_messages (
  id text primary key,                       -- Whapi message id
  group_jid text not null references public.wa_groups(jid) on delete cascade,
  group_name text not null default '',
  sender text not null default '',
  sender_name text not null default '',
  text text not null default '',
  sent_at timestamptz not null,
  kind text not null default 'other',
  status text not null default 'pending',
  plates text[] not null default '{}',
  records jsonb not null default '[]'::jsonb,
  note text not null default '',
  reply text not null default '',          -- the agent's answer in the group: sent | failed: … | not sent: …
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists wa_messages_sent_idx on public.wa_messages (sent_at desc);
create index if not exists wa_messages_group_idx on public.wa_messages (group_jid, sent_at desc);
create index if not exists wa_messages_status_idx on public.wa_messages (status);

-- Signed-in staff can read both and mark groups; messages are written by the server (service role).
alter table public.wa_groups enable row level security;
drop policy if exists "wa_groups: staff read" on public.wa_groups;
create policy "wa_groups: staff read" on public.wa_groups for select to authenticated using (true);
drop policy if exists "wa_groups: staff write" on public.wa_groups;
create policy "wa_groups: staff write" on public.wa_groups for all to authenticated using (true) with check (true);
drop trigger if exists wa_groups_touch on public.wa_groups;
create trigger wa_groups_touch before update on public.wa_groups for each row execute function public.touch_updated_at();

alter table public.wa_messages enable row level security;
drop policy if exists "wa_messages: staff read" on public.wa_messages;
create policy "wa_messages: staff read" on public.wa_messages for select to authenticated using (true);
drop trigger if exists wa_messages_touch on public.wa_messages;
create trigger wa_messages_touch before update on public.wa_messages for each row execute function public.touch_updated_at();
