-- Auto-update the originating open deal from recorded AgentsOS manual/softphone calls.
-- Preserves all existing inbound/outbound AI call behavior when body->>'deal_id' is null.
begin;

create or replace function public.agentsos_call_v1_internal_079(a uuid, body jsonb)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  event_key text := body->>'event_id';
  tel text := body->>'phone';
  actor uuid;
  person uuid;
  pipeline uuid;
  first_stage uuid;
  qualified_stage uuid;
  rep uuid;
  deal_id uuid;
  explicit_deal uuid := (body->>'deal_id')::uuid;
  log_id uuid;
  existing jsonb;
  details text := body->>'summary';
  product_title text := nullif(trim(body->>'product'),'');
  next_due timestamptz := (body->>'follow_up')::timestamptz;
  target text := body->>'stage';
  result jsonb;
  opted_out timestamptz;
  call_status text := coalesce(body->>'status','completed');
  follow_up_applied boolean := false;
  prior_due timestamptz;
  follow_deal uuid := (body->>'follow_up_deal_id')::uuid;
begin
  if body->>'lead_temperature' is not null and body->>'lead_temperature' not in ('hot','warm','cold') then
    raise exception 'invalid lead temperature';
  end if;
  select owner_user_id into strict actor from accounts where id=a;
  -- Serialise deliveries per account, including concurrent calls for one contact.
  perform pg_advisory_xact_lock(hashtextextended('agentsos:'||a::text,0));
  select l.metadata,c.phone_normalized into existing,tel from call_logs l
    join contacts c on c.id=l.contact_id and c.account_id=a
    where l.account_id=a and l.provider='agentsos' and l.provider_call_id=event_key;
  if found then
    if existing->>'event_id' is distinct from event_key or tel is distinct from substr(body->>'phone',2) then raise exception 'event conflict'; end if;
    return existing;
  end if;
  tel := body->>'phone';
  select id,phone_opted_out_at into person,opted_out from contacts
    where account_id=a and phone_normalized=substr(tel,2) for update;
  if person is null then
    insert into contacts(account_id,user_id,phone,name,company,email)
      values(a,actor,tel,coalesce(body->>'name',tel),body->>'company',body->>'email')
      on conflict(account_id,phone_normalized) where phone_normalized<>'' do nothing
      returning id,phone_opted_out_at into person,opted_out;
    if person is null then
      select id,phone_opted_out_at into strict person,opted_out from contacts
        where account_id=a and phone_normalized=substr(tel,2) for update;
    end if;
  else
    update contacts set name=case when coalesce(name,'') in ('',phone) then coalesce(body->>'name',name) else name end,
      company=coalesce(nullif(company,''),body->>'company'),email=coalesce(nullif(email,''),body->>'email')
      where account_id=a and id=person;
  end if;
  -- Never start a fresh sales follow-up after an opt-out. Late call
  -- deliveries still become historical notes and call records.
  if target='opt_out' then
    update contacts set phone_opted_out_at=coalesce(phone_opted_out_at,now())
      where account_id=a and id=person;
    opted_out:=coalesce(opted_out,now());
  end if;
  if explicit_deal is not null then
    -- Manual/softphone calls always bind back to the exact open deal owned by this contact.
    select d.id,d.assigned_to,d.follow_up_at into deal_id,rep,prior_due
      from deals d
      where d.account_id=a and d.contact_id=person and d.id=explicit_deal and d.status='open'
      for update;
    if deal_id is not null then
      update deals set
        notes=concat_ws(E'\n\n',nullif(notes,''),details),
        agentsos_link=coalesce(body->>'link',agentsos_link),
        lead_temperature=case when opted_out is null then coalesce(lead_temperature,body->>'lead_temperature') else lead_temperature end,
        follow_up_at=case
          when target='opt_out' then null
          when call_status='completed' and opted_out is null and next_due is not null and next_due > now() then next_due
          else follow_up_at
        end,
        updated_at=now()
        where id=deal_id and account_id=a and status='open';
      if call_status='completed' and opted_out is null and next_due is not null and next_due > now() and next_due is distinct from prior_due then
        follow_up_applied:=true;
      end if;
      insert into sales_activity(account_id,deal_id,actor_name,kind,detail)
      values(a,deal_id,'AgentsOS',
        case when call_status='completed' then 'follow_up_completed' else 'changed' end,
        jsonb_build_object(
          'title',(select title from deals where id=deal_id and account_id=a),
          'note',details,
          'status',call_status,
          'duration_seconds',coalesce((body->>'duration_seconds')::integer,0),
          'previous_due',prior_due,
          'next_due',case when follow_up_applied then next_due else null end,
          'event_id',event_key
        ));
    end if;
  end if;
  if deal_id is null and target in ('new','qualified') and call_status='completed' and opted_out is null then
    select id into strict pipeline from pipelines where account_id=a and lower(trim(name))='sales pipeline';
    select id into strict first_stage from pipeline_stages where pipeline_id=pipeline and lower(trim(name))='new lead';
    if target='qualified' then
      select id into strict qualified_stage from pipeline_stages where pipeline_id=pipeline and lower(trim(name))='qualified';
    end if;
  end if;
  if deal_id is null and pipeline is not null and opted_out is null then
    -- Keep a single active sales opportunity. Never reopen closed deals.
    select id,assigned_to into deal_id,rep from deals where account_id=a and pipeline_id=pipeline
      and contact_id=person and status='open' order by created_at desc,id limit 1 for update;
    if rep is not null and not exists(select 1 from profiles where id=rep and account_id=a
       and account_role in ('agent','owner','admin')) then rep:=null; end if;
    if rep is null then
      select p.id into rep from profiles p where p.account_id=a and p.account_role in ('agent','owner','admin')
        order by case when p.account_role='agent' then 0 else 1 end,
        (select count(*) from deals d where d.account_id=a and d.status='open' and d.assigned_to=p.id),p.id limit 1;
    end if;
    if deal_id is null then
      insert into deals(account_id,user_id,pipeline_id,stage_id,contact_id,assigned_to,title,status,value,currency,notes,follow_up_at,agentsos_link,lead_temperature)
      values(a,actor,pipeline,coalesce(qualified_stage,first_stage),person,rep,
        coalesce(nullif(trim(body->>'deal_title'),''),product_title,'Phone enquiry'),'open',0,(select default_currency from accounts where id=a),details,next_due,body->>'link',body->>'lead_temperature') returning id into deal_id;
    else
      update deals set assigned_to=rep,
        title=case when agentsos_link is not null and lower(trim(title))='phone enquiry'
          then coalesce(nullif(trim(body->>'deal_title'),''),product_title,title) else title end,
        lead_temperature=coalesce(lead_temperature,body->>'lead_temperature'),
        stage_id=case when stage_id=first_stage then coalesce(qualified_stage,first_stage) else stage_id end,
        notes=concat_ws(E'\n\n',nullif(notes,''),details), agentsos_link=coalesce(body->>'link',agentsos_link),
        follow_up_at=coalesce(follow_up_at,next_due),updated_at=now()
        where id=deal_id and account_id=a and status='open';
    end if;
  elsif target='opt_out' then
    update deals set follow_up_at=null where account_id=a and contact_id=person and status='open' and agentsos_link is not null;
  end if;
  -- Explicit callback reconciliation uses optimistic concurrency: the
  -- AI worker may only complete the exact reminder it originally read.
  if explicit_deal is null and follow_deal is not null and target='note' and call_status='completed' and opted_out is null then
    select id,assigned_to,follow_up_at into deal_id,rep,prior_due from deals
      where account_id=a and contact_id=person and id=follow_deal and status='open' for update;
    if deal_id is not null and prior_due is not null
      and prior_due=(body->>'expected_follow_up_at')::timestamptz
      and next_due is distinct from prior_due then
      update deals set follow_up_at=next_due,agentsos_link=coalesce(body->>'link',agentsos_link)
        where account_id=a and id=deal_id;
      insert into sales_activity(account_id,deal_id,actor_name,kind,detail)
      values(a,deal_id,'AgentsOS','follow_up_completed',jsonb_build_object('title',(select title from deals where id=deal_id and account_id=a),'note',details,
        'previous_due',prior_due,'next_due',next_due,'event_id',event_key));
      follow_up_applied:=true;
    end if;
  end if;
  insert into contact_notes(account_id,user_id,contact_id,note_text) values(a,actor,person,concat('AgentsOS call · ',target,E'\n',details));
  result := jsonb_build_object('event_id',event_key,'contact_id',person,'deal_id',deal_id,'assigned_to',rep,'link',body->>'link','phone_opted_out',opted_out is not null,'follow_up_applied',follow_up_applied);
  insert into call_logs(account_id,user_id,contact_id,provider,provider_call_id,status,outcome,summary,started_at,ended_at,duration_seconds,agentsos_link,metadata)
    values(a,actor,person,'agentsos',event_key,call_status,target,details,(body->>'started_at')::timestamptz,
      (body->>'ended_at')::timestamptz,coalesce((body->>'duration_seconds')::integer,0),body->>'link',result)
    returning id into log_id;
  return result;
end $$;

revoke all on function public.agentsos_call_v1_internal_079(uuid,jsonb) from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
