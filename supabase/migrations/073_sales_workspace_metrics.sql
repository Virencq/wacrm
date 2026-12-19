begin;
-- All counts are scoped to the caller's workspace. Agents receive only their own row.
create function public.sales_daily_activity() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
declare me public.profiles%rowtype; result jsonb;
 day_start timestamptz := date_trunc('day',now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
begin
 select * into me from public.profiles where user_id=auth.uid();
 if me.id is null or me.account_role not in ('owner','admin','agent') then
   raise exception 'Sales access required' using errcode='42501';
 end if;
 with rows as (
  select p.id,p.full_name,
   (select count(*) from public.deals d where d.account_id=me.account_id and d.assigned_to=p.id and d.status='open') as assigned,
   (select count(*) from public.deals d where d.account_id=me.account_id and d.assigned_to=p.id and d.created_at>=day_start) as new_leads,
   (select count(*) from public.deals d where d.account_id=me.account_id and d.assigned_to=p.id and d.status='open' and d.follow_up_at<now()) as overdue,
   (select count(*) from public.deals d where d.account_id=me.account_id and d.assigned_to=p.id and d.status='open' and d.lead_temperature='hot') as hot,
   (select count(*) from public.messages m join public.conversations c on c.id=m.conversation_id
     where c.account_id=me.account_id and m.sender_type='agent' and m.sender_id=p.user_id and m.created_at>=day_start) as replies,
   (select count(*) from public.conversations c where c.account_id=me.account_id and c.status in ('open','pending')
     and c.last_inbound_at is not null and (c.last_reply_at is null or c.last_inbound_at>c.last_reply_at)
     and (c.assigned_agent_id=p.user_id or (c.assigned_agent_id is null and exists(
       select from public.deals d where d.account_id=me.account_id and d.contact_id=c.contact_id and d.assigned_to=p.id and d.status='open')))) as waiting,
   (select count(*) from public.call_logs l where l.account_id=me.account_id and l.user_id=p.user_id
     and l.status='completed' and coalesce(l.started_at,l.created_at)>=day_start) as calls,
   (select count(*) from public.quotation_requests q where q.account_id=me.account_id and q.author=p.user_id
     and q.state='issued' and q.issued_at>=day_start) as quotes,
   (select count(distinct e.deal_id) from public.sales_activity e where e.account_id=me.account_id and e.actor_profile_id=p.id
     and e.kind='changed' and e.detail->'after'->>'status'='won'
     and e.detail->'before'->>'status' is distinct from 'won' and e.created_at>=day_start) as won,
   (select count(*) from public.protection_events e where e.account_id=me.account_id and e.actor=p.user_id
     and e.created_at>=day_start and e.kind in ('Payment details blocked','Phone number shared for review')) as flags
  from public.profiles p where p.account_id=me.account_id and p.account_role='agent'
    and (me.account_role in ('owner','admin') or p.id=me.id)
 )
 select coalesce(jsonb_agg(to_jsonb(rows) order by full_name,id),'[]'::jsonb) into result from rows;
 return result;
end $$;
revoke all on function public.sales_daily_activity() from public,anon;
grant execute on function public.sales_daily_activity() to authenticated;

-- Resolve a customer thread from an authorized deal. The unique account/contact
-- index handles concurrent creation. Existing threads assigned to peers stay private.
create function public.open_sales_chat(p_deal uuid) returns uuid
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare me public.profiles%rowtype; d public.deals%rowtype; c public.conversations%rowtype;
begin
 select * into me from public.profiles where user_id=auth.uid();
 if me.id is null or me.account_role not in ('owner','admin','agent') then
   raise exception 'Sales access required' using errcode='42501';
 end if;
 select * into d from public.deals where id=p_deal and account_id=me.account_id and status='open'
   and (me.account_role in ('owner','admin') or assigned_to=me.id) for share;
 if d.id is null or d.contact_id is null then raise exception 'Lead unavailable' using errcode='42501'; end if;
 insert into public.conversations(account_id,user_id,contact_id)
 values(me.account_id,me.user_id,d.contact_id) on conflict(account_id,contact_id) do nothing;
 select * into c from public.conversations where account_id=me.account_id and contact_id=d.contact_id;
 if c.id is null or (me.account_role='agent' and c.assigned_agent_id is not null and c.assigned_agent_id<>me.user_id) then
   raise exception 'Chat belongs to another agent' using errcode='42501';
 end if;
 if c.status='closed' then
   -- Closing a chat does not prevent starting a new reply on an assigned lead.
   update public.conversations set status='open' where id=c.id;
 end if;
 return c.id;
end $$;
revoke all on function public.open_sales_chat(uuid) from public,anon;
grant execute on function public.open_sales_chat(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
