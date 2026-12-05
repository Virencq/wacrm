# Contributing to WACRM

WACRM is maintained as an active product repository. Contributions should improve the CRM, its integrations, reliability, security or documentation.

## Development setup

Requirements:

- Node.js 22.12.0 or newer
- npm
- A Supabase project for running the application locally
- Meta developer credentials when testing WhatsApp integration

```powershell
git clone https://github.com/Virencq/wacrm.git
cd wacrm
Copy-Item .env.local.example .env.local
npm ci
npm run dev
```

Configure the required values in `.env.local`. Keep secrets out of commits, logs and client-side code. Database changes must be implemented as new, ordered SQL files under `supabase/migrations/`.

## Before opening a pull request

Run the checks relevant to your changes:

```powershell
npm run lint
npm run typecheck
npm test
npm run build
```

For database changes, verify that the full migration sequence applies to a clean local database. Update the relevant documentation when changing setup, API contracts, environment variables or integration behaviour.

## Pull request expectations

- Keep each pull request focused on one logical change.
- Explain the problem, implementation and any compatibility impact.
- Include test results and manual verification steps.
- Do not include credentials, local environment files, generated build output or model/data files.
- Preserve account isolation, Row Level Security and API scope checks.

## Security reports

Do not disclose vulnerabilities in public issues. Use [GitHub Security Advisories](https://github.com/Virencq/wacrm/security/advisories/new).

## License

The repository's existing MIT License remains in place. See [LICENSE](./LICENSE).
