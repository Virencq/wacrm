# Native Windows hosting with Supabase Cloud

This setup runs the WACRM Next.js application directly on Windows 10/11 or Windows Server. It does not require Docker or WSL. Supabase Cloud remains responsible for PostgreSQL, authentication, Row Level Security, Storage and Realtime.

## Architecture and prerequisites

- Windows host: WACRM application.
- Supabase Cloud: managed database and backend services.
- Browser and integrations: connect to WACRM over HTTPS.
- Meta WhatsApp Cloud API: sends webhook events to WACRM's public HTTPS endpoint.

The Windows host must be powered on and connected to the internet for the CRM and webhook endpoint to be available. Supabase retains the data while the Windows host is offline.

Install:
1. Windows 10/11 or Windows Server.
2. Node.js 22.12.0 or newer and npm.
3. Git (or download the repository ZIP).
4. A Supabase Cloud project.
5. Meta App credentials if WhatsApp integration is required.

## 1. Download

In PowerShell:

    New-Item -ItemType Directory -Force C:\Apps | Out-Null
    Set-Location C:\Apps
    git clone https://github.com/Virencq/wacrm.git
    Set-Location .\wacrm

Alternatively, download the ZIP from the GitHub repository and extract it to C:\Apps\wacrm.

## 2. Configure environment variables

Run the setup script:

    Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
    .\scripts\Setup-Windows.ps1

It creates .env.local from the example template if the file does not already exist, opens it in Notepad, validates required values and runs npm ci. It never overwrites an existing .env.local.

In Supabase Dashboard, copy the Project URL, anon/publishable key and service-role/secret key. Fill these values in .env.local:

- NEXT_PUBLIC_SUPABASE_URL
- NEXT_PUBLIC_SUPABASE_ANON_KEY
- SUPABASE_SERVICE_ROLE_KEY
- ENCRYPTION_KEY
- META_APP_SECRET

Generate a unique 32-byte encryption key (64 hexadecimal characters) in PowerShell:

    node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

Keep .env.local private. Never commit it or expose the service-role key to browser code. Back up ENCRYPTION_KEY securely: changing it makes previously encrypted WhatsApp credentials unreadable.

## 3. Apply database migrations

The schema in supabase/migrations is required before first use. From the repository root:

    npx supabase login
    npx supabase link --project-ref YOUR_PROJECT_REF
    npx supabase db push

The project reference is the subdomain in the Supabase project URL. The CLI will request the database password. Review pending migrations before confirming and apply the complete migration sequence. Do not run only the initial migration.

## 4. Build and start

    .\scripts\Start-Windows.ps1

Run this on the server only. WACRM starts a single loopback CRM listener. Sign in at http://localhost:3000/dashboard. Open **Daily report & targets** as owner or **My leads** as agent. Remote access to the detailed report requires [Cloudflare Access](cloudflare.md).

For employee PCs on the factory network, reserve the server's private IP in the router. Either use the HTTPS proxy in section 5 or enable the built-in HTTPS listener by setting these values in `.env.local` on the server (replace examples).

```dotenv
WACRM_LAN_IP=192.168.1.50
NEXT_PUBLIC_SITE_URL=https://192.168.1.50
WACRM_TLS_CERT=C:/WACRM-certs/fullchain.pem
WACRM_TLS_KEY=C:/WACRM-certs/key.pem
```

Use a certificate trusted by the sales PCs with the IP in its subject alternative names, or use a matching DNS name in NEXT_PUBLIC_SITE_URL that resolves to the private IP. Store the private key outside the repository with access limited to the server account. Leave WACRM_LAN_IP unset for loopback only. Reserve TCP 443 for this listener. Restrict Windows Firewall to the Private profile and the factory subnet, and do not forward this port on the router. Allow the HTTPS origin and required auth callbacks in Supabase. Rebuild with `.\scripts\Start-Windows.ps1 -Build` after changing the site URL.

Give each employee only the printed HTTPS dashboard URL and their own login. Verify login from an employee PC without certificate warnings. Guest Wi-Fi or device isolation may block access. No Node installation or startup scripts are needed on employee PCs. Supabase Cloud still needs internet access.

    .\scripts\Start-Windows.ps1 -Port 3100
    .\scripts\Start-Windows.ps1 -Build

Keep PowerShell open. Ctrl+C stops the launcher. Alternatively run .\scripts\Stop-Windows.ps1 in another terminal. For a scheduled launch stop the WACRM scheduled task first. Before upgrading, stop older launchers and standalone monitoring processes. Remove the obsolete monitoring tunnel route. Run .\scripts\Start-Windows.ps1 -Build once after pulling. Future starts can omit -Build.

To install an optional Task Scheduler entry that launches WACRM at the current user's next sign-in:

    .\\scripts\\Install-Windows-Startup.ps1

Start or stop the task from PowerShell with `Start-ScheduledTask -TaskName WACRM` and `Stop-ScheduledTask -TaskName WACRM`. Remove the task without deleting application files or Supabase data:

    .\\scripts\\Uninstall-Windows-Startup.ps1

This is a logon task, not a Windows Service running before user sign-in. For unattended 24/7 hosting, use a properly secured service wrapper or a VPS instead.

## 5. Remote access and WhatsApp webhook

The app binds to loopback by default and is not publicly reachable. For remote access and Meta webhooks, configure a stable HTTPS reverse proxy or secure tunnel forwarding to http://127.0.0.1:3000. Set NEXT_PUBLIC_SITE_URL to the canonical HTTPS URL.

Do not simply expose port 3000 or forward it on your router. Configure TLS, edge access controls and firewall restrictions. Meta requires a publicly reachable HTTPS webhook URL.

## 6. Availability and backups

- Enable and test the backup/PITR features available on your Supabase plan.
- Export critical CRM data periodically and keep an independent copy of ENCRYPTION_KEY.
- Back up uploaded Storage objects separately where required; database backups are not necessarily object-storage backups.
- Use a UPS and configure automatic power recovery if this PC is the production host.
- The CRM is unavailable while Windows, its internet connection, or the HTTPS tunnel/reverse proxy is down. A managed database does not provide application uptime.

## Current scope and limitations

- These are native Windows setup and foreground start scripts, not a Windows Service installer. The PowerShell window must remain open.
- Contact import supports CSV and native `.xlsx` workbooks (first worksheet, `phone` header required). Column mapping is not provided; use the documented header names.
- The AI/GSM calling worker is a separate application. WACRM now provides `POST /api/v1/calls` and `GET /api/v1/calls` with dedicated `calls:write` and `calls:read` API-key scopes for storing and reading call outcomes. The worker must still implement GSM control, call scheduling, daily caps, retry rules and durable queueing; see [voice-agent integration](./voice-agent-integration.md).
- The scripts do not configure Supabase, Meta, a domain, HTTPS, or production secrets automatically.
