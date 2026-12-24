begin;
-- Financial snapshots belong to the workspace. Keep history if a deal is removed.
create table if not exists public.quotation_requests(
 id uuid primary key,
 account_id uuid not null references public.accounts(id) on delete cascade,
 deal_id uuid not null,
 contact_id uuid not null,
 customer text not null,
 author uuid not null,
 author_name text not null,
 revision int not null check(revision>0),
 state text not null check(state in ('pending','issuing','issued','rejected','review')),
 offer jsonb not null,
 decided_by uuid,
 decided_at timestamptz,
 decision_note text,
 erp_name text,
 valid_till date,
 created_at timestamptz not null default now(),
 issued_at timestamptz,
 unique(account_id,deal_id,revision),
 unique(account_id,erp_name)
);
create unique index if not exists one_pending_quote on public.quotation_requests(account_id,deal_id)
 where state in ('pending','issuing','review');
create index if not exists quote_status_idx on public.quotation_requests(account_id,state,created_at desc);
alter table public.quotation_requests enable row level security;
revoke all on public.quotation_requests from public,anon,authenticated;
grant select on public.quotation_requests to authenticated;
grant select,insert,update on public.quotation_requests to service_role;
drop policy if exists quote_read on public.quotation_requests;
create policy quote_read on public.quotation_requests for select to authenticated using(
 public.is_account_member(account_id,'owner') or
 (exists(select 1 from public.deals d join public.profiles p on p.id=d.assigned_to
 where d.id=quotation_requests.deal_id and d.account_id=quotation_requests.account_id
 and d.contact_id=quotation_requests.contact_id and p.account_id=d.account_id and p.user_id=auth.uid() and p.account_role='agent'))
);

-- Only the trusted ERP adapter can finalize a submitted quotation. Preserve earlier reminders.
create or replace function public.finish_quotation(p_account uuid,p_id uuid,p_name text,p_valid date)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare q public.quotation_requests%rowtype;
begin
 update public.quotation_requests set state='issued',erp_name=p_name,valid_till=p_valid,issued_at=now()
 where account_id=p_account and id=p_id and state in ('issuing','review')
 returning * into q;
 if not found then raise exception 'Quotation state changed'; end if;
 update public.deals d set follow_up_at=now()+interval '48 hours'
 where d.account_id=p_account and d.id=q.deal_id and d.contact_id=q.contact_id and d.status='open'
 and (d.follow_up_at is null or d.follow_up_at>now()+interval '48 hours')
 and exists(select 1 from public.contacts c where c.account_id=p_account and c.id=q.contact_id and c.phone_opted_out_at is null);
end $$;
revoke all on function public.finish_quotation(uuid,uuid,text,date) from public,anon,authenticated;
grant execute on function public.finish_quotation(uuid,uuid,text,date) to service_role;
-- Count one current issued revision per deal, crediting the originating user.
create or replace function public.quotation_summary(p_days integer)
returns jsonb language plpgsql stable security invoker set search_path=public,pg_temp as $$
declare a uuid; summary jsonb;
begin
 select account_id into a from profiles where user_id=auth.uid() and account_role='owner';
 if a is null then raise exception 'Owner required' using errcode='42501'; end if;
 if p_days is null or p_days not in (1,7,30,90) then raise exception 'Invalid range'; end if;
 with latest as (
  select distinct on (deal_id) author,author_name,offer from quotation_requests
   where account_id=a and state='issued' and issued_at>=now()-make_interval(days=>p_days)
   order by deal_id,revision desc
 ), totals as (
  select author,max(author_name) as employee,count(*) as quotes,
    sum((offer->>'gross')::numeric)/100 as gross,
    sum((offer->>'total')::numeric)/100 as net from latest group by author
 )
 select jsonb_build_object(
  'pending',(select count(*) from quotation_requests where account_id=a and state='pending'),
  'review',(select count(*) from quotation_requests where account_id=a and state in ('review','issuing')),
  'staff',coalesce((select jsonb_agg(t order by employee) from totals t),'[]'::jsonb)
 ) into summary;
 return summary;
end $$;
revoke all on function public.quotation_summary(integer) from public,anon;
grant execute on function public.quotation_summary(integer) to authenticated;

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
    UNION ALL SELECT 1 FROM quotation_requests WHERE account_id = v_old_account_id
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
