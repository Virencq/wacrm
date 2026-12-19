# WACRM access with AgentOS

AgentOS owns customer registration, billing, plans and renewals. WACRM has no subscription checks. Enabling this flow does not provide single sign-on or suspend existing accounts when a plan ends.

## Deployment

Use a dedicated WACRM Supabase project. Back up first and test on staging. Migration 069 restricts **every new auth.users insert in this project**, including manual admin creation and OAuth signups. Existing accounts retain their logins. Apply migrations through 068, pause registrations, deploy the matching app and run 069_agentos_activation.sql in Supabase SQL Editor before reopening registration. Do not run the new signup form against the old trigger, which creates personal owner accounts. Keep email/password signup enabled and enable email confirmation. Allow the CRM /auth/callback URL with query parameters. Set NEXT_PUBLIC_SITE_URL to the HTTPS address employees can reach.

## Team

Owner opens Settings → Team members → Invite member and privately shares the single-use link. Anyone holding that link may claim it. Revoke unused links if shared incorrectly. New staff select Sign up, enter their name, email and password, then confirm their email. Registration consumes the link and assigns Agent directly. If confirmation mail is lost, resend confirmation for the existing user. Existing logins use Sign in and Accept on the invitation page. The existing safeguards against moving populated workspaces still apply.

## New company

Configure AGENTOS_PROVISIONING_SECRET on both servers using an independent random 32-byte hex secret. Never put it in the browser. The AgentOS backend must verify the owner and company, then POST /api/agentos/activate on the trusted WACRM origin with Authorization: Bearer <secret> and Content-Type: application/json.

    {"email":"owner@example.com","company":"Example Industries"}

Return the response path to that owner only, resolved against the configured WACRM origin. Redact activation links and query strings from logs. The owner sets a CRM password with the same email and confirms it. The link expires after 30 minutes. Reissuing replaces the previous unused link for that email. Existing owners simply sign in. This endpoint does not send mail or transfer existing workspaces. Leaving the secret blank disables new owner link issuance while employee invitations continue to work.
