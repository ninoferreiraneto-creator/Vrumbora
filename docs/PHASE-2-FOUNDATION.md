# Phase 2 — Foundation: what was built

**Status:** complete, pending your review · **Date:** 2026-12-09

## Defaults applied (Phase 1 §10 was approved without answers)

| # | Decision | Applied default | Easy to change? |
|---|---|---|---|
| 1 | ORM | **Drizzle** | — (structural) |
| 2 | Launch market | **Angola / Luanda** seeded as *data* only (`seed.ts`) | Yes: add rows in the admin |
| 3 | Cloud | Not chosen yet; Docker images are cloud-agnostic | Yes |
| 4 | Payments | None built yet (Phase 7); cash first | Yes |
| 7 | Credits | `credits_enabled = false` for Angola until legal sign-off | Yes: one flag |
| 9 | SMS provider | Adapter interface + **dev-only console provider**; no real provider yet | Yes: add an adapter |
| 10 | Audio recording | `audio_recording_allowed = false` | Yes: one flag |

## In plain words

You can now sign up with a phone number and a one-time code, land in **Passenger Mode**, and see the
**Driver Mode** switch appear only once your account has an *approved* driver profile. Switching is
decided by the server. Staff can sign in to the admin dashboard with a password **and** an
authenticator-app code, and see the countries and cities they are allowed to manage.

## What exists

### Backend (`apps/api`)
| Area | Details |
|---|---|
| Database | Migrations for currencies, countries, cities (PostGIS operating areas), users, roles, user_roles, auth_sessions, refresh_tokens, device_tokens, passenger_profiles, driver_profiles (status only), admin_users, audit_logs (append-only, enforced by trigger) |
| Phone login | `POST /v1/auth/otp/request` and `/verify`. Numbers validated with libphonenumber; the country must be ACTIVE in the database. Codes: 6 digits, stored as an HMAC (never in plain text), 5-minute lifetime, single use, 5 attempts. Limits: 30 s resend cooldown, 5 sends per hour per number, and a per-IP rate limit (Redis-backed, shared by all instances) |
| Sessions | ES256 access tokens (15 min) carrying `mode`. Refresh tokens are opaque, stored hashed, and rotated on every use; replaying an old one revokes the whole session. Logout and revocation take effect immediately through a Redis marker |
| Mode switching | `POST /v1/me/mode`. Re-reads approval from the database (not the cache), stores the mode on the session, and issues a new token. Driver endpoints require `@RequireMode('DRIVER')` **and** a live approval check. A suspension applies within seconds, and on the next refresh the user falls back to Passenger Mode |
| Admin | Email + argon2id password + TOTP (RFC 6238, secret AES-256-GCM encrypted). Codes can't be replayed, failed logins lock the account, unknown emails take the same time to reject as known ones, and logins are audit-logged. Non-super admins with no assigned countries see nothing |
| Config | `GET /v1/config/bootstrap?lat&lng`: finds the city by PostGIS point-in-polygon and returns country, currency, locale, calling code and feature flags |
| Realtime | Socket.IO `/realtime` with the token checked at connection and a Redis adapter (multi-instance). Rooms: `user:`, `session:`, `driver:` (Driver Mode only). Pushes `session.mode_changed` and `session.revoked` |
| Errors | RFC 7807 problem+json with stable codes, localized through `Accept-Language` |
| Structure | Modules: config, auth, drivers, rides (placeholder for the "no switching mid-ride" rule), admin, realtime, health. `scripts/check-module-boundaries.mjs` fails the build on cross-module imports |
| Health | `/health/live`, `/health/ready` (database + Redis) |

### Mobile (`apps/mobile`)
- Expo Router with **three independent navigators** (`(auth)`, `passenger`, `driver`), each behind a `Stack.Protected` guard driven by the server-confirmed session.
- Phone → code login, refresh token kept in the OS keystore (`expo-secure-store`), access token kept in memory, single-flight refresh on 401.
- Mode switch card on the account screen; Driver option shown only when the server lists it.
- Realtime socket reconnects with the new token after a mode switch.
- i18n through the shared catalogs (en, pt) and the device locale.

### Admin (`apps/admin`)
- Login as a server action; the token is stored in an **httpOnly, SameSite=Strict** cookie that browser JavaScript can't read.
- `proxy.ts` does a quick cookie check; the dashboard layout re-checks with the API on every request.
- Pages: Overview, Countries & cities (scoped), plus placeholders for Driver verification and Pricing.

### Infrastructure
- `infra/compose/docker-compose.yml` (PostGIS, Redis, MinIO, Mailpit), multi-stage Dockerfiles for the API and admin.
- GitHub Actions: lint + module boundaries, typecheck, unit, API end-to-end tests (PostGIS + Redis services), migration drift check, build, gitleaks secret scan, Docker image builds, CodeQL, Dependabot.

## How it was verified
| Check | Result |
|---|---|
| Unit tests (money, i18n, TOTP vectors from RFC 4226/6238, AES-GCM) | 16 passed |
| API end-to-end tests against real PostGIS + Redis | 31 passed: OTP rules, rate limits, refresh reuse detection, logout, forged tokens, suspended accounts, mode gating, suspension fallback, realtime events, admin TOTP replay, admin scoping, append-only audit log, PostGIS city lookup |
| Lint / typecheck, all packages | clean |
| Mobile | typechecks and **Metro bundles for Android** (`expo export`). Not run on a device or simulator in this environment |
| Admin | production build, plus a **headless-browser walkthrough**: redirect to login, wrong code shows a localized error, correct code reaches the dashboard, cookie is httpOnly/Strict and invisible to JS, geography table loads, logout |
| Docker | both images built and run: migrations applied, readiness OK, OTP request served |

## Known limits / follow-ups
- **No real SMS provider yet.** Production can't send codes until an adapter is added (by design, the console provider is refused in production).
- Admin accounts beyond the first super admin are created by seed or SQL; staff management screens arrive with Phase 3.
- Docker images are about 320 MB; they can be slimmed later (`pnpm deploy` pruning, distroless base).
- Driver profiles are inserted by tests for now; the real application and approval flow is **Phase 3**.

## Next: Phase 3 — Driver onboarding & KYC
Driver application from Passenger Mode, per-country document types, pre-signed uploads to object storage, vehicles, the admin KYC review queue, approval/suspension with audit, and the `driver.approval_updated` realtime event.
