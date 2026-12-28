-- Assign selected contacts to an existing sales employee without copying customer data.
-- Version 090 was accidentally shared by this feature and browser caller attribution.
-- Reapply both idempotent definitions so either previously recorded 090 is safe.
begin;
create or replace function public.assign_contacts_to_sales(
  p_contact_ids uuid[], p_employee_id uuid, p_note text default null
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
declare
  me public.profiles%rowtype;
  customer public.contacts%rowtype;
  existing public.deals%rowtype;
  contact_id_arg uuid;
  sales_pipeline uuid;
  new_stage uuid;
  open_count integer;
  created_count integer := 0;
  assigned_count integer := 0;
  unchanged_count integer := 0;
  skipped_count integer := 0;
  skipped jsonb := '[]'::jsonb;
  reason text;
  instruction text := nullif(btrim(p_note), '');
begin
  select * into me from public.profiles where user_id = auth.uid() and account_role = 'owner';
  if me.id is null then
    raise exception 'Only the account owner can assign customers' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_contact_ids), 0) not between 1 and 25
    or array_position(p_contact_ids, null::uuid) is not null
    or length(instruction) > 1000 then
    raise exception 'Select 1 to 25 customers and use at most 1000 characters for instructions' using errcode = '22023';
  end if;
  -- Use the same account lock as AgentsOS call ingestion.
  perform pg_advisory_xact_lock(hashtextextended('agentsos:' || me.account_id::text, 0));
  perform 1 from public.profiles
    where id = p_employee_id and account_id = me.account_id and account_role = 'agent'
    for share;
  if not found then
    raise exception 'Select a sales employee in your account' using errcode = '22023';
  end if;
  for contact_id_arg in select distinct x from unnest(p_contact_ids) as t(x) order by x loop
    reason := null;
    select * into customer from public.contacts
      where id = contact_id_arg and account_id = me.account_id for update;
    if not found then
      reason := 'Customer unavailable';
    elsif customer.phone_opted_out_at is not null then
      reason := 'Customer opted out of calls';
    elsif nullif(btrim(customer.phone), '') is null then
      reason := 'No phone number';
    else
      -- Lock any existing opportunity, including deals outside the sales pipeline.
      perform 1 from public.deals where account_id = me.account_id
        and contact_id = customer.id and status = 'open' order by id for update;
      select count(*) into open_count from public.deals where account_id = me.account_id
        and contact_id = customer.id and status = 'open';
      if open_count > 1 then
        reason := 'Multiple open deals; assign the correct deal from Pipelines';
      elsif open_count = 1 then
        select * into strict existing from public.deals where account_id = me.account_id
          and contact_id = customer.id and status = 'open';
        if existing.assigned_to = p_employee_id and existing.follow_up_at is not null
          and (instruction is null or strpos(coalesce(existing.notes,''), 'Owner instruction: ' || instruction) > 0) then
          unchanged_count := unchanged_count + 1;
        else
          update public.deals set assigned_to = p_employee_id,
            follow_up_at = coalesce(follow_up_at, now()),
            notes = case when instruction is null or strpos(coalesce(notes,''), 'Owner instruction: ' || instruction) > 0
              then notes else concat_ws(E'\n\n', nullif(notes,''), 'Owner instruction: ' || instruction) end,
            updated_at = now()
          where id = existing.id and account_id = me.account_id;
          assigned_count := assigned_count + 1;
        end if;
      else
        if sales_pipeline is null then
          select id into strict sales_pipeline from public.pipelines
            where account_id = me.account_id and lower(btrim(name)) = 'sales pipeline';
          select id into strict new_stage from public.pipeline_stages
            where pipeline_id = sales_pipeline and lower(btrim(name)) = 'new lead';
        end if;
        insert into public.deals(account_id,user_id,pipeline_id,stage_id,contact_id,assigned_to,title,status,value,currency,notes,follow_up_at)
        values(me.account_id,auth.uid(),sales_pipeline,new_stage,customer.id,p_employee_id,
          left(coalesce(nullif(btrim(customer.company),''),nullif(btrim(customer.name),''),customer.phone),200),
          'open',0,(select default_currency from public.accounts where id=me.account_id),
          case when instruction is null then null else 'Owner instruction: ' || instruction end,now());
        created_count := created_count + 1;
      end if;
    end if;
    if reason is not null then
      skipped_count := skipped_count + 1;
      skipped := skipped || jsonb_build_array(jsonb_build_object('contact_id',contact_id_arg,'reason',reason));
    end if;
  end loop;
  return jsonb_build_object('created',created_count,'assigned',assigned_count,'unchanged',unchanged_count,
    'skipped',skipped_count,'issues',skipped);
exception when no_data_found or too_many_rows then
  raise exception 'Configure one Sales Pipeline with one New Lead stage before assigning new customers' using errcode = '22023';
end;
$$;
revoke all on function public.assign_contacts_to_sales(uuid[],uuid,text) from public, anon;
grant execute on function public.assign_contacts_to_sales(uuid[],uuid,text) to authenticated;

-- Reconcile browser caller attribution for databases that recorded the other 090.
create or replace function public.agentsos_call_v1(a uuid,body jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare result jsonb; replay boolean; payload jsonb; dialer uuid;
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
 -- Attribute only new manual calls with an authenticated account member, never the current lead assignee.
 if not replay and body->>'dialed_by' is not null and body->>'deal_id' is not null then
   select id into dialer from public.profiles where account_id=a and user_id=(body->>'dialed_by')::uuid
     and account_role in ('agent','owner','admin');
   if dialer is not null then
     result:=result || jsonb_build_object('dialed_by',dialer);
     update public.call_logs set metadata=result
       where account_id=a and provider='agentsos' and provider_call_id=body->>'event_id';
   end if;
 end if;
 return result;
end $$;
revoke all on function public.agentsos_call_v1(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.agentsos_call_v1(uuid,jsonb) to service_role;


notify pgrst, 'reload schema';
commit;
