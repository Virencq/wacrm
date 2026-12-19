# Open CRM from AgentOS

This optional shortcut gives verified owners access to their company workspace. Keep ordinary login available. Opening CRM replaces the current WACRM browser session. Use separate browser profiles on shared computers.

New companies can use the owner's **Set up CRM** button in AgentOS after migration 072 is applied. Configure AGENTOS_PROVISIONING_SECRET to the same independent secret in both backends as well as the settings below. The owner provides the company name, signs up using the AgentOS email address, verifies that email, then returns to AgentOS and clicks Set up CRM again. AgentOS checks that the confirmed account owns the workspace and saves the link before opening CRM. No automatic association is made by email alone. Pending activation tokens are encrypted in AgentOS configuration and removed when linking succeeds.

The receipt expires after 30 days. If the owner already has a WACRM account, use the verified manual mapping below rather than creating a second account. Rotating WACRM_SSO_SECRET invalidates in-progress setup tokens. Established links continue to work after both servers receive the replacement secret.

1. Apply supabase/migrations/070_owner_sso.sql after 069 and deploy the matching WACRM and AgentOS branches. Confirm both sites use HTTPS, their server clocks agree and any AgentOS CSP allows form submission to the trusted CRM origin.
2. Generate a fresh secret with node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))" locally. Put the same 64 lowercase hex characters in WACRM .env.local and AgentOS api/.env as WACRM_SSO_SECRET. Keep it out of Git, browsers and logs. This server key authorizes owner access. Never reuse a workspace API key or the provisioning secret.
3. Set AGENTOS_UI_ORIGIN in WACRM to the exact browser origin of the owner portal, including https and any port, without a trailing slash. In AgentOS set WACRM_SSO_ORIGIN to the HTTPS WACRM origin.
4. For each verified owner, map the AgentOS organization ID and personal user ID to the correct WACRM accounts.id and accounts.owner_user_id. Confirm the mapping with the company owner. Never infer ownership from names or emails. Example AgentOS api/.env value with fictitious IDs

    WACRM_SSO_LINKS='{"3:2":{"account":"22222222-2222-2222-2222-222222222222","owner":"11111111-1111-1111-1111-111111111111"}}'

5. Restart both backends and deploy the sidebar. Test with a linked owner in a clean browser. Check the displayed company and role. Verify an agent and an unrelated owner see no shortcut. If login fails, confirm the UI Origin header, mapping, email confirmation, Supabase Auth logs and database migration. Never log POST bodies or signed tickets.

Tickets last 60 seconds and can only be used once. Remove a mapping and restart AgentOS to disable future launches. Revoke existing CRM sessions separately if necessary. Removing the shared secret and restarting WACRM disables all new SSO exchanges. Keep AgentOS owner sign-in protected to the same standard as WACRM.
