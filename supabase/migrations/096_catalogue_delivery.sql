begin;
alter table public.sales_catalogue_settings add column if not exists mode text not null default 'manual'
  check (mode in ('manual','assisted','automatic'));
-- Service-side claims prevent duplicate sends even when Meta delivery is ambiguous.
create table public.sales_catalogue_deliveries (
  account_id uuid not null references public.accounts(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  file_id text not null,
  file_version text not null,
  file_name text not null,
  source text not null,
  status text not null check (status in ('sending','sent','review_required')),
  message_id text,
  created_at timestamptz not null default now(),
  primary key (account_id, conversation_id, file_id, file_version)
);
create table public.sales_catalogue_requests (
  account_id uuid not null references public.accounts(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  event_id text not null,
  request_text text not null,
  created_at timestamptz not null default now(),
  primary key (account_id,event_id)
);
alter table public.sales_catalogue_deliveries enable row level security;
alter table public.sales_catalogue_requests enable row level security;
revoke all on public.sales_catalogue_deliveries, public.sales_catalogue_requests from public,anon,authenticated;
grant select,insert,update on public.sales_catalogue_deliveries,public.sales_catalogue_requests to service_role;
commit;
