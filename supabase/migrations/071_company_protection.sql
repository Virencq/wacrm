begin;
-- Migration 070 required. Keep service integrations and existing manager roles.
create index if not exists protection_chat_scope on public.conversations(account_id,assigned_agent_id,contact_id);
create function public.has_sales_assignment(a uuid,c uuid,include_chat boolean default true)
returns boolean language sql stable security definer set search_path=pg_catalog,public,pg_temp as $$
 select exists(select from public.profiles p where p.user_id=auth.uid() and p.account_id=a
 and p.account_role='agent' and (
   exists(select from public.deals d where d.account_id=a and d.contact_id=c and d.assigned_to=p.id and d.status='open')
   or (include_chat and exists(select from public.conversations t where t.account_id=a and t.contact_id=c
     and t.assigned_agent_id=p.user_id and t.status in ('open','pending')))))
$$;
revoke all on function public.has_sales_assignment(uuid,uuid,boolean) from public,anon;
grant execute on function public.has_sales_assignment(uuid,uuid,boolean) to authenticated;

create policy scoped_contacts on public.contacts as restrictive for select to authenticated
 using(public.is_account_member(account_id,'admin') or public.has_sales_assignment(account_id,id));
create policy managed_contacts_insert on public.contacts as restrictive for insert to authenticated
 with check(public.is_account_member(account_id,'admin'));
create policy managed_contacts_update on public.contacts as restrictive for update to authenticated
 using(public.is_account_member(account_id,'admin'));
create policy scoped_notes on public.contact_notes as restrictive for all to authenticated
 using(public.is_account_member(account_id,'admin') or public.has_sales_assignment(account_id,contact_id));
create policy preserve_notes on public.contact_notes as restrictive for update to authenticated using(false);
create policy retain_notes on public.contact_notes as restrictive for delete to authenticated using(false);
create policy signed_notes on public.contact_notes as restrictive for insert to authenticated with check(user_id=auth.uid());
create policy scoped_chats on public.conversations as restrictive for all to authenticated
 using(public.is_account_member(account_id,'admin') or (
   public.is_account_member(account_id,'agent') and
   (assigned_agent_id=auth.uid() or (assigned_agent_id is null and public.has_sales_assignment(account_id,contact_id,false)))
 ));
create policy trusted_chat_link on public.conversations as restrictive for insert to authenticated
 with check(public.is_account_member(account_id,'admin') or
 (assigned_agent_id is null and user_id=auth.uid() and public.has_sales_assignment(account_id,contact_id,false)));
create policy retain_chats on public.conversations as restrictive for delete to authenticated
 using(public.is_account_member(account_id,'admin'));
create policy current_notifications on public.notifications as restrictive for all to authenticated
 using(public.is_account_member(account_id,'admin') or
 (public.is_account_member(account_id,'agent') and
 (conversation_id is null or exists(select from public.conversations c where c.id=notifications.conversation_id))
 and (contact_id is null or public.has_sales_assignment(account_id,contact_id))));
create policy preserve_messages on public.messages as restrictive for update to authenticated using(false);
create policy retain_messages on public.messages as restrictive for delete to authenticated using(false);
create policy signed_messages on public.messages as restrictive for insert to authenticated
 with check(sender_type='agent' and sender_id=auth.uid());
create policy managed_broadcasts on public.broadcasts as restrictive for all to authenticated
 using(public.is_account_member(account_id,'admin'));
-- An agent must not manufacture a new assignment from a guessed contact UUID.
create policy trusted_deal_link on public.deals as restrictive for insert to authenticated
 with check(public.is_account_member(account_id,'admin') or
 (status='open' and public.has_sales_assignment(account_id,contact_id)));

create function public.guard_sales_links() returns trigger language plpgsql
 set search_path=pg_catalog,public,pg_temp as $$
begin
 if current_user <> 'authenticated' or public.is_account_member(old.account_id,'admin') then return new; end if;
 if (new.id,new.account_id,new.contact_id,new.user_id) is distinct from (old.id,old.account_id,old.contact_id,old.user_id) then
   raise exception 'Manager required to change customer' using errcode='42501';
 end if;
 if tg_table_name='conversations' then
   if new.assigned_agent_id is distinct from old.assigned_agent_id then
     raise exception 'Manager required to assign chats' using errcode='42501';
   end if;
 elsif old.status is distinct from 'open' or new.status is null or new.status='lost' or new.assigned_to is distinct from old.assigned_to
   or new.conversation_id is distinct from old.conversation_id or new.agentsos_link is distinct from old.agentsos_link then
   raise exception 'Manager review required' using errcode='42501';
 end if;
 return new;
end $$;
create trigger guard_chat_links before update on public.conversations for each row execute function public.guard_sales_links();
create trigger guard_deal_links before update on public.deals for each row execute function public.guard_sales_links();

-- Gate the original definer RPCs without duplicating their implementations.
alter function public.dashboard_overview(integer,text) rename to overview_internal_071;
revoke all on function public.overview_internal_071(integer,text) from public,anon,authenticated;
create function public.dashboard_overview(p_days integer,p_tz text default 'UTC') returns jsonb
 language plpgsql stable security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if not exists(select from public.profiles where user_id=auth.uid() and account_role in ('owner','admin')) then
   raise exception 'Manager required' using errcode='42501';
 end if;
 return public.overview_internal_071(p_days,p_tz);
end $$;
alter function public.sales_phone_opt_out(uuid) rename to opt_out_internal_071;
revoke all on function public.opt_out_internal_071(uuid) from public,anon,authenticated;
create function public.sales_phone_opt_out(p_contact uuid) returns void
 language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
begin
 if not exists(select from public.contacts c where c.id=p_contact and
 (public.is_account_member(c.account_id,'admin') or public.has_sales_assignment(c.account_id,p_contact))) then
   raise exception 'Contact unavailable' using errcode='42501';
 end if;
 perform public.opt_out_internal_071(p_contact);
end $$;

create table public.protection_events(
 id uuid primary key default gen_random_uuid(),account_id uuid not null,actor uuid,
 kind text not null,subject uuid,created_at timestamptz not null default now()
);
create index protection_recent on public.protection_events(account_id,created_at desc);
alter table public.protection_events enable row level security;
revoke all on public.protection_events from public,anon,authenticated;
grant select on public.protection_events to authenticated;
create policy owner_events on public.protection_events for select to authenticated using(public.is_account_member(account_id,'owner'));

create function public.audit_sales_change() returns trigger language plpgsql security definer
 set search_path=pg_catalog,public,pg_temp as $$
declare label text; target uuid:=old.id;
begin
 if tg_table_name='profiles' then
   target:=old.user_id;
   label:=case when new.account_id is distinct from old.account_id then 'Member left workspace' else 'Role changed' end;
 elsif tg_op='DELETE' then label:=tg_table_name||' deleted';
 elsif tg_table_name='contacts' then label:='Customer phone changed';
 elsif tg_table_name='deals' then
   label:=case when new.status is distinct from old.status then 'Deal marked '||new.status else 'Lead reassigned' end;
 else label:='Chat reassigned'; end if;
 if old.account_id is not null then
   insert into public.protection_events(account_id,actor,kind,subject) values(old.account_id,auth.uid(),label,target);
 end if;
 return null;
end $$;
create trigger audit_members after update on public.profiles for each row
 when(old.account_id is distinct from new.account_id or old.account_role is distinct from new.account_role)
 execute function public.audit_sales_change();
create trigger audit_contacts after update on public.contacts for each row when(old.phone is distinct from new.phone)
 execute function public.audit_sales_change();
create trigger audit_deals after update on public.deals for each row
 when(old.status is distinct from new.status or old.assigned_to is distinct from new.assigned_to)
 execute function public.audit_sales_change();
create trigger audit_chats after update on public.conversations for each row when(old.assigned_agent_id is distinct from new.assigned_agent_id)
 execute function public.audit_sales_change();
create trigger audit_contact_delete after delete on public.contacts for each row execute function public.audit_sales_change();
create trigger audit_deal_delete after delete on public.deals for each row execute function public.audit_sales_change();

create function public.report_outbound_risk(p_chat uuid,p_kind text) returns void
 language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare a uuid;
begin
 select t.account_id into a from public.conversations t join public.profiles p on p.account_id=t.account_id
 where t.id=p_chat and p.user_id=auth.uid() and p.account_role='agent'
 and (t.assigned_agent_id=auth.uid() or (t.assigned_agent_id is null and public.has_sales_assignment(t.account_id,t.contact_id,false)));
 if a is null or p_kind not in ('Payment details blocked','Phone number shared for review') then
   raise exception 'Invalid report' using errcode='42501';
 end if;
 insert into public.protection_events(account_id,actor,kind,subject) values(a,auth.uid(),p_kind,p_chat);
end $$;

create table public.loss_reviews(
 id uuid primary key default gen_random_uuid(),account_id uuid not null,
 deal_id uuid not null references public.deals(id) on delete cascade,
 requested_by uuid not null,reason text not null check(reason in ('Price','Delivery','Specification','Competitor','Budget','No response','Other')),
 competitor text check(length(competitor)<=100),created_at timestamptz not null default now()
);
alter table public.loss_reviews enable row level security;
create unique index one_pending_loss on public.loss_reviews(deal_id);
revoke all on public.loss_reviews from public,anon,authenticated;
grant select on public.loss_reviews to authenticated;
create policy owner_reviews on public.loss_reviews for select to authenticated using(public.is_account_member(account_id,'owner'));

create function public.request_loss(p_deal uuid,p_reason text,p_competitor text) returns void
 language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare a uuid;
begin
 select d.account_id into a from public.deals d join public.profiles p on p.id=d.assigned_to and p.account_id=d.account_id
 where d.id=p_deal and d.status='open' and p.user_id=auth.uid() and p.account_role='agent' for update of d;
 if a is null then raise exception 'Assigned open deal required' using errcode='42501'; end if;
 insert into public.loss_reviews(account_id,deal_id,requested_by,reason,competitor)
 values(a,p_deal,auth.uid(),p_reason,p_competitor);
 insert into public.protection_events(account_id,actor,kind,subject) values(a,auth.uid(),'Loss requested: '||p_reason,p_deal);
end $$;

create function public.resolve_loss(p_review uuid,p_approve boolean) returns void
 language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $$
declare r public.loss_reviews%rowtype;
begin
 select * into r from public.loss_reviews where id=p_review and public.is_account_member(account_id,'owner');
 if r.id is null or p_approve is null then raise exception 'Review unavailable' using errcode='42501'; end if;
 perform 1 from public.deals where id=r.deal_id and account_id=r.account_id for update;
 delete from public.loss_reviews where id=r.id;
 if not found then raise exception 'Review already resolved'; end if;
 if p_approve then
   update public.deals d set status='lost',loss_reason=r.reason,competitor=r.competitor
   where d.id=r.deal_id and d.account_id=r.account_id and d.status='open'
     and exists(select from public.profiles p where p.account_id=d.account_id and p.id=d.assigned_to and p.user_id=r.requested_by);
   if not found then raise exception 'Assignment changed. Dismiss this request.'; end if;
 end if;
 insert into public.protection_events(account_id,actor,kind,subject)
 values(r.account_id,auth.uid(),case when p_approve then 'Loss approved' else 'Loss request dismissed' end,r.deal_id);
end $$;
revoke all on function public.request_loss(uuid,text,text),public.resolve_loss(uuid,boolean),
 public.report_outbound_risk(uuid,text),public.dashboard_overview(integer,text),public.sales_phone_opt_out(uuid) from public,anon;
grant execute on function public.request_loss(uuid,text,text),public.resolve_loss(uuid,boolean),
 public.report_outbound_risk(uuid,text),public.dashboard_overview(integer,text),public.sales_phone_opt_out(uuid) to authenticated;
-- No reassignment without explicit owner opt-in. Only an existing pg_cron installation is used.
create table public.protection_policy(account_id uuid primary key,hours integer not null check(hours in (0,24,48,72,168)));
alter table public.protection_policy enable row level security;
revoke all on public.protection_policy from public,anon,authenticated;
grant select on public.protection_policy to authenticated;
create policy owner_policy on public.protection_policy for select to authenticated using(public.is_account_member(account_id,'owner'));

create function public.return_overdue_work() returns void language plpgsql security definer
 set search_path=pg_catalog,public,pg_temp as $$
declare item record;
begin
 for item in
   select d.id,d.account_id,d.contact_id,p.user_id as previous,o.id as owner_profile,o.user_id as owner_user
   from public.protection_policy cfg join public.deals d on d.account_id=cfg.account_id
   join public.profiles p on p.account_id=d.account_id and p.id=d.assigned_to and p.account_role='agent'
   join public.profiles o on o.account_id=d.account_id and o.account_role='owner'
   where cfg.hours>0 and d.status='open' and d.follow_up_at<now()-make_interval(hours=>cfg.hours)
   and not exists(select from public.loss_reviews r where r.deal_id=d.id and r.requested_by=p.user_id)
   order by d.follow_up_at,d.id limit 200 for update of d skip locked
 loop
   update public.deals set assigned_to=item.owner_profile where id=item.id;
   if not exists(
     select from public.deals d join public.profiles p on p.id=d.assigned_to
     where d.account_id=item.account_id and d.contact_id=item.contact_id and d.status='open' and p.user_id=item.previous
   ) then
     update public.conversations set assigned_agent_id=item.owner_user where account_id=item.account_id
       and contact_id=item.contact_id and assigned_agent_id=item.previous and status in ('open','pending');
   end if;
   insert into public.protection_events(account_id,kind,subject) values(item.account_id,'Overdue lead returned to owner',item.id);
 end loop;
end $$;
revoke all on function public.return_overdue_work() from public,anon,authenticated;
create function public.set_overdue_policy(p_hours integer) returns void language plpgsql security definer
 set search_path=pg_catalog,public,pg_temp as $$
declare a uuid;
begin
 select account_id into a from public.profiles where user_id=auth.uid() and account_role='owner' for update;
 if a is null then raise exception 'Owner required' using errcode='42501'; end if;
 if p_hours>0 then
   if not exists(select from pg_extension where extname='pg_cron') then raise exception 'Enable pg_cron first'; end if;
   perform cron.schedule('wacrm-overdue-leads','*/15 * * * *','select public.return_overdue_work()');
 end if;
 insert into public.protection_policy values(a,p_hours) on conflict(account_id) do update set hours=excluded.hours;
 insert into public.protection_events(account_id,actor,kind) values(a,auth.uid(),'Overdue transfer hours: '||p_hours);
end $$;
revoke all on function public.set_overdue_policy(integer) from public,anon;
grant execute on function public.set_overdue_policy(integer) to authenticated;
notify pgrst,'reload schema';
commit;
