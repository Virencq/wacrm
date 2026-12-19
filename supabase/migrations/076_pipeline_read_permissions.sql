begin;
-- The employee queue joins these RLS-protected tables as the caller.
do $$
declare t text;
begin
  foreach t in array array['pipelines','pipeline_stages'] loop
    if not coalesce((select relrowsecurity from pg_class where oid=to_regclass('public.'||t)),false) then
      raise exception 'Enable row level security on public.% before granting access',t;
    end if;
  end loop;
end $$;
grant select on public.pipelines,public.pipeline_stages to authenticated;
notify pgrst,'reload schema';
commit;
