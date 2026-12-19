# One CRM hostname

Everyone signs in at the same HTTPS dashboard. WACRM uses the signed-in workspace role to select the view. The detailed report reuses this session and checks an additional Cloudflare Access identity remotely.

## Replace the old routes

1. In Cloudflare Access, configure a self-hosted application for the exact path `crm.example.com/dashboard/brief` on your CRM hostname. Cover the trailing slash variant as well. Allow the owner's exact WACRM email and require MFA at the identity provider. Keep integrations and WhatsApp callbacks outside that path.
2. Use a single published tunnel route from the CRM hostname to `http://127.0.0.1:3000`. Preserve Host and the Access assertion. Enforce HTTPS and bypass caching. Remove the previous standalone monitoring route and obsolete DNS record. Never repoint the old hostname to the CRM. Do not forward router ports.
3. Replace the examples in the server's private .env.local. Copy the application audience and team slug from Access. Rebuild after changing the public URL.

```dotenv
NEXT_PUBLIC_SITE_URL=https://crm.example.com
WACRM_ACCESS_TEAM=your-team-slug
WACRM_ACCESS_AUD=your-application-audience
```

If the report is only used on the server, leave the Access settings unset. Remote requests to the report will be denied. The normal owner dashboard still uses the CRM session. Cloudflare Access may prompt the owner separately for verification.

4. Run one connector for this tunnel. If a Windows service already runs it, leave WACRM_TUNNEL_TOKEN_FILE unset. Otherwise install cloudflared with token-file support and set WACRM_TUNNEL_TOKEN_FILE to a protected file outside the repository containing only the tunnel token. Leave WACRM_LAN_IP unset for tunnel-only deployment.
5. Run `node --env-file=.env.local scripts/check-factory.mjs --public` to check unauthenticated redirects. Then sign in as an agent, confirm the report is denied, and check the owner report and target update in a separate owner session. Verify your existing AgentOS tunnel is unchanged.

To disable external access, remove only this CRM route. Keep local sign-in available at http://localhost:3000/dashboard.
