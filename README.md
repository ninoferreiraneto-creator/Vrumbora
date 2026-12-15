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

Architecture: [`docs/PHASE-1-ARCHITECTURE.md`](docs/PHASE-1-ARCHITECTURE.md) · Foundation: [`docs/PHASE-2-FOUNDATION.md`](docs/PHASE-2-FOUNDATION.md) · Driver onboarding & KYC: [`docs/PHASE-3-DRIVER-KYC.md`](docs/PHASE-3-DRIVER-KYC.md) · Rides, pricing & dispatch: [`docs/PHASE-4-RIDES.md`](docs/PHASE-4-RIDES.md) · Negotiation: [`docs/PHASE-5-NEGOTIATION.md`](docs/PHASE-5-NEGOTIATION.md) · Trusted drivers: [`docs/PHASE-6-TRUSTED-DRIVERS.md`](docs/PHASE-6-TRUSTED-DRIVERS.md) · Safety: [`docs/PHASE-8-SAFETY.md`](docs/PHASE-8-SAFETY.md) · Wallet & digital change: [`docs/PHASE-7-WALLET.md`](docs/PHASE-7-WALLET.md) · Operations: [`docs/PHASE-9-OPERATIONS.md`](docs/PHASE-9-OPERATIONS.md) · Management: [`docs/PHASE-10-MANAGEMENT.md`](docs/PHASE-10-MANAGEMENT.md)

**Try it on a phone (one computer, Expo Go, demo data):** `node scripts/demo-local.mjs preparar` then `iniciar` — step-by-step in Portuguese: [`docs/TESTAR-NO-TELEMOVEL.md`](docs/TESTAR-NO-TELEMOVEL.md).

**Apresentação institucional e demonstração (PT):** [`docs/apresentacao/`](docs/apresentacao/README.md) · **Guia de lançamento (PT):** [`docs/GUIA-LANCAMENTO.md`](docs/GUIA-LANCAMENTO.md)

## Quick start (local)

Requirements: Node 22+, pnpm 10 (`corepack enable`), Docker.

```bash
pnpm install
pnpm infra:up                               # PostGIS, Redis, Mailpit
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
pnpm --filter @vrumbora/api dev:s3          # local S3 for KYC uploads on :9000 (files in apps/api/.s3-data)
pnpm --filter @vrumbora/admin dev           # admin on http://localhost:3001 (set API_URL if not localhost:3000)
cd apps/mobile && EXPO_PUBLIC_API_URL=http://<your-LAN-IP>:3000 pnpm start
```

**Testing uploads from a phone:** set `S3_PUBLIC_ENDPOINT=http://<your-LAN-IP>:9000` in `apps/api/.env` so upload
links point at an address the phone can reach.

**Logging in on the app in development:** the dev-only `console` SMS provider prints the code in the API log
(`[DEV ONLY] SMS to +2449…`). The API refuses to start with this provider when `NODE_ENV=production`.

## Everyday commands (from the repo root)

| Command | What it does |
|---|---|
| `pnpm lint` | oxlint (API), ESLint (admin), type-lint (mobile) **and** the module-boundary check |
| `pnpm typecheck` | TypeScript across every package |
| `pnpm test` | unit tests |
| `pnpm --filter @vrumbora/api test:e2e` | API end-to-end tests against real PostGIS + Redis (`TEST_DATABASE_URL`, `TEST_REDIS_URL`); an S3 server is started in-process |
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
