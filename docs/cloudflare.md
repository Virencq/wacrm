# Neway factory tunnel

Run the services on the factory server only. Employees bookmark https://crm.neway.asia/dashboard and use individual accounts. The monitoring page at https://admin-crm.neway.asia/ has a separate session. No shared parent-domain cookie is needed.

For a sales-only rollout, publish only the port 3000 route and omit both WACRM_ACCESS settings. Port 3001 remains available locally. Add the owner route only after configuring Access and restarting WACRM. Remote monitoring requires the WACRM owner role even if an administrator passes Access. Local monitoring still allows owners and admins.

1. In Cloudflare Zero Trust, create a self-hosted Access application covering all paths of admin-crm.neway.asia. Allow only the owner's exact WACRM email. Use MFA at the identity provider. Copy the application audience (AUD) and the team slug from the team domain. Do this before publishing the admin route.
2. Create a dedicated remotely managed Cloudflare Tunnel. Use the following published application routes. Preserve the incoming Host header. Require HTTPS at the edge and bypass caching for both hosts. Keep the normal WACRM login on the sales host. Do not block authenticated API integrations and Meta callbacks with a blanket Access rule on the sales host.

| Host | Origin |
|---|---|
| crm.neway.asia | http://127.0.0.1:3000 |
| admin-crm.neway.asia | http://127.0.0.1:3001 |

3. Install cloudflared supporting --token-file on the server PATH. Store only the tunnel token in a plain UTF-8 file outside the checkout, readable only by the launcher account and administrators. Never paste the token into chat or commit it. If an existing Windows service runs this tunnel, omit WACRM_TUNNEL_TOKEN_FILE to avoid a duplicate process.
4. Remove WACRM_LAN_IP from .env.local and configure the following. Replace both placeholders.

```dotenv
NEXT_PUBLIC_SITE_URL=https://crm.neway.asia
WACRM_ACCESS_TEAM=your-team-slug
WACRM_ACCESS_AUD=your-application-audience
WACRM_TUNNEL_TOKEN_FILE=C:/WACRM-secrets/tunnel.txt
```

5. Configure the sales site URL and required HTTPS callback URLs in Supabase Auth. Stop the old launcher. From the repository root run the following in PowerShell.

```powershell
git pull --ff-only
npm ci
.\scripts\Start-Windows.ps1 -Build
```

6. In another terminal run `node --env-file=.env.local scripts/check-factory.mjs` for local checks. Add `--public` to check both configured hostnames from the server. These unsigned checks cannot verify an authenticated session. Test from a sales PC. Verify login and assigned work, then confirm Cloudflare blocks the employee on the admin site. From a separate owner browser, complete Access and enter the WACRM password for the same email. Verify counts and sign out. The remote monitor checks the signed Access token and WACRM role on each report request. Local monitoring still uses the local CRM session. Do not expose either origin port on the router.

To disable public access remove the published routes and stop any separate tunnel service. Remove the tunnel settings and restart locally. The optional Windows task starts at sign-in.
