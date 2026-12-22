begin;
-- Requirement-first sales cards: enrich only the authorized page of assigned
-- open deals. Reuse the non-financial customer preview and quotation RLS.
create or replace function public.my_sales_queue(p_filter text default 'all',p_offset integer default 0)
returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare
  me public.profiles%rowtype;
  today_start timestamptz:=date_trunc('day',now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
  cutoff timestamptz:=today_start+interval '24 hours';
  result jsonb;
begin
  select * into me from public.profiles where user_id=auth.uid() and account_role='agent';
  if me.id is null then raise exception 'Sales employee required' using errcode='42501'; end if;
  if p_filter is null or p_filter not in ('all','due','today','unscheduled','hot','warm','cold','unrated')
    or p_offset is null or p_offset<0 then raise exception 'Invalid queue filter' using errcode='22023'; end if;
  with mine as (
    select d.id,d.title,d.contact_id,d.stage_id,d.pipeline_id,d.follow_up_at,d.agentsos_link,
      d.lead_temperature,d.updated_at,
      case when d.follow_up_at<=now() then 0
           when d.follow_up_at<cutoff then 1
           when d.follow_up_at is null then 2 else 3 end bucket,
      case d.lead_temperature when 'hot' then 0 when 'warm' then 1 when 'cold' then 3 else 2 end priority
    from public.deals d where d.account_id=me.account_id and d.assigned_to=me.id and d.status='open'
  ), filtered as (
    select * from mine where p_filter='all' or lead_temperature=p_filter
      or (p_filter='unrated' and lead_temperature is null)
      or (p_filter='due' and bucket=0)
      or (p_filter='today' and bucket=1)
      or (p_filter='unscheduled' and bucket=2)
  ), page as (
    select * from filtered order by bucket,
      case when bucket=3 then follow_up_at end,priority,follow_up_at,updated_at,id
      limit 25 offset p_offset
  ), items as (
    select d.*,c.name contact_name,c.company,c.phone_opted_out_at,
      case when c.phone_opted_out_at is null then c.phone end phone,s.name stage,
      public.crm_customer_preview(d.contact_id) customer_context,
      detail.notes enquiry_notes,
      (select q.state from public.quotation_requests q
        where q.account_id=me.account_id and q.deal_id=d.id and q.contact_id=d.contact_id
        order by q.revision desc,q.created_at desc limit 1) quotation_state,
      (select left(e.detail->>'note',220) from public.sales_activity e
        where e.account_id=me.account_id and e.deal_id=d.id and nullif(trim(e.detail->>'note'),'') is not null
        order by e.created_at desc,e.id desc limit 1) last_note
    from page d left join public.deals detail on detail.account_id=me.account_id and detail.id=d.id
    left join public.contacts c on c.account_id=me.account_id and c.id=d.contact_id
    left join public.pipelines p on p.account_id=me.account_id and p.id=d.pipeline_id
    left join public.pipeline_stages s on s.id=d.stage_id and s.pipeline_id=p.id
  )
  select jsonb_build_object('open',count(*),'due',count(*) filter(where bucket=0),
    'today',count(*) filter(where bucket=1),'unscheduled',count(*) filter(where bucket=2),
    'hot',count(*) filter(where lead_temperature='hot'),'warm',count(*) filter(where lead_temperature='warm'),
    'cold',count(*) filter(where lead_temperature='cold'),'unrated',count(*) filter(where lead_temperature is null),
    'completed',(select count(*) from public.sales_activity where account_id=me.account_id and actor_profile_id=me.id
      and kind='follow_up_completed' and created_at>=today_start),
    'queue_total',(select count(*) from filtered),
    'queue',coalesce((select jsonb_agg(i order by bucket,case when bucket=3 then follow_up_at end,
      priority,follow_up_at,updated_at,id) from items i),'[]'::jsonb))
    into result from mine;
  return result;
end $$;
revoke all on function public.my_sales_queue(text,integer) from public,anon;
grant execute on function public.my_sales_queue(text,integer) to authenticated;
notify pgrst,'reload schema';
commit;
