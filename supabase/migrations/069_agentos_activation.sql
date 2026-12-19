-- Dedicated WACRM Supabase projects only. Existing users are unaffected.
BEGIN;
CREATE TABLE public.agentos_activations (
  email text PRIMARY KEY,
  company text NOT NULL,
  token_hash text UNIQUE NOT NULL,
  expires_at timestamptz NOT NULL
);
ALTER TABLE public.agentos_activations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agentos_activations FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.agentos_activations TO service_role;

-- Strip the bearer token before Auth persists or returns user metadata.
CREATE FUNCTION public.wacrm_registration() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  token text := NEW.raw_user_meta_data->>'wacrm_token';
  digest_hex text;
  invitation uuid;
  company_name text;
BEGIN
  IF NEW.email IS NULL OR token IS NULL OR token !~ '^[A-Za-z0-9_-]{43}$' THEN
    RAISE EXCEPTION 'Activation required';
  END IF;
  digest_hex := encode(sha256(convert_to(token,'UTF8')),'hex');
  NEW.raw_user_meta_data := NEW.raw_user_meta_data - 'wacrm_token';
  NEW.raw_app_meta_data := coalesce(NEW.raw_app_meta_data,'{}'::jsonb) - 'wacrm_invite' - 'wacrm_company';
  SELECT id INTO invitation FROM public.account_invitations
    WHERE token_hash = digest_hex AND role = 'agent' AND accepted_at IS NULL
      AND expires_at > now() FOR UPDATE;
  IF FOUND THEN
    NEW.raw_app_meta_data := NEW.raw_app_meta_data || jsonb_build_object('wacrm_invite', invitation);
  ELSE
    DELETE FROM public.agentos_activations WHERE email = lower(NEW.email)
      AND token_hash = digest_hex AND expires_at > now() RETURNING company INTO company_name;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invalid or expired activation'; END IF;
    NEW.raw_app_meta_data := NEW.raw_app_meta_data || jsonb_build_object('wacrm_company', company_name);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER wacrm_registration BEFORE INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.wacrm_registration();

CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  invitation uuid := (NEW.raw_app_meta_data->>'wacrm_invite')::uuid;
  workspace uuid;
  member_role public.account_role_enum := 'agent';
BEGIN
  IF invitation IS NOT NULL THEN
    UPDATE public.account_invitations SET accepted_at = now(), accepted_by_user_id = NEW.id
      WHERE id = invitation AND role = 'agent' AND accepted_at IS NULL AND expires_at > now()
      RETURNING account_id INTO STRICT workspace;
  ELSE
    member_role := 'owner';
    INSERT INTO public.accounts(name,owner_user_id)
      VALUES (NEW.raw_app_meta_data->>'wacrm_company',NEW.id) RETURNING id INTO workspace;
  END IF;
  INSERT INTO public.profiles(user_id,full_name,email,account_id,account_role)
    VALUES (NEW.id,coalesce(NEW.raw_user_meta_data->>'full_name',''),NEW.email,workspace,member_role);
  RETURN NEW;
END;
$$;
COMMIT;
