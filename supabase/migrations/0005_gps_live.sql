-- Live GPS from Trakzee.
-- Every 2 minutes Supabase (pg_cron + pg_net) calls the site's /api/gps?action=poll. The server logs in
-- to Trakzee, reads every truck's position and writes it here; the app reads these tables.
--   gps_live     latest position per truck (one row per plate)
--   gps_track    route points, kept 14 days (a point when the truck moved, or every 15 min when parked)
--   gps_private  the poll key and the Trakzee token: no policies, so only the server (service role) reads it
-- Run once in Supabase → SQL editor. Safe to run again.

create table if not exists public.gps_live (
  plate      text primary key,
  imei       text,
  lat        double precision not null,
  lng        double precision not null,
  speed      double precision,
  ign        boolean,
  location   text,
  at         timestamptz,
  odometer   double precision,
  tracked_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.gps_live enable row level security;
drop policy if exists "gps_live: staff read" on public.gps_live;
create policy "gps_live: staff read" on public.gps_live for select to authenticated using (true);

create table if not exists public.gps_track (
  plate text not null,
  at    timestamptz not null,
  lat   double precision not null,
  lng   double precision not null,
  speed double precision,
  primary key (plate, at)
);
create index if not exists gps_track_at on public.gps_track (at);
alter table public.gps_track enable row level security;
drop policy if exists "gps_track: staff read" on public.gps_track;
create policy "gps_track: staff read" on public.gps_track for select to authenticated using (true);

create table if not exists public.gps_private (
  key        text primary key,
  value      text not null,
  updated_at timestamptz not null default now()
);
alter table public.gps_private enable row level security;
-- (no policies: signed-in staff cannot read it; the server uses the service role)

insert into public.gps_private (key, value)
values ('poll_key', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;

-- Scheduler: pg_cron runs the jobs, pg_net makes the web request.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.unschedule(jobid) from cron.job where jobname in ('fcl-gps-poll', 'fcl-gps-prune');

select cron.schedule('fcl-gps-poll', '*/2 * * * *', $job$
  select net.http_get(
    url := 'https://fcl-fleet.vercel.app/api/gps?action=poll',
    headers := jsonb_build_object('x-gps-key', (select value from public.gps_private where key = 'poll_key')),
    timeout_milliseconds := 55000
  );
$job$);

select cron.schedule('fcl-gps-prune', '17 3 * * *', $job$
  delete from public.gps_track where at < now() - interval '14 days';
$job$);
