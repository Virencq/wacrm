BEGIN;
CREATE TABLE public.agentos_registration_receipts (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL,
  expires_at timestamptz NOT NULL
);
ALTER TABLE public.agentos_registration_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agentos_registration_receipts FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.agentos_registration_receipts TO service_role;

-- The receipt contains no bearer token. Both receipt and account creation
-- roll back if the auth transaction fails.
CREATE OR REPLACE FUNCTION public.wacrm_registration() RETURNS trigger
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
    INSERT INTO public.agentos_registration_receipts(token_hash,user_id,expires_at)
      VALUES (digest_hex,NEW.id,now() + interval '30 days');
    NEW.raw_app_meta_data := NEW.raw_app_meta_data || jsonb_build_object('wacrm_company', company_name);
  END IF;
  RETURN NEW;
END;
$$;
COMMIT;
