-- Restrictive policies intersect the workspace policies from 017. Integration
-- service roles retain their server-side account and scope checks.
alter table public.deals enable row level security;
alter table public.contacts enable row level security;
alter table public.call_logs enable row level security;

create index if not exists deals_employee_scope_idx on public.deals(account_id,assigned_to,contact_id);

-- WITH CHECK inherits USING, so an agent cannot reassign or create for a peer.
drop policy if exists assigned_sales_work on public.deals;
create policy assigned_sales_work on public.deals as restrictive for all to authenticated
using (
  public.is_account_member(account_id,'admin') or exists (
    select 1 from public.profiles p
    where p.user_id=(select auth.uid()) and p.id=deals.assigned_to
      and p.account_id=deals.account_id and p.account_role='agent'
  )
);
drop policy if exists manager_deal_delete on public.deals;
create policy manager_deal_delete on public.deals as restrictive for delete to authenticated
using (public.is_account_member(account_id,'admin'));
drop policy if exists manager_contact_delete on public.contacts;
create policy manager_contact_delete on public.contacts as restrictive for delete to authenticated
using (public.is_account_member(account_id,'admin'));

-- A self-created opportunity must not grant access to another deal's transcript.
-- A call without a trusted deal reference stays with management.
drop policy if exists assigned_call_history on public.call_logs;
create policy assigned_call_history on public.call_logs as restrictive for select to authenticated
using (
  public.is_account_member(account_id,'admin') or exists (
    select 1 from public.deals d
    where d.account_id=call_logs.account_id and d.contact_id=call_logs.contact_id
      and d.id::text=call_logs.metadata->>'deal_id'
  )
);
