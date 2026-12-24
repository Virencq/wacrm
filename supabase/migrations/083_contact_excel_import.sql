begin;
create function public.import_contact_customer_draft(p_account uuid,p_actor uuid,p_contact uuid,p_capture jsonb,p_source text,p_notes text)
returns void language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare existing_name text; verified text; old_address jsonb; incoming_name text; incoming_address jsonb;
begin
 if not exists(select 1 from public.profiles where user_id=p_actor and account_id=p_account and account_role='owner') then raise exception 'Forbidden'; end if;
 perform pg_advisory_xact_lock(hashtextextended('customer-master:'||p_account::text,0));
 if not exists(select 1 from public.contacts where account_id=p_account and id=p_contact) then raise exception 'Contact unavailable'; end if;
 select e.customer_name,e.erpnext_customer_id,a.fields into existing_name,verified,old_address
 from public.erp_customer_contacts l join public.erp_customers e on e.account_id=l.account_id and e.id=l.customer_id
 left join public.erp_customer_addresses a on a.account_id=l.account_id and a.customer_id=l.customer_id and a.source_contact_id=l.contact_id
 where l.account_id=p_account and l.contact_id=p_contact;
 incoming_name:=p_capture->'customer'->>'customer_name';
 incoming_address:=p_capture->'address';
 if verified is not null then raise exception 'Verified customer'; end if;
 if existing_name is not null and incoming_name is not null and lower(trim(existing_name))<>lower(trim(incoming_name)) then raise exception 'Conflicting company'; end if;
 if exists(select 1 from jsonb_each_text(coalesce(old_address,'{}')) old where old.key in ('city','state','country') and incoming_address->>old.key is not null and lower(old.value)<>lower(incoming_address->>old.key)) then raise exception 'Conflicting location'; end if;
 perform public.capture_customer_draft(p_account,p_contact,jsonb_strip_nulls(p_capture),false);
 if p_source is not null or p_notes is not null then
   insert into public.contact_notes(account_id,user_id,contact_id,note_text)
   select p_account,p_actor,p_contact,concat_ws(E'\n',case when p_source is not null then 'Lead source: '||p_source end,p_notes)
   where not exists(select 1 from public.contact_notes where account_id=p_account and contact_id=p_contact and note_text=concat_ws(E'\n',case when p_source is not null then 'Lead source: '||p_source end,p_notes));
 end if;
end $$;
revoke all on function public.import_contact_customer_draft(uuid,uuid,uuid,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.import_contact_customer_draft(uuid,uuid,uuid,jsonb,text,text) to service_role;
notify pgrst,'reload schema';
commit;
