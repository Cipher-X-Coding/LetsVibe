# LetsVibe — روند (Ravand)

WooCommerce sales reporting and analytics: dashboard, breakdowns, time analysis, several stores, per-user access and Excel/CSV/PDF export, with the Jalali calendar. Requirements: [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md) · Status: [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md)

## Development

Requires Node.js 22+. PostgreSQL is downloaded from npm; Docker is not needed.

```bash
npm install
cp .env.example .env
npm run dev:db    # terminal 1
npm run dev:api   # terminal 2 (restart after changing API code)
npm run dev:web   # terminal 3, http://localhost:5173
```

The WordPress plugin lives in `plugin/ravand`; `npm run plugin:zip` packs it. `e2e/wordpress.mjs` tests it against a real store (see `.github/workflows/ci.yml`).

`npm test` runs the API tests against a temporary PostgreSQL. `npm run build` builds both apps.

After changing `apps/api/src/db/schema.ts`, run `npm run db:generate -w apps/api`.

Installing on a server, updates, backups, restore and password reset: [docs/DEPLOY.md](docs/DEPLOY.md).

In production only the first account can sign up freely; everyone else needs an invite link (`OPEN_SIGNUP=true` changes this).
