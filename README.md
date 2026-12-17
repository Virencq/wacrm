# WACRM

WACRM is a WhatsApp CRM for managing customer conversations, contacts, sales pipelines, broadcasts, automations and AI-assisted replies.

It is built with Next.js, React, TypeScript and Supabase. The application can run natively on Windows; Supabase Cloud provides the database and backend services.

## Core features

- **Shared WhatsApp inbox** — manage conversations, assignments, statuses and internal notes.
- **Contacts** — tags, custom fields, Excel (.xlsx) import and duplicate handling.
- **Sales pipelines** — manage deals in a Kanban workflow.
- **Broadcasts** — send Meta-approved WhatsApp templates and track delivery.
- **Automations** — visual workflows triggered by messages, contacts, keywords and schedules.
- **AI assistance** — draft replies, optional auto-replies, human handoff and a searchable knowledge base.
- **Team access** — account-scoped workspaces with owner, admin, agent and viewer roles.
- **Public API** — scoped API keys for integrations and automation.
- **MCP server** — connect supported AI clients through the Model Context Protocol.
- **Sales command centre** — owner-wide and employee-specific follow-up queues, assignments and recorded activity.
- **AgentsOS integration** — account-scoped CRM context and opportunities, idempotent call results, follow-up reconciliation and signed-in recording links. AgentsOS owns calls; ERPNext owns commercial transactions.

## Technology

- Next.js App Router, React and TypeScript
- Supabase: PostgreSQL, Auth, Storage, Realtime and Row Level Security
- Meta WhatsApp Cloud API
- Tailwind CSS

## Quick start

Requirements: Node.js 22.12.0 or newer, npm, and a Supabase project.

```powershell
git clone https://github.com/Virencq/wacrm.git
cd wacrm
Copy-Item .env.local.example .env.local
npm ci
```

Edit `.env.local` and configure the Supabase URL, public key, service-role key, encryption key and Meta App Secret. Do not commit this file or expose server-side secrets to browser code.

Apply the Supabase migrations (including 061, 062 and 063 for AgentsOS and the sales command centre) **before** starting the updated application:

```powershell
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db push
```

Start the development server:

```powershell
npm run dev
```

Open http://localhost:3000.

## Factory sales monitoring

For Neway subdomains follow the [Cloudflare Tunnel setup](docs/cloudflare.md).

On the Windows factory server, run `.\scripts\Start-Windows.ps1` once to start both dashboards. Sign in at http://127.0.0.1:3000 and open http://127.0.0.1:3001 in the same browser. Give employees only the [configured HTTPS dashboard URL](docs/windows-setup.md).

For separate development servers, sign in to the CRM at http://localhost:3000 as a workspace owner or admin. In a second terminal run `npm run admin` and open http://localhost:3001 in the same browser. Use the same hostname on both ports so the Supabase session is available. The monitor binds only to IPv4 loopback and exits if the port is occupied. Keep it private.

Employees keep their current dashboard on port 3000. The separate read-only report uses migration 063 and the signed-in user’s permissions. Refresh for updated results. Manual softphone calls only appear in the AgentsOS count after synchronization. Wins count CRM deals, not ERPNext payments. Run `node --test scripts/admin.test.mjs` for local access tests. See [production acceptance](docs/factory-production-acceptance.md) for live checks.

## Native Windows setup

For a production-style Windows 10/11 installation using PowerShell and Supabase Cloud, follow [docs/windows-setup.md](./docs/windows-setup.md). This setup does not require Docker or WSL.

The Windows start script binds to localhost by default. Configure a secure HTTPS reverse proxy or tunnel before enabling remote access or Meta webhooks. Do not expose port 3000 directly to the public internet.

## Documentation

- [Native Windows setup](./docs/windows-setup.md)
- [Public REST API](./docs/public-api.md)
- [AI voice-agent integration](./docs/voice-agent-integration.md)
- [MCP server](./docs/mcp.md)
- [WhatsApp connection troubleshooting](./docs/whatsapp-connection-troubleshooting.md)
- [Multiple WhatsApp Business Accounts](./docs/multi-waba.md)
- [Authentication emails](./docs/auth-emails.md)

## Development checks

```powershell
npm run lint
npm run typecheck
npm test
npm run build
```

## Security

Never commit `.env.local`, API keys, service-role credentials, WhatsApp tokens or encryption keys. Report security vulnerabilities privately through [GitHub Security Advisories](https://github.com/Virencq/wacrm/security/advisories/new).

## License

This repository is distributed under the MIT License. See [LICENSE](./LICENSE).
