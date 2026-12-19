BEGIN;
CREATE TABLE public.owner_sso_nonces (
  nonce text PRIMARY KEY,
  used_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.owner_sso_nonces ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.owner_sso_nonces FROM PUBLIC, anon, authenticated;
GRANT INSERT, SELECT, DELETE ON public.owner_sso_nonces TO service_role;
CREATE INDEX owner_sso_expiry ON public.owner_sso_nonces(used_at);
COMMIT;
