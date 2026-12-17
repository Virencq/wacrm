-- Requires 061_call_logs.sql. Run once in WACRM Supabase SQL Editor.
begin;
alter table public.deals add column if not exists follow_up_at timestamptz;
alter table public.deals add column if not exists agentsos_link text;
create index if not exists deals_follow_up_due on public.deals(account_id,follow_up_at)
  where follow_up_at is not null and status='open';

create or replace function public.agentsos_call_v1(a uuid, body jsonb)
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
  log_id uuid;
  existing jsonb;
  details text := body->>'summary';
  next_due timestamptz := (body->>'follow_up')::timestamptz;
  target text := body->>'stage';
  result jsonb;
begin
  select owner_user_id into strict actor from accounts where id=a;
  -- Serialise deliveries per account, including concurrent calls for one contact.
  perform pg_advisory_xact_lock(hashtextextended('agentsos:'||a::text,0));
  select metadata into existing from call_logs where account_id=a and provider='agentsos'
    and provider_call_id=event_key;
  if found then
    if existing->>'event_id' is distinct from event_key then raise exception 'event conflict'; end if;
    return existing;
  end if;
  if target in ('new','qualified') then
    select id into strict pipeline from pipelines where account_id=a and lower(trim(name))='sales pipeline';
    select id into strict first_stage from pipeline_stages where pipeline_id=pipeline and lower(trim(name))='new lead';
    if target='qualified' then
      select id into strict qualified_stage from pipeline_stages where pipeline_id=pipeline and lower(trim(name))='qualified';
    end if;
  end if;
  select id into person from contacts where account_id=a and phone_normalized=substr(tel,2) for update;
  if person is null then
    insert into contacts(account_id,user_id,phone,name,company,email)
      values(a,actor,tel,coalesce(body->>'name',tel),body->>'company',body->>'email') returning id into person;
  else
    update contacts set name=case when coalesce(name,'') in ('',phone) then coalesce(body->>'name',name) else name end,
      company=coalesce(nullif(company,''),body->>'company'),email=coalesce(nullif(email,''),body->>'email')
      where account_id=a and id=person;
  end if;
  if pipeline is not null then
    -- Keep a single active sales opportunity. Never reopen closed deals.
    select id,assigned_to into deal_id,rep from deals where account_id=a and pipeline_id=pipeline
      and contact_id=person and status='open' order by created_at desc,id limit 1 for update;
    if rep is null then
      select p.id into rep from profiles p where p.account_id=a and p.account_role in ('agent','owner')
        order by case when p.account_role='agent' then 0 else 1 end,
        (select count(*) from deals d where d.account_id=a and d.status='open' and d.assigned_to=p.id),p.id limit 1;
    end if;
    if deal_id is null then
      insert into deals(account_id,user_id,pipeline_id,stage_id,contact_id,assigned_to,title,status,value,currency,notes,follow_up_at,agentsos_link)
      values(a,actor,pipeline,coalesce(qualified_stage,first_stage),person,rep,
        coalesce(body->>'product','Phone enquiry'),'open',0,'INR',details,next_due,body->>'link') returning id into deal_id;
    else
      update deals set assigned_to=rep,
        stage_id=case when stage_id=first_stage then coalesce(qualified_stage,first_stage) else stage_id end,
        notes=concat_ws(E'\n\n',nullif(notes,''),details), agentsos_link=body->>'link',
        follow_up_at=coalesce(follow_up_at,next_due),updated_at=now()
        where id=deal_id and account_id=a and status='open';
    end if;
  elsif target='opt_out' then
    update deals set follow_up_at=null where account_id=a and contact_id=person and status='open' and agentsos_link is not null;
  end if;
  insert into contact_notes(account_id,user_id,contact_id,note_text) values(a,actor,person,details);
  result := jsonb_build_object('event_id',event_key,'contact_id',person,'deal_id',deal_id,'assigned_to',rep,'link',body->>'link');
  insert into call_logs(account_id,user_id,contact_id,provider,provider_call_id,status,outcome,summary,started_at,metadata)
    values(a,actor,person,'agentsos',event_key,'completed',target,details,(body->>'started_at')::timestamptz,result)
    returning id into log_id;
  return result;
end $$;
revoke all on function public.agentsos_call_v1(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.agentsos_call_v1(uuid,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
