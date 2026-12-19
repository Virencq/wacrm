-- Extend, rather than replace, the existing CRM pipeline and AgentsOS contract.
begin;

alter table public.contacts add column if not exists phone_opted_out_at timestamptz;
alter table public.call_logs add column if not exists agentsos_link text;

-- Recover opt-outs and call deep links already received under migration 062.
update public.contacts c set phone_opted_out_at = x.opted_out_at
from (select account_id, contact_id, min(created_at) as opted_out_at
      from public.call_logs where provider='agentsos' and outcome='opt_out'
      group by account_id, contact_id) x
where c.id=x.contact_id and c.account_id=x.account_id and c.phone_opted_out_at is null;
update public.call_logs set agentsos_link=metadata->>'link'
where provider='agentsos' and agentsos_link is null and metadata ? 'link';
update public.deals d set follow_up_at=null
where d.status='open' and d.agentsos_link is not null and d.follow_up_at is not null
and exists (select 1 from public.contacts c where c.id=d.contact_id
  and c.account_id=d.account_id and c.phone_opted_out_at is not null);

-- Preserve suppression across contact deletion/re-import as well as ordinary edits.
-- The ledger has no browser-facing grants; agents use sales_phone_opt_out below.
create table if not exists public.sales_phone_opt_outs (
  account_id uuid not null references public.accounts(id) on delete cascade,
  phone_normalized text not null check (phone_normalized<>''),
  opted_out_at timestamptz not null,
  primary key(account_id,phone_normalized)
);
alter table public.sales_phone_opt_outs enable row level security;
revoke all on public.sales_phone_opt_outs from public,anon,authenticated;
grant select on public.sales_phone_opt_outs to service_role;
insert into public.sales_phone_opt_outs(account_id,phone_normalized,opted_out_at)
select account_id,phone_normalized,phone_opted_out_at from public.contacts
where phone_normalized<>'' and phone_opted_out_at is not null
on conflict(account_id,phone_normalized) do nothing;

create or replace function public.preserve_phone_opt_out() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare normalized text := regexp_replace(new.phone,'[^0-9]','','g'); prior timestamptz;
begin
  if tg_op='UPDATE' and old.phone_opted_out_at is not null and new.phone_opted_out_at is null then
    raise exception 'Phone opt-out requires an explicit consent review' using errcode='42501';
  end if;
  if normalized<>'' then
    select opted_out_at into prior from public.sales_phone_opt_outs
      where account_id=new.account_id and phone_normalized=normalized;
    new.phone_opted_out_at:=coalesce(prior,new.phone_opted_out_at);
    if new.phone_opted_out_at is not null then
      insert into public.sales_phone_opt_outs(account_id,phone_normalized,opted_out_at)
        values(new.account_id,normalized,new.phone_opted_out_at)
        on conflict(account_id,phone_normalized) do nothing;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.preserve_phone_opt_out() from public,anon,authenticated;
drop trigger if exists preserve_phone_opt_out on public.contacts;
create trigger preserve_phone_opt_out before insert or update of phone,phone_opted_out_at on public.contacts
for each row execute function public.preserve_phone_opt_out();

-- CRM members may read the operational call history; integration writes remain
-- server-only. Viewers do not have access to private call records.
drop policy if exists call_logs_member_read on public.call_logs;
create policy call_logs_member_read on public.call_logs for select to authenticated
  using (public.is_account_member(account_id,'agent'));
grant select on public.call_logs to authenticated;

-- An immutable history of CRM changes and explicitly completed follow-ups.
-- Snapshot identifiers are intentionally retained even if a deal or member is removed.
create table if not exists public.sales_activity (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.accounts(id) on delete cascade,
  deal_id uuid not null,
  actor_profile_id uuid,
  actor_name text,
  kind text not null check (kind in ('created','changed','deleted','follow_up_completed','follow_up_rescheduled')),
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists sales_activity_account_created on public.sales_activity(account_id,created_at desc,id);
create index if not exists sales_activity_deal_created on public.sales_activity(account_id,deal_id,created_at desc);
create index if not exists sales_activity_actor_created on public.sales_activity(account_id,actor_profile_id,created_at desc);
alter table public.sales_activity enable row level security;
revoke all on public.sales_activity from public,anon,authenticated;
grant select on public.sales_activity to authenticated;
grant select,insert on public.sales_activity to service_role;
drop policy if exists sales_activity_member_read on public.sales_activity;
create policy sales_activity_member_read on public.sales_activity for select to authenticated
using (public.is_account_member(account_id,'admin') or (
  public.is_account_member(account_id,'agent') and exists (
    select 1 from public.deals d join public.profiles p on p.id=d.assigned_to
    where d.id=sales_activity.deal_id and d.account_id=sales_activity.account_id
      and p.account_id=d.account_id and p.user_id=auth.uid()
  )
));

-- Keep new/edited relationships inside the same account even for service-role
-- writes. Check references on insert and when changed; preserve legacy deals.
create or replace function public.check_sales_deal_scope() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if tg_op='UPDATE' and new.account_id is distinct from old.account_id then
    raise exception 'Cannot transfer a sales deal between accounts' using errcode='42501';
  end if;
  if tg_op='INSERT' or new.pipeline_id is distinct from old.pipeline_id
     or new.stage_id is distinct from old.stage_id then
    if not exists (select 1 from public.pipelines p join public.pipeline_stages s on s.pipeline_id=p.id
      where p.account_id=new.account_id and p.id=new.pipeline_id and s.id=new.stage_id) then
      raise exception 'Pipeline or stage is outside the account' using errcode='42501';
    end if;
  end if;
  if new.contact_id is not null and (tg_op='INSERT' or new.contact_id is distinct from old.contact_id) then
    if not exists (select 1 from public.contacts c where c.id=new.contact_id and c.account_id=new.account_id) then
      raise exception 'Contact is outside the account' using errcode='42501';
    end if;
  end if;
  if new.assigned_to is not null and (tg_op='INSERT' or new.assigned_to is distinct from old.assigned_to) then
    if not exists (select 1 from public.profiles p where p.id=new.assigned_to and p.account_id=new.account_id and p.account_role in ('agent','admin','owner')) then
      raise exception 'Assignee is not a sales member of the account' using errcode='42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.check_sales_deal_scope() from public,anon,authenticated;
drop trigger if exists check_sales_deal_scope on public.deals;
create trigger check_sales_deal_scope before insert or update on public.deals
for each row execute function public.check_sales_deal_scope();

create or replace function public.audit_sales_deal() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare a uuid; d uuid; actor uuid; actor_label text; k text; details jsonb;
begin
  if tg_op='DELETE' then
    a:=old.account_id; d:=old.id; k:='deleted';
    details:=jsonb_build_object('title',old.title,'assigned_to',old.assigned_to,'status',old.status,'follow_up_at',old.follow_up_at);
  elsif tg_op='INSERT' then
    a:=new.account_id; d:=new.id; k:='created';
    details:=jsonb_build_object('title',new.title,'assigned_to',new.assigned_to,'status',new.status,'follow_up_at',new.follow_up_at);
  else
    if row(old.assigned_to,old.stage_id,old.status,old.follow_up_at)
       is not distinct from row(new.assigned_to,new.stage_id,new.status,new.follow_up_at) then return new; end if;
    a:=new.account_id; d:=new.id; k:='changed';
    details:=jsonb_build_object('title',new.title,
      'before',jsonb_build_object('assigned_to',old.assigned_to,'stage_id',old.stage_id,'status',old.status,'follow_up_at',old.follow_up_at),
      'after',jsonb_build_object('assigned_to',new.assigned_to,'stage_id',new.stage_id,'status',new.status,'follow_up_at',new.follow_up_at));
  end if;
  select id,full_name into actor,actor_label from public.profiles where account_id=a and user_id=auth.uid();
  -- Account cascades may delete deals after the account has disappeared.
  if exists (select 1 from public.accounts where id=a) then
    insert into public.sales_activity(account_id,deal_id,actor_profile_id,actor_name,kind,detail)
    values(a,d,actor,actor_label,k,details);
  end if;
  return null;
end $$;
revoke all on function public.audit_sales_deal() from public,anon,authenticated;
drop trigger if exists audit_sales_deal on public.deals;
create trigger audit_sales_deal after insert or update or delete on public.deals
for each row execute function public.audit_sales_deal();

-- A departed or read-only member is no longer a valid sales assignee.
-- Clear assignments without deleting opportunities or their audit history.
create or replace function public.release_sales_assignments() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if new.account_id is distinct from old.account_id or new.account_role='viewer' then
    update public.deals set assigned_to=null where account_id=old.account_id and assigned_to=old.id and status='open';
  end if;
  return new;
end $$;
revoke all on function public.release_sales_assignments() from public,anon,authenticated;
drop trigger if exists release_sales_assignments on public.profiles;
create trigger release_sales_assignments after update of account_id,account_role on public.profiles
for each row execute function public.release_sales_assignments();
update public.deals d set assigned_to=null where d.status='open' and d.assigned_to is not null
  and not exists (select 1 from public.profiles p where p.id=d.assigned_to and p.account_id=d.account_id and p.account_role in ('agent','owner','admin'));

-- An employee can record the customer's opt-out without a voice call.
-- Clearing opt-outs requires a separate reviewed consent workflow.
create or replace function public.sales_phone_opt_out(p_contact uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare m public.profiles%rowtype; c public.contacts%rowtype;
begin
  select * into m from public.profiles where user_id=auth.uid();
  if m.id is null or m.account_role not in ('owner','admin','agent') then
    raise exception 'Sales access required' using errcode='42501';
  end if;
  select * into c from public.contacts where id=p_contact and account_id=m.account_id for update;
  if c.id is null then raise exception 'Contact unavailable' using errcode='42501'; end if;
  if c.phone_opted_out_at is not null then return; end if;
  update public.contacts set phone_opted_out_at=now() where id=c.id and account_id=m.account_id;
  update public.deals set follow_up_at=null where account_id=m.account_id and contact_id=c.id
    and status='open' and agentsos_link is not null;
  insert into public.contact_notes(account_id,user_id,contact_id,note_text)
    values(m.account_id,m.user_id,c.id,'Phone opt-out recorded. Do not place outbound calls to this contact.');
end $$;
revoke all on function public.sales_phone_opt_out(uuid) from public,anon,authenticated;
grant execute on function public.sales_phone_opt_out(uuid) to authenticated;

-- Explicit completion/reschedule is different from just editing a date.
-- Record who did the work and what they achieved; stale browser actions fail.
create or replace function public.sales_follow_up_action(
  p_deal uuid,p_expected_due timestamptz,p_action text,p_note text,p_next_due timestamptz default null
) returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare member public.profiles%rowtype; deal public.deals%rowtype;
begin
  select * into member from public.profiles where user_id=auth.uid();
  if member.id is null or member.account_role not in ('owner','admin','agent') then
    raise exception 'Sales access required' using errcode='42501';
  end if;
  if p_action is null or p_action not in ('complete','reschedule')
    or p_note is null or length(trim(p_note)) not between 1 and 3000
    or (p_action='reschedule' and p_next_due is null)
    or (p_next_due is not null and p_next_due<=now()) then
    raise exception 'Enter an outcome and a future date when rescheduling' using errcode='22023';
  end if;
  select * into deal from public.deals where id=p_deal and account_id=member.account_id for update;
  if deal.id is null or (member.account_role='agent' and deal.assigned_to is distinct from member.id) then
    raise exception 'Deal is not assigned to you' using errcode='42501';
  end if;
  if deal.status is distinct from 'open' or deal.follow_up_at is distinct from p_expected_due then
    raise exception 'Deal changed; refresh before retrying' using errcode='40001';
  end if;
  if p_next_due is not null and p_next_due is not distinct from deal.follow_up_at then
    raise exception 'Choose a different next follow-up date' using errcode='22023';
  end if;
  if p_action='complete' and deal.follow_up_at is null then
    raise exception 'This deal has no scheduled follow-up to complete' using errcode='22023';
  end if;
  update public.deals set follow_up_at=p_next_due where id=deal.id and account_id=member.account_id;
  insert into public.sales_activity(account_id,deal_id,actor_profile_id,actor_name,kind,detail)
  values(member.account_id,deal.id,member.id,member.full_name,
    case when p_action='complete' then 'follow_up_completed' else 'follow_up_rescheduled' end,
    jsonb_build_object('title',deal.title,'note',trim(p_note),'previous_due',deal.follow_up_at,'next_due',p_next_due));
end $$;
revoke all on function public.sales_follow_up_action(uuid,timestamptz,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.sales_follow_up_action(uuid,timestamptz,text,text,timestamptz) to authenticated;

-- The owner sees the whole account; agents see their own work. Exact totals
-- are calculated in SQL (not from a capped browser query). Queue is paginated.
create or replace function public.sales_workspace(p_days integer,p_filter text default 'all',p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare m public.profiles%rowtype; manager boolean; result jsonb; since timestamptz;
begin
  select * into m from public.profiles where user_id=auth.uid();
  if m.id is null or m.account_role not in ('owner','admin','agent') then
    raise exception 'Sales access required' using errcode='42501';
  end if;
  manager:=m.account_role in ('owner','admin');
  if p_days is null or p_days not in (1,7,30,90) or p_filter is null
    or p_filter not in ('all','due','unscheduled','unassigned') or p_offset is null or p_offset<0 then
    raise exception 'Invalid sales workspace filter' using errcode='22023';
  end if;
  since:=now()-make_interval(days=>p_days);
  with visible as (
    select d.* from public.deals d where d.account_id=m.account_id and (manager or d.assigned_to=m.id)
  ), open_deals as (
    select * from visible where status='open'
  ), filtered as (
    select * from open_deals d where p_filter='all'
      or (p_filter='due' and d.follow_up_at<=now())
      or (p_filter='unscheduled' and d.follow_up_at is null)
      or (p_filter='unassigned' and d.assigned_to is null)
  ), queue as (
    select d.id,d.title,d.contact_id,d.follow_up_at,d.assigned_to,d.agentsos_link,d.pipeline_id,
      c.name as contact_name,c.phone,c.phone_opted_out_at,
      p.full_name as assignee,s.name as stage
    from filtered d
    left join public.contacts c on c.id=d.contact_id and c.account_id=m.account_id
    left join public.profiles p on p.id=d.assigned_to and p.account_id=m.account_id
    left join public.pipelines l on l.id=d.pipeline_id and l.account_id=m.account_id
    left join public.pipeline_stages s on s.id=d.stage_id and s.pipeline_id=l.id
    order by (case when d.follow_up_at<=now() then 0 when d.follow_up_at is null then 1 else 2 end),d.follow_up_at,d.id
    limit 25 offset p_offset
  ), team as (
    select p.id,coalesce(nullif(p.full_name,''),p.email) as name,
      (select count(*) from open_deals d where d.assigned_to=p.id) as open,
      (select count(*) from open_deals d where d.assigned_to=p.id and d.follow_up_at<=now()) as due,
      (select count(*) from open_deals d where d.assigned_to=p.id and d.follow_up_at is null) as unscheduled,
      (select count(*) from visible d where d.assigned_to=p.id and d.status='won' and d.closed_at>=since) as won,
      (select count(*) from public.sales_activity e where e.account_id=m.account_id and e.actor_profile_id=p.id
        and e.kind='follow_up_completed' and e.created_at>=since) as completed
    from public.profiles p where p.account_id=m.account_id and p.account_role in ('owner','admin','agent') and (manager or p.id=m.id)
  ), recent as (
    select e.id,e.deal_id,e.actor_profile_id,e.actor_name,e.kind,e.detail,e.created_at
    from public.sales_activity e where e.account_id=m.account_id and (manager or e.actor_profile_id=m.id)
      and e.created_at>=since order by e.created_at desc,e.id desc limit 20
  )
  select jsonb_build_object(
    'open',(select count(*) from open_deals),
    'due',(select count(*) from open_deals where follow_up_at<=now()),
    'unscheduled',(select count(*) from open_deals where follow_up_at is null),
    'unassigned',(select count(*) from open_deals where assigned_to is null),
    'won',(select count(*) from visible where status='won' and closed_at>=since),
    'lost',(select count(*) from visible where status='lost' and closed_at>=since),
    'calls',case when manager then (select count(*) from public.call_logs where account_id=m.account_id and provider='agentsos' and created_at>=since) else null end,
    'queue_total',(select count(*) from filtered),
    'queue',coalesce((select jsonb_agg(to_jsonb(q) order by (case when q.follow_up_at<=now() then 0 when q.follow_up_at is null then 1 else 2 end),q.follow_up_at,q.id) from queue q),'[]'::jsonb),
    'team',coalesce((select jsonb_agg(to_jsonb(t) order by t.name,t.id) from team t),'[]'::jsonb),
    'activity',coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc,r.id desc) from recent r),'[]'::jsonb)
  ) into result;
  return result;
end $$;
revoke all on function public.sales_workspace(integer,text,integer) from public,anon,authenticated;
grant execute on function public.sales_workspace(integer,text,integer) to authenticated;

-- Caller's contact consent and CRM state in one account-scoped snapshot.
-- An unknown number does NOT imply consent; AgentsOS owns that decision.
create or replace function public.agentsos_contact_context(a uuid,tel text)
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
  select coalesce((
    select jsonb_build_object(
      'contact',jsonb_build_object('id',c.id,'phone',c.phone,'name',c.name,'company',c.company,'email',c.email,
        'phone_opted_out_at',c.phone_opted_out_at),
      'phone_opted_out',c.phone_opted_out_at is not null,
      'open_deals',coalesce((select jsonb_agg(to_jsonb(d)) from (
        select x.id,x.title,x.status,x.follow_up_at,x.assigned_to,x.notes,s.name as stage,p.name as pipeline
        from public.deals x join public.pipelines p on p.id=x.pipeline_id and p.account_id=a
        join public.pipeline_stages s on s.id=x.stage_id and s.pipeline_id=p.id
        where x.account_id=a and x.contact_id=c.id and x.status='open'
        order by x.follow_up_at nulls last,x.id limit 50
      ) d),'[]'::jsonb),
      'latest_call',(select jsonb_build_object('status',l.status,'outcome',l.outcome,'summary',l.summary,
        'started_at',l.started_at,'created_at',l.created_at,'link',l.agentsos_link)
        from public.call_logs l where l.account_id=a and l.contact_id=c.id order by l.created_at desc,l.id desc limit 1)
    ) from public.contacts c where c.account_id=a and c.phone_normalized=substr(tel,2)
  ),jsonb_build_object('contact',null,'phone_opted_out',exists(select 1 from public.sales_phone_opt_outs where account_id=a and phone_normalized=substr(tel,2)),'open_deals','[]'::jsonb,'latest_call',null));
$$;
revoke all on function public.agentsos_contact_context(uuid,text) from public,anon,authenticated;
grant execute on function public.agentsos_contact_context(uuid,text) to service_role;

-- Backward compatible event processor with opt-out and richer call metadata.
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
  opted_out timestamptz;
  call_status text := coalesce(body->>'status','completed');
  follow_up_applied boolean := false;
  prior_due timestamptz;
  follow_deal uuid := (body->>'follow_up_deal_id')::uuid;
begin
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
  if target in ('new','qualified') and call_status='completed' and opted_out is null then
    select id into strict pipeline from pipelines where account_id=a and lower(trim(name))='sales pipeline';
    select id into strict first_stage from pipeline_stages where pipeline_id=pipeline and lower(trim(name))='new lead';
    if target='qualified' then
      select id into strict qualified_stage from pipeline_stages where pipeline_id=pipeline and lower(trim(name))='qualified';
    end if;
  end if;
  if pipeline is not null and opted_out is null then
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
      insert into deals(account_id,user_id,pipeline_id,stage_id,contact_id,assigned_to,title,status,value,currency,notes,follow_up_at,agentsos_link)
      values(a,actor,pipeline,coalesce(qualified_stage,first_stage),person,rep,
        coalesce(body->>'product','Phone enquiry'),'open',0,(select default_currency from accounts where id=a),details,next_due,body->>'link') returning id into deal_id;
    else
      update deals set assigned_to=rep,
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
  if follow_deal is not null and target='note' and call_status='completed' and opted_out is null then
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
revoke all on function public.agentsos_call_v1(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.agentsos_call_v1(uuid,jsonb) to service_role;

-- Do not discard sales history and suppression data on account-join.
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM call_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM sales_activity WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM sales_phone_opt_outs WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;

notify pgrst,'reload schema';
commit;
