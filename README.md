# LetsVibe — روند (Ravand)

WooCommerce sales reporting and analytics. Requirements: [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md) · Status: [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md)

## Development

Requires Node.js 22+. PostgreSQL is downloaded from npm; Docker is not needed.

```bash
npm install
cp .env.example .env
npm run dev:db    # terminal 1
npm run dev:api   # terminal 2 (restart after changing API code)
npm run dev:web   # terminal 3, http://localhost:5173
```

`npm test` runs the API tests against a temporary PostgreSQL. `npm run build` builds both apps.

After changing `apps/api/src/db/schema.ts`, run `npm run db:generate -w apps/api`.
