begin;
-- One Drive folder per account; sales staff can read, only the owner can change it.
create table if not exists public.sales_catalogue_settings (
  account_id uuid primary key references public.accounts(id) on delete cascade,
  folder_url text check (folder_url is null or (length(folder_url) <= 2048 and folder_url ~ '^https://drive\.google\.com/drive/(u/[0-9]+/)?folders/[A-Za-z0-9_-]+/?(\?[^#]*)?(#.*)?$'))
);
alter table public.sales_catalogue_settings enable row level security;
revoke all on public.sales_catalogue_settings from public, anon, authenticated;
grant select, insert, update on public.sales_catalogue_settings to authenticated;
create policy catalogue_read on public.sales_catalogue_settings for select to authenticated
  using (public.is_account_member(account_id));
create policy catalogue_owner_insert on public.sales_catalogue_settings for insert to authenticated
  with check (public.is_account_member(account_id, 'owner'));
create policy catalogue_owner_update on public.sales_catalogue_settings for update to authenticated
  using (public.is_account_member(account_id, 'owner'))
  with check (public.is_account_member(account_id, 'owner'));
commit;
