begin;
-- Management report. All account and role checks use the caller's JWT.
alter table public.deals add column if not exists loss_reason text
  check(loss_reason in ('Price','Delivery','Specification','Competitor','Budget','No response','Other')),
  add column if not exists competitor text check(char_length(competitor)<=100);

create table if not exists public.sales_targets (
 account_id uuid not null references public.accounts(id) on delete cascade,
 profile_id uuid not null references public.profiles(id) on delete cascade,
 daily_followups integer not null check(daily_followups between 0 and 10000),
 daily_won_inr numeric(15,2) not null check(daily_won_inr>=0),
 primary key(account_id,profile_id)
);
alter table public.sales_targets enable row level security;
revoke all on public.sales_targets from public,anon,authenticated;
grant select,insert,update on public.sales_targets to authenticated;
drop policy if exists target_read on public.sales_targets;
create policy target_read on public.sales_targets for select to authenticated
 using(public.is_account_member(account_id,'admin'));
drop policy if exists target_owner on public.sales_targets;
create policy target_owner on public.sales_targets for all to authenticated
 using(public.is_account_member(account_id,'owner'))
 with check(public.is_account_member(account_id,'owner') and exists(
   select 1 from public.profiles p where p.id=sales_targets.profile_id
   and p.account_id=sales_targets.account_id and p.account_role='agent'));

create or replace function public.owner_brief(p_days integer)
returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare
 a uuid;
 midnight timestamptz:=date_trunc('day',now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata';
 since_time timestamptz;
 summary jsonb;
begin
 select account_id into a from public.profiles where user_id=auth.uid() and account_role in ('owner','admin');
 if a is null then raise exception 'Management only' using errcode='42501'; end if;
 if p_days is null or p_days not in (1,7,30,90) then raise exception 'Invalid period'; end if;
 since_time:=now()-make_interval(days=>p_days);
 with work as (
   select d.assigned_to, count(*) filter(where d.status='open' and d.follow_up_at<=now()) due,
    count(*) filter(where d.status='won' and d.closed_at>=since_time) won,
    count(*) filter(where d.status='lost' and d.closed_at>=since_time) lost,
    coalesce(sum(d.value) filter(where d.status='won' and d.currency='INR' and d.closed_at>=midnight),0) today_inr,
    coalesce(sum(d.value) filter(where d.status='won' and d.currency='INR' and d.closed_at>=since_time),0) won_inr
   from public.deals d where d.account_id=a group by d.assigned_to
 ), completed as (
   select actor_profile_id,count(*) filter(where created_at>=midnight) today_done,count(*) done
   from public.sales_activity where account_id=a and kind='follow_up_completed' and created_at>=since_time group by actor_profile_id
 ), reps as (
   select p.id,coalesce(nullif(p.full_name,''),p.email) as name,
    coalesce(c.today_done,0) today_done,coalesce(c.done,0) done,coalesce(w.due,0) due,
    coalesce(w.won,0) won,coalesce(w.lost,0) lost,coalesce(w.today_inr,0) today_inr,
    coalesce(w.won_inr,0) won_inr,t.daily_followups,t.daily_won_inr
   from public.profiles p left join work w on w.assigned_to=p.id
   left join completed c on c.actor_profile_id=p.id
   left join public.sales_targets t on t.account_id=a and t.profile_id=p.id
   where p.account_id=a and p.account_role='agent'
 ), risks as (
   select d.id,d.title,c.name customer,p.full_name assignee,d.follow_up_at,
    c.phone_opted_out_at is not null opted_out,
    case when d.follow_up_at<=now() then 'Overdue' when d.assigned_to is null then 'Unassigned' else 'No date for 7+ days' end reason
   from public.deals d left join public.contacts c on c.id=d.contact_id and c.account_id=a
   left join public.profiles p on p.id=d.assigned_to and p.account_id=a
   where d.account_id=a and d.status='open' and (d.follow_up_at<=now() or d.assigned_to is null
     or (d.follow_up_at is null and d.updated_at<=now()-interval '7 days'))
 ), losses as (
   select coalesce(d.loss_reason,'Unrecorded') reason,nullif(trim(d.competitor),'') competitor,count(*) total
   from public.deals d where d.account_id=a and d.status='lost' and d.closed_at>=since_time group by 1,2
 )
 select jsonb_build_object('as_of',now(),'risk_count',(select count(*) from risks),
 'risks',coalesce((select jsonb_agg(r order by r.follow_up_at nulls last,r.id) from
    (select * from risks order by follow_up_at nulls last,id limit 10) r),'[]'::jsonb),
 'reps',coalesce((select jsonb_agg(r order by r.won_inr desc,r.won desc,r.name) from reps r),'[]'::jsonb),
 'losses',coalesce((select jsonb_agg(l order by l.total desc,l.reason) from
   (select * from losses order by total desc,reason limit 10) l),'[]'::jsonb))
 into summary;
 return summary;
end $$;
revoke all on function public.owner_brief(integer) from public,anon;
grant execute on function public.owner_brief(integer) to authenticated;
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
    UNION ALL SELECT 1 FROM sales_targets WHERE account_id = v_old_account_id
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
