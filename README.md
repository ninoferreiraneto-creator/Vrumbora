# VRUMBORA

Accessible, affordable, internationally scalable ride-hailing platform.

| App | Stack | Path |
|---|---|---|
| Unified mobile app (passenger + driver) | React Native · Expo · Expo Router | `apps/mobile` |
| Admin dashboard | Next.js | `apps/admin` |
| Backend API (modular monolith) | NestJS · PostgreSQL/PostGIS · Redis · Socket.IO | `apps/api` |
| Shared contracts (Zod schemas, types, error codes) | TypeScript | `packages/contracts` |
| Integer money maths | TypeScript | `packages/money` |
| Translations (en, pt) | TypeScript | `packages/i18n` |

Architecture: [`docs/PHASE-1-ARCHITECTURE.md`](docs/PHASE-1-ARCHITECTURE.md) · What exists today: [`docs/PHASE-2-FOUNDATION.md`](docs/PHASE-2-FOUNDATION.md)

## Quick start (local)

Requirements: Node 22+, pnpm 10 (`corepack enable`), Docker.

```bash
pnpm install
pnpm infra:up                               # PostGIS, Redis, MinIO, Mailpit
node scripts/generate-dev-secrets.mjs       # writes apps/api/.env with fresh random keys
pnpm build                                  # builds shared packages + apps

cd apps/api
pnpm db:migrate
# Creates the first super admin and prints an authenticator (TOTP) link ONCE:
ADMIN_SEED_EMAIL=you@example.com ADMIN_SEED_PASSWORD='a-long-password' pnpm db:seed
pnpm dev                                    # API on http://localhost:3000
```

In other terminals:

```bash
pnpm --filter @vrumbora/admin dev           # admin on http://localhost:3001 (set API_URL if not localhost:3000)
cd apps/mobile && EXPO_PUBLIC_API_URL=http://<your-LAN-IP>:3000 pnpm start
```

**Logging in on the app in development:** the dev-only `console` SMS provider prints the code in the API log
(`[DEV ONLY] SMS to +2449…`). The API refuses to start with this provider when `NODE_ENV=production`.

## Everyday commands (from the repo root)

| Command | What it does |
|---|---|
| `pnpm lint` | oxlint (API), ESLint (admin), type-lint (mobile) **and** the module-boundary check |
| `pnpm typecheck` | TypeScript across every package |
| `pnpm test` | unit tests |
| `pnpm --filter @vrumbora/api test:e2e` | API end-to-end tests against real PostGIS + Redis (`TEST_DATABASE_URL`, `TEST_REDIS_URL`) |
| `pnpm --filter @vrumbora/api db:generate` | create a migration after changing `apps/api/src/infrastructure/database/schema` |

## Rules of the codebase

1. **Money is integer minor units + ISO 4217 code.** Use `@vrumbora/money`; never floats.
2. **No country is hardcoded.** Countries, cities, currencies, phone codes, providers and prices are data.
3. **Modules talk through `modules/<name>/index.ts` only.** `pnpm lint` fails otherwise.
4. **The server decides.** Mode switching, driver approval, prices and credits are enforced in the API; the apps only reflect it.
5. **No secrets in Git.** `.env` files are ignored; CI runs a secret scan.

## Known gotcha

drizzle-kit wraps PostGIS column types in quotes (`"geography(Point,4326)"`), which PostgreSQL rejects.
After `db:generate`, unquote them in the new SQL file (see `0001_config_and_identity.sql`).
