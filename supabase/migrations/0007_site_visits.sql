-- When each truck arrived at and left FCL's sites (loading areas, mines), the border posts and the yard, from
-- live GPS (src/lib/siteVisits.ts). gps_track is pruned after 14 days and a round trip takes 44 or more, so the
-- visits are kept here for the trip tracker's dates. Written by the GPS poll (server/trakzee/poll.ts) and by
-- npm run backfill:visits; staff read it. Safe to run again.

create table if not exists public.site_visits (
  plate      text not null,
  place      text not null,
  arrived_at timestamptz not null,
  seen_at    timestamptz not null,
  left_at    timestamptz,
  still_min  integer not null default 0,
  -- already there at the truck's first stored GPS point: the arrival time is not known
  early      boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (plate, place, arrived_at)
);
create index if not exists site_visits_arrived on public.site_visits (arrived_at);
alter table public.site_visits enable row level security;
drop policy if exists "site_visits: staff read" on public.site_visits;
create policy "site_visits: staff read" on public.site_visits for select to authenticated using (true);
