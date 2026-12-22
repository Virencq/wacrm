begin;

-- Customer, Contact and Address are independent ERPNext records. Never
-- replace the phone-based CRM contact or its existing timeline/deal IDs.
create unique index if not exists contacts_account_id_id_078 on public.contacts(account_id, id);

create table public.erp_customers (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  erpnext_customer_id text not null check (length(erpnext_customer_id) between 1 and 255),
  customer_name text not null check (length(customer_name) between 1 and 255),
  fields jsonb not null check (jsonb_typeof(fields) = 'object'),
  synced_at timestamptz not null default now(),
  unique (account_id, id),
  unique (account_id, erpnext_customer_id)
);

create table public.erp_customer_contacts (
  account_id uuid not null,
  contact_id uuid not null,
  customer_id uuid not null,
  erpnext_contact_id text check (length(erpnext_contact_id) between 1 and 255),
  fields jsonb not null default '{}'::jsonb check (jsonb_typeof(fields) = 'object'),
  synced_at timestamptz not null default now(),
  primary key(account_id, contact_id),
  foreign key(account_id, contact_id) references public.contacts(account_id, id) on delete cascade,
  foreign key(account_id, customer_id) references public.erp_customers(account_id, id) on delete cascade
);
create index erp_customer_contacts_customer on public.erp_customer_contacts(account_id, customer_id);
create table public.erp_customer_addresses (
  account_id uuid not null,
  customer_id uuid not null,
  erpnext_address_id text not null check (length(erpnext_address_id) between 1 and 255),
  fields jsonb not null check (jsonb_typeof(fields) = 'object'),
  synced_at timestamptz not null default now(),
  primary key(account_id, customer_id, erpnext_address_id),
  foreign key(account_id, customer_id) references public.erp_customers(account_id, id) on delete cascade
);

-- The mirror contains commercial/GST and other contacts' address details.
-- Only the owner can read it directly; writes require the server credential.
alter table public.erp_customers enable row level security;
alter table public.erp_customer_contacts enable row level security;
alter table public.erp_customer_addresses enable row level security;
revoke all on public.erp_customers,public.erp_customer_contacts,public.erp_customer_addresses from public,anon,authenticated;
grant select on public.erp_customers,public.erp_customer_contacts,public.erp_customer_addresses to authenticated;
grant select,insert,update,delete on public.erp_customers,public.erp_customer_contacts,public.erp_customer_addresses to service_role;
create policy owner_erp_customers on public.erp_customers for select to authenticated
  using(public.is_account_member(account_id,'owner'));
create policy owner_erp_customer_contacts on public.erp_customer_contacts for select to authenticated
  using(public.is_account_member(account_id,'owner'));
create policy owner_erp_customer_addresses on public.erp_customer_addresses for select to authenticated
  using(public.is_account_member(account_id,'owner'));

-- Agents may resolve only their own assigned person, not browse the
-- customer master, fiscal fields, addresses or other persons.
create function public.crm_erp_customer(p_contact uuid)
returns text language sql stable security definer
set search_path=pg_catalog,public,pg_temp as $$
 select e.erpnext_customer_id
 from public.erp_customer_contacts l join public.erp_customers e
 on e.account_id=l.account_id and e.id=l.customer_id
 where l.contact_id=p_contact and
 (public.is_account_member(l.account_id,'admin') or public.has_sales_assignment(l.account_id,p_contact))
$$;
revoke all on function public.crm_erp_customer(uuid) from public,anon,authenticated;
grant execute on function public.crm_erp_customer(uuid) to authenticated;

-- Single transactional import. Server verifies the ERP document and its
-- dynamic links first. Never trust browser-supplied fiscal field values.
create function public.import_erp_customer(
 p_account uuid, p_actor uuid, p_contact uuid, p_expected text,
 p_customer jsonb, p_person jsonb, p_addresses jsonb, p_replace_addresses boolean default false
) returns uuid language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare
 target uuid; previous text; addr jsonb; stamp timestamptz:=now();
begin
 if not exists(select 1 from public.profiles where user_id=p_actor and account_id=p_account and account_role='owner') then
   raise exception 'Owner required' using errcode='42501';
 end if;
 perform 1 from public.contacts where account_id=p_account and id=p_contact for update;
 if not found then raise exception 'Contact unavailable' using errcode='42501'; end if;
 select e.erpnext_customer_id into previous from public.erp_customer_contacts l
 join public.erp_customers e on e.account_id=l.account_id and e.id=l.customer_id
 where l.account_id=p_account and l.contact_id=p_contact;
 if previous is distinct from p_expected then
   raise exception 'Customer link changed; reload';
 end if;
 if jsonb_typeof(p_customer) is distinct from 'object' or
    jsonb_typeof(p_addresses) is distinct from 'array' or
    jsonb_array_length(p_addresses)>25 or
    (p_person is not null and jsonb_typeof(p_person) is distinct from 'object') then
   raise exception 'Invalid ERPNext snapshot';
 end if;
 insert into public.erp_customers(account_id,erpnext_customer_id,customer_name,fields,synced_at)
 values(p_account,p_customer->>'name',p_customer->>'customer_name',p_customer,stamp)
 on conflict(account_id,erpnext_customer_id) do update
 set customer_name=excluded.customer_name,fields=excluded.fields,synced_at=excluded.synced_at
 returning id into target;
 insert into public.erp_customer_contacts(account_id,contact_id,customer_id,erpnext_contact_id,fields,synced_at)
 values(p_account,p_contact,target,p_person->>'name',coalesce(p_person,'{}'::jsonb),stamp)
 on conflict(account_id,contact_id) do update set customer_id=excluded.customer_id,
 erpnext_contact_id=excluded.erpnext_contact_id,fields=excluded.fields,synced_at=excluded.synced_at;
 for addr in select value from jsonb_array_elements(p_addresses) loop
   insert into public.erp_customer_addresses(account_id,customer_id,erpnext_address_id,fields,synced_at)
   values(p_account,target,addr->>'name',addr,stamp)
   on conflict(account_id,customer_id,erpnext_address_id) do update
   set fields=excluded.fields,synced_at=excluded.synced_at;
 end loop;
 -- Only an explicit edit to an existing link can remove an old local
 -- snapshot. New contacts linking the same customer never prune addresses.
 if p_replace_addresses and previous is not distinct from p_customer->>'name' then
   delete from public.erp_customer_addresses a where a.account_id=p_account and a.customer_id=target
     and not exists(select 1 from jsonb_array_elements(p_addresses) v where v->>'name'=a.erpnext_address_id);
 end if;
 if previous is distinct from p_customer->>'name' then
   insert into public.protection_events(account_id,actor,kind,subject)
   values(p_account,p_actor,'ERPNext customer linked',p_contact);
 end if;
 return target;
end $$;
revoke all on function public.import_erp_customer(uuid,uuid,uuid,text,jsonb,jsonb,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.import_erp_customer(uuid,uuid,uuid,text,jsonb,jsonb,jsonb,boolean) to service_role;

commit;
