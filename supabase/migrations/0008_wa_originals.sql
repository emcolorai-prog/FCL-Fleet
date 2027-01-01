-- The WhatsApp messages and files as they arrived, kept before anything is read from them, so a message can
-- be processed again when something failed (server/whatsapp/originals.ts). Only groups marked on the WhatsApp
-- groups page are kept, like wa_messages.
--   wa_originals        one row per message: the message as Whapi sent it, its file, and how processing went
--   bucket "whatsapp"   the files (photos, PDFs, voice notes, videos, Excel…), private, staff can read
-- Every 10 minutes Supabase (pg_cron + pg_net) calls /api/whatsapp-groups?action=catchup: it tries again what
-- failed, and once an hour compares each group with WhatsApp and takes in what never arrived.
-- Run once in Supabase → SQL editor, or npm run migrate. Safe to run again.

create table if not exists public.wa_originals (
  id           text primary key,             -- Whapi message id, as in wa_messages
  group_jid    text not null,
  group_name   text not null default '',
  sender_name  text not null default '',
  sent_at      timestamptz not null,
  type         text not null default '',     -- text | image | document | voice | video | …
  payload      jsonb not null,               -- the message as Whapi sent it
  source       text not null default 'webhook', -- webhook | read (Read recent) | check (found missing by the hourly check)
  -- the file: none | waiting | saved | too_big | failed (given up)
  file_status  text not null default 'none',
  file_key     text,
  file_name    text not null default '',
  file_type    text not null default '',
  file_size    bigint,
  file_tries   integer not null default 0,
  file_error   text not null default '',
  file_next    timestamptz not null default now(),
  -- processing: new | working | done | failed | kept (nothing in it the app reads yet, e.g. a photo with no caption)
  status       text not null default 'new',
  tries        integer not null default 0,
  error        text not null default '',
  next_try     timestamptz not null default now(),
  claimed_at   timestamptz,
  received_at  timestamptz not null default now(),
  processed_at timestamptz
);
create index if not exists wa_originals_sent on public.wa_originals (sent_at);
create index if not exists wa_originals_todo on public.wa_originals (status, next_try) where status in ('new', 'working', 'failed');
create index if not exists wa_originals_files on public.wa_originals (file_next) where file_status = 'waiting';
alter table public.wa_originals enable row level security;
drop policy if exists "wa_originals: staff read" on public.wa_originals;
create policy "wa_originals: staff read" on public.wa_originals for select to authenticated using (true);

insert into storage.buckets (id, name, public, file_size_limit)
values ('whatsapp', 'whatsapp', false, 26214400)
on conflict (id) do nothing;
drop policy if exists "whatsapp files: staff read" on storage.objects;
create policy "whatsapp files: staff read" on storage.objects for select to authenticated using (bucket_id = 'whatsapp');

insert into public.gps_private (key, value)
values ('wa_key', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
select cron.unschedule(jobid) from cron.job where jobname = 'fcl-whatsapp-catchup';
select cron.schedule('fcl-whatsapp-catchup', '5-59/10 * * * *', $job$
  select net.http_get(
    url := 'https://fcl-fleet.vercel.app/api/whatsapp-groups?action=catchup',
    headers := jsonb_build_object('x-wa-key', (select value from public.gps_private where key = 'wa_key')),
    timeout_milliseconds := 60000
  );
$job$);
