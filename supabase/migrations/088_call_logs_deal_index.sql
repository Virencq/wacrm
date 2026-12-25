-- Speed up AgentsOS deal media lookups and execution dashboard queries.
-- Note: omits CONCURRENTLY because Supabase migrations run inside a transaction block.
CREATE INDEX IF NOT EXISTS idx_call_logs_agentsos_deal
  ON public.call_logs (account_id, (metadata->>'deal_id'), created_at DESC)
  WHERE provider = 'agentsos' AND metadata->>'deal_id' IS NOT NULL;
