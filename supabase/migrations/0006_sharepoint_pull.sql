-- FCL's Excel workbooks from SharePoint, synced on a schedule.
-- Every hour (on the hour) Supabase (pg_cron + pg_net) calls the site's /api/excel-sync?action=pull. The server
-- lists FCL's SharePoint folders and syncs the workbooks only when one changed (server/excel/pull.ts).
-- gps_private (server only, no policies) holds the key the schedule sends.
-- Run once in Supabase → SQL editor, or npm run migrate. Safe to run again.

insert into public.gps_private (key, value)
values ('excel_key', replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.unschedule(jobid) from cron.job where jobname = 'fcl-sharepoint-pull';

select cron.schedule('fcl-sharepoint-pull', '0 * * * *', $job$
  select net.http_get(
    url := 'https://fcl-fleet.vercel.app/api/excel-sync?action=pull',
    headers := jsonb_build_object('x-sync-key', (select value from public.gps_private where key = 'excel_key')),
    timeout_milliseconds := 60000
  );
$job$);
