-- FCL Fleet: Receipts & expenses (pages/Receipts.tsx, lib/receipts.ts).
-- Hand-written (not generated). Apply after 0001_init.sql and 0002_whatsapp_groups.sql.
-- Without Supabase the app keeps receipts in the browser (IndexedDB); with it, they live here and
-- every signed-in staff member sees the same list.

-- One row per receipt: a photo/PDF, a pasted message, or an expense picked up from a WhatsApp group.
-- The full record (as the app uses it) is in `data`; the columns beside it are copies for sorting,
-- filtering and reports.
create table if not exists public.receipts (
  id text primary key,                         -- RC-XXXXXXX
  receipt_date date,                           -- date on the receipt (or of the WhatsApp message)
  source text not null default 'photo',        -- photo | pdf | text
  kind text not null default '',               -- e.g. whatsapp, fuel slip, police fine
  vendor text not null default '',
  doc_no text not null default '',
  country text not null default '',
  checked boolean not null default false,      -- a person checked it against the photo / message
  wa_id text,                                  -- the WhatsApp expense it came from, if any
  plates text[] not null default '{}',         -- every truck on its lines
  data jsonb not null,                         -- the whole receipt, lines included
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists receipts_date_idx on public.receipts (receipt_date desc nulls last);
create index if not exists receipts_plates_idx on public.receipts using gin (plates);
create unique index if not exists receipts_wa_idx on public.receipts (wa_id) where wa_id is not null; -- one receipt per WhatsApp expense

-- One row per expense line (truck × cost), for reports: spend per truck, type, currency and month.
create or replace view public.receipt_lines with (security_invoker = true) as
select r.id as receipt_id, r.receipt_date, r.checked, r.vendor, r.wa_id,
       ln->>'id' as line_id,
       ln->>'type' as type,
       nullif(ln->>'plate', '') as plate,
       coalesce(nullif(ln->>'amount', '')::numeric, 0) as amount,
       nullif(ln->>'currency', '') as currency,
       coalesce(nullif(ln->>'litres', '')::numeric, 0) as litres,
       coalesce(ln->>'description', '') as description,
       coalesce(ln->>'payee', '') as payee
from public.receipts r, jsonb_array_elements(coalesce(r.data->'lines', '[]'::jsonb)) as e(ln);

-- WhatsApp payment messages a person marked "Not an expense", shared by the whole team.
create table if not exists public.wa_expense_hidden (
  id text primary key,                         -- the WhatsApp expense id (wa-…)
  hidden_by uuid default auth.uid() references auth.users(id) on delete set null,
  hidden_at timestamptz not null default now()
);

alter table public.receipts enable row level security;
drop policy if exists "receipts: staff read" on public.receipts;
create policy "receipts: staff read" on public.receipts for select to authenticated using (true);
drop policy if exists "receipts: staff write" on public.receipts;
create policy "receipts: staff write" on public.receipts for all to authenticated using (true) with check (true);
drop trigger if exists receipts_touch on public.receipts;
create trigger receipts_touch before update on public.receipts for each row execute function public.touch_updated_at();

alter table public.wa_expense_hidden enable row level security;
drop policy if exists "wa_expense_hidden: staff read" on public.wa_expense_hidden;
create policy "wa_expense_hidden: staff read" on public.wa_expense_hidden for select to authenticated using (true);
drop policy if exists "wa_expense_hidden: staff write" on public.wa_expense_hidden;
create policy "wa_expense_hidden: staff write" on public.wa_expense_hidden for all to authenticated using (true) with check (true);

-- Receipt photos and PDFs: a private bucket, one object per file, named by its file key (f-…).
-- Only signed-in staff can read, upload, replace or delete them; the app downloads them as staff.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'])
on conflict (id) do nothing;
drop policy if exists "receipts files: staff read" on storage.objects;
create policy "receipts files: staff read" on storage.objects for select to authenticated using (bucket_id = 'receipts');
drop policy if exists "receipts files: staff upload" on storage.objects;
create policy "receipts files: staff upload" on storage.objects for insert to authenticated with check (bucket_id = 'receipts');
drop policy if exists "receipts files: staff replace" on storage.objects;
create policy "receipts files: staff replace" on storage.objects for update to authenticated using (bucket_id = 'receipts') with check (bucket_id = 'receipts');
drop policy if exists "receipts files: staff delete" on storage.objects;
create policy "receipts files: staff delete" on storage.objects for delete to authenticated using (bucket_id = 'receipts');
