begin;

-- The customer (commercial party) and phone-specific contact are independent.
-- A local prospect can exist before ERPNext issues a Customer document ID.
alter table public.erp_customers alter column erpnext_customer_id drop not null;
alter table public.erp_customers alter column customer_name drop not null;
alter table public.erp_customers alter column synced_at drop not null;
alter table public.erp_customers add column merged_into uuid;
alter table public.erp_customers add constraint erp_customer_merge_target
 foreign key(account_id,merged_into) references public.erp_customers(account_id,id);
alter table public.erp_customer_contacts alter column synced_at drop not null;
-- Preserve the legacy ERPNext address upsert key; local addresses have their
-- own UUID and no invented ERPNext document ID.
alter table public.erp_customer_addresses drop constraint erp_customer_addresses_pkey;
alter table public.erp_customer_addresses add column id uuid not null default gen_random_uuid() primary key;
alter table public.erp_customer_addresses alter column erpnext_address_id drop not null;
alter table public.erp_customer_addresses alter column synced_at drop not null;
alter table public.erp_customer_addresses add column source_contact_id uuid;
alter table public.erp_customer_addresses add constraint erp_address_document_unique
 unique(account_id,customer_id,erpnext_address_id);
alter table public.erp_customer_addresses add constraint erp_address_draft_unique
 unique(account_id,customer_id,source_contact_id);
alter table public.erp_customer_addresses add constraint erp_address_identity
 check(erpnext_address_id is not null or source_contact_id is not null);
create index erp_customers_active_name on public.erp_customers(account_id,lower(customer_name))
 where merged_into is null;

-- Backfill existing contacts with a recorded company as independent drafts.
-- No company-name matching, no guessed cities, no changes to phone/history.
with candidates as materialized (
 select c.account_id,c.id as contact_id,gen_random_uuid() as customer_id,trim(c.company) as customer_name,
  jsonb_strip_nulls(jsonb_build_object(
   'full_name',case when nullif(trim(c.name),'') is not null and c.name<>c.phone then c.name end,
   'email_id',nullif(trim(c.email),''),'mobile_no',nullif(trim(c.phone),'')
  )) as person
 from public.contacts c
 where length(trim(c.company)) between 1 and 255 and
   not exists(select 1 from public.erp_customer_contacts l where l.account_id=c.account_id and l.contact_id=c.id)
), inserted as (
 insert into public.erp_customers(id,account_id,customer_name,fields,synced_at)
 select customer_id,account_id,customer_name,jsonb_build_object('customer_name',customer_name),null from candidates
 returning id,account_id
)
insert into public.erp_customer_contacts(account_id,contact_id,customer_id,fields,synced_at)
select c.account_id,c.contact_id,c.customer_id,c.person,null from candidates c
join inserted i on i.id=c.customer_id and i.account_id=c.account_id;


-- Internal transactional capture. Values are unverified, never used to
-- overwrite an ERPNext master. Both automatic and manual operations use the
-- same ERPNext field names. One draft per contact unless an owner merges.
create function public.capture_customer_draft(
 p_account uuid,p_contact uuid,p_capture jsonb,p_manual boolean
) returns uuid language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare
 target uuid; erp_id text; old_name text; new_name text;
 old_customer jsonb; old_person jsonb; old_address jsonb; phone_value text;
 cf jsonb:=coalesce(p_capture->'customer','{}'::jsonb);
 pf jsonb:=coalesce(p_capture->'contact','{}'::jsonb);
 af jsonb:=coalesce(p_capture->'address','{}'::jsonb);
begin
 perform pg_advisory_xact_lock(hashtextextended('customer-master:'||p_account::text,0));
 select phone into phone_value from public.contacts where account_id=p_account and id=p_contact for update;
 if not found then raise exception 'Contact unavailable' using errcode='42501'; end if;
 select e.id,e.erpnext_customer_id,e.fields,l.fields,e.customer_name
 into target,erp_id,old_customer,old_person,old_name
 from public.erp_customer_contacts l join public.erp_customers e on e.account_id=l.account_id and e.id=l.customer_id
 where l.account_id=p_account and l.contact_id=p_contact;
 if erp_id is not null then
   if p_manual then raise exception 'Edit verified master in ERPNext'; end if;
   return target;
 end if;
 if jsonb_typeof(cf)<>'object' or jsonb_typeof(pf)<>'object' or jsonb_typeof(af)<>'object' then
   raise exception 'Invalid customer draft';
 end if;
 new_name:=nullif(trim(cf->>'customer_name'),'');
 -- A conflicting company on the same phone is a review case, not a merge.
 -- Its original call summary remains available in the contact timeline.
 if not p_manual and old_name is not null and new_name is not null
    and lower(trim(old_name))<>lower(trim(new_name)) then return target; end if;
 if p_manual then
   cf:=jsonb_strip_nulls(coalesce(old_customer,'{}')||cf);
   pf:=jsonb_strip_nulls(coalesce(old_person,'{}')||pf);
 else
   cf:=jsonb_strip_nulls(cf||coalesce(old_customer,'{}'));
   pf:=jsonb_strip_nulls(pf||coalesce(old_person,'{}'));
 end if;
 if nullif(phone_value,'') is not null then pf:=pf||jsonb_build_object('mobile_no',phone_value); end if;
 new_name:=nullif(trim(cf->>'customer_name'),'');
 if target is null then
   insert into public.erp_customers(account_id,customer_name,fields,synced_at)
   values(p_account,new_name,cf,null) returning id into target;
   insert into public.erp_customer_contacts(account_id,contact_id,customer_id,fields,synced_at)
   values(p_account,p_contact,target,pf,null);
 else
   update public.erp_customers set customer_name=new_name,fields=cf where account_id=p_account and id=target;
   update public.erp_customer_contacts set fields=pf where account_id=p_account and contact_id=p_contact;
 end if;
 select fields into old_address from public.erp_customer_addresses
 where account_id=p_account and customer_id=target and source_contact_id=p_contact;
 -- Do not combine addresses from conflicting locations mentioned on later calls.
 if not p_manual and ((old_address->>'city' is not null and af->>'city' is not null
     and lower(old_address->>'city')<>lower(af->>'city')) or
    (old_address->>'state' is not null and af->>'state' is not null
     and lower(old_address->>'state')<>lower(af->>'state'))) then return target; end if;
 if p_manual then af:=jsonb_strip_nulls(coalesce(old_address,'{}')||af);
 else af:=jsonb_strip_nulls(af||coalesce(old_address,'{}')); end if;
 if af<>'{}'::jsonb then
   insert into public.erp_customer_addresses(account_id,customer_id,source_contact_id,fields,synced_at)
   values(p_account,target,p_contact,af,null)
   on conflict(account_id,customer_id,source_contact_id) do update set fields=excluded.fields;
 elsif p_manual then
   delete from public.erp_customer_addresses where account_id=p_account and customer_id=target and source_contact_id=p_contact;
 end if;
 return target;
end $$;
revoke all on function public.capture_customer_draft(uuid,uuid,jsonb,boolean) from public,anon,authenticated,service_role;

create function public.save_customer_draft(p_account uuid,p_actor uuid,p_contact uuid,p_capture jsonb,p_expected_customer uuid)
returns uuid language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare previous uuid;
begin
 if not exists(select 1 from public.profiles where user_id=p_actor and account_id=p_account and account_role='owner') then
   raise exception 'Owner required' using errcode='42501';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('customer-master:'||p_account::text,0));
 select customer_id into previous from public.erp_customer_contacts where account_id=p_account and contact_id=p_contact;
 if previous is distinct from p_expected_customer then raise exception 'Customer link changed; reload'; end if;
 return public.capture_customer_draft(p_account,p_contact,p_capture,true);
end $$;
revoke all on function public.save_customer_draft(uuid,uuid,uuid,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.save_customer_draft(uuid,uuid,uuid,jsonb,uuid) to service_role;

-- Archive the source draft rather than delete its data or merge phone IDs.
-- An ERPNext-verified customer is never a merge source. Two live ERPNext
-- document IDs must be reconciled in ERPNext itself.
create function public.merge_customer_drafts(
 p_account uuid,p_actor uuid,p_source uuid,p_target uuid
) returns uuid language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare src public.erp_customers%rowtype; dst public.erp_customers%rowtype; combined jsonb;
begin
 if p_source=p_target or not exists(select 1 from public.profiles
  where user_id=p_actor and account_id=p_account and account_role='owner') then
   raise exception 'Owner and distinct customers required' using errcode='42501';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('customer-master:'||p_account::text,0));
 select * into src from public.erp_customers where account_id=p_account and id=p_source and merged_into is null for update;
 if not found or src.erpnext_customer_id is not null then
   raise exception 'Only an unverified customer draft can be merged' using errcode='42501';
 end if;
 select * into dst from public.erp_customers where account_id=p_account and id=p_target and merged_into is null for update;
 if not found then raise exception 'Destination unavailable' using errcode='42501'; end if;
 if dst.erpnext_customer_id is null then
   combined:=jsonb_strip_nulls(src.fields||dst.fields);
   update public.erp_customers set fields=combined,customer_name=coalesce(dst.customer_name,src.customer_name)
   where account_id=p_account and id=p_target;
   -- Preserve each contact-specific unverified address (including distinct locations).
   insert into public.erp_customer_addresses(account_id,customer_id,source_contact_id,fields,synced_at)
   select account_id,p_target,source_contact_id,fields,null
   from public.erp_customer_addresses where account_id=p_account and customer_id=p_source and source_contact_id is not null
   on conflict(account_id,customer_id,source_contact_id) do nothing;
 end if;
 update public.erp_customer_contacts set customer_id=p_target where account_id=p_account and customer_id=p_source;
 update public.erp_customers set merged_into=p_target where account_id=p_account and id=p_source;
 insert into public.protection_events(account_id,actor,kind,subject)
 values(p_account,p_actor,'Customer draft manually merged',p_source);
 return p_target;
end $$;
revoke all on function public.merge_customer_drafts(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.merge_customer_drafts(uuid,uuid,uuid,uuid) to service_role;

-- Keep the 077 call transaction and idempotency. Enrich only the first
-- successful relevant event; a retry cannot add or change a customer draft.
alter function public.agentsos_call_v1(uuid,jsonb) rename to agentsos_call_v1_internal_079;
revoke all on function public.agentsos_call_v1_internal_079(uuid,jsonb) from public,anon,authenticated,service_role;
create function public.agentsos_call_v1(a uuid,body jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare result jsonb; replay boolean; payload jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('customer-master:'||a::text,0));
 perform pg_advisory_xact_lock(hashtextextended('agentsos:'||a::text,0));
 select exists(select 1 from public.call_logs where account_id=a and provider='agentsos' and provider_call_id=body->>'event_id') into replay;
 result:=public.agentsos_call_v1_internal_079(a,body);
 if not replay and coalesce(body->>'status','completed')='completed'
    and body->>'stage' in ('new','qualified','note') and not coalesce((result->>'phone_opted_out')::boolean,false) then
   payload:=coalesce(body->'customer_capture','{}'::jsonb);
   -- Legacy integrations can still populate a draft without new keys.
   if payload='{}'::jsonb then
     payload:=jsonb_build_object(
       'customer',jsonb_strip_nulls(jsonb_build_object('customer_name',nullif(trim(body->>'company'),''))),
       'contact',jsonb_strip_nulls(jsonb_build_object('full_name',nullif(trim(body->>'name'),''),'email_id',nullif(trim(body->>'email'),''))),
       'address',jsonb_strip_nulls(jsonb_build_object('city',nullif(trim(body->>'city'),''))));
   end if;
   if body->>'stage' in ('new','qualified') or
      coalesce(payload->'customer','{}')<>'{}'::jsonb or coalesce(payload->'contact','{}')<>'{}'::jsonb or coalesce(payload->'address','{}')<>'{}'::jsonb then
     perform public.capture_customer_draft(a,(result->>'contact_id')::uuid,payload,false);
   end if;
 end if;
 return result;
end $$;
revoke all on function public.agentsos_call_v1(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.agentsos_call_v1(uuid,jsonb) to service_role;

-- Lock all master operations in the same order. Upgrading a draft to an
-- explicitly selected ERPNext customer moves its contact links as a group.
alter function public.import_erp_customer(uuid,uuid,uuid,text,jsonb,jsonb,jsonb,boolean) rename to import_erp_customer_internal_079;
revoke all on function public.import_erp_customer_internal_079(uuid,uuid,uuid,text,jsonb,jsonb,jsonb,boolean) from public,anon,authenticated,service_role;
create function public.import_erp_customer(
 p_account uuid,p_actor uuid,p_contact uuid,p_expected text,p_customer jsonb,p_person jsonb,p_addresses jsonb,
 p_replace_addresses boolean default false,p_expected_customer uuid default null
) returns uuid language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare previous uuid; previous_erp text; target uuid; previous_person jsonb; previous_person_erp text;
begin
 perform pg_advisory_xact_lock(hashtextextended('customer-master:'||p_account::text,0));
 select l.customer_id,e.erpnext_customer_id,l.fields,l.erpnext_contact_id into previous,previous_erp,previous_person,previous_person_erp from public.erp_customer_contacts l
 join public.erp_customers e on e.account_id=l.account_id and e.id=l.customer_id
 where l.account_id=p_account and l.contact_id=p_contact;
 if previous is distinct from p_expected_customer then raise exception 'Customer link changed; reload'; end if;
 target:=public.import_erp_customer_internal_079(p_account,p_actor,p_contact,p_expected,p_customer,p_person,p_addresses,p_replace_addresses);
 -- Keep captured contact information when the owner did not select a
 -- verified ERPNext Contact. Do not label the phone record ERP-verified.
 if p_person is null and previous_person_erp is null and previous_person is not null then
   update public.erp_customer_contacts set fields=previous_person,synced_at=null
   where account_id=p_account and contact_id=p_contact;
 end if;
 if previous is not null and previous_erp is null and previous<>target then
   perform public.merge_customer_drafts(p_account,p_actor,previous,target);
 end if;
 return target;
end $$;
revoke all on function public.import_erp_customer(uuid,uuid,uuid,text,jsonb,jsonb,jsonb,boolean,uuid) from public,anon,authenticated;
grant execute on function public.import_erp_customer(uuid,uuid,uuid,text,jsonb,jsonb,jsonb,boolean,uuid) to service_role;

-- Non-financial customer/contact summary for the currently authorized phone.
create function public.crm_customer_preview(p_contact uuid)
returns jsonb language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select jsonb_build_object(
  'customer_name',e.customer_name,'verified',e.erpnext_customer_id is not null,
  'customer_type',e.fields->>'customer_type',
  'contact_name',coalesce(l.fields->>'full_name',nullif(concat_ws(' ',l.fields->>'first_name',l.fields->>'last_name'),'')),
  'designation',l.fields->>'designation','department',l.fields->>'department',
  'city',(select a.fields->>'city' from public.erp_customer_addresses a
   where a.account_id=e.account_id and a.customer_id=e.id and (a.source_contact_id=p_contact or a.erpnext_address_id=e.fields->>'customer_primary_address')
   order by (a.source_contact_id is not null) desc,a.id limit 1),
  'state',(select a.fields->>'state' from public.erp_customer_addresses a
   where a.account_id=e.account_id and a.customer_id=e.id and (a.source_contact_id=p_contact or a.erpnext_address_id=e.fields->>'customer_primary_address')
   order by (a.source_contact_id is not null) desc,a.id limit 1)
 ) from public.erp_customer_contacts l join public.erp_customers e on e.account_id=l.account_id and e.id=l.customer_id
 where l.contact_id=p_contact and (public.is_account_member(l.account_id,'admin') or public.has_sales_assignment(l.account_id,p_contact))
$$;
revoke all on function public.crm_customer_preview(uuid) from public,anon,authenticated;
grant execute on function public.crm_customer_preview(uuid) to authenticated;

notify pgrst,'reload schema';
commit;
