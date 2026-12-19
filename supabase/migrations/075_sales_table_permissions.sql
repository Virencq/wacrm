begin;
-- Supabase projects with restricted default privileges need explicit grants.
-- Existing row policies continue to enforce workspace and role restrictions.
do $$
declare t text;
begin
  foreach t in array array['deals','contacts','conversations','messages','contact_notes','call_logs'] loop
    if not coalesce((select relrowsecurity from pg_class where oid=to_regclass('public.'||t)),false) then
      raise exception 'Enable row level security on public.% before granting access',t;
    end if;
  end loop;
end $$;
grant select,insert,update,delete on public.deals,public.contacts,public.conversations,
  public.messages,public.contact_notes to authenticated;
grant select on public.call_logs to authenticated;
notify pgrst,'reload schema';
commit;
