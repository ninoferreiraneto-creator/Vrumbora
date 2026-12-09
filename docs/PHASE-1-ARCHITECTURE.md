# VRUMBORA — Phase 1 Architecture Blueprint

**Status:** Draft for approval · **Scope:** Architecture & foundations only (no application code) · **Date:** 2026-12-09

> How to read this document: each section starts with a short **"In plain words"** explanation, followed by the technical detail. Sections marked **Decision** record an architectural choice and why it was made. Section 10 lists the open questions that need your answer before Phase 2.

---

## Table of Contents

1. [Business & Innovation Analysis](#1-business--innovation-analysis)
2. [System Architecture](#2-system-architecture)
3. [Database Schema & Entity Relationships](#3-database-schema--entity-relationships)
4. [Core API Specification & WebSocket Events](#4-core-api-specification--websocket-events)
5. [Authentication, RBAC & Security Architecture](#5-authentication-rbac--security-architecture)
6. [Real-Time Location & Dispatch Architecture](#6-real-time-location--dispatch-architecture)
7. [Internationalization & Multi-City Configuration](#7-internationalization--multi-city-configuration)
8. [Monorepo Structure](#8-monorepo-structure)
9. [Development, Deployment & Phased Roadmap](#9-development-deployment--phased-roadmap)
10. [Open Decisions Requiring Your Approval](#10-open-decisions-requiring-your-approval)

---

## 1. Business & Innovation Analysis

### 1.1 In plain words

VRUMBORA is three programs that talk to each other:

- **The phone app** — one app for everyone. You open it as a passenger. If an administrator has approved you as a driver, a "Driver Mode" switch appears.
- **The admin website** — where VRUMBORA staff approve drivers, configure prices per city, handle support, and see reports.
- **The backend** — the "brain" on a server. It holds the truth: who is allowed to do what, how much a ride costs, which driver gets which ride, and how much money/credit everyone has.

The phone app and admin website are just *windows* into the backend. **They never make important decisions on their own** — they ask the backend. That is what keeps the price floor, driver approval and credits safe from tampering.

### 1.2 Why a modular monolith

**Decision:** one NestJS application, internally split into strict modules, deployed as one service (horizontally scaled into several identical copies).

| Option | Pros | Cons for VRUMBORA today |
|---|---|---|
| Microservices | Independent scaling & deployment | Network calls between services, distributed transactions (very hard for ledgers), many deployments, needs a bigger team |
| Classic monolith (no boundaries) | Fast to start | Turns into "spaghetti", impossible to split later |
| **Modular monolith** ✅ | One deployment, one database transaction for money operations, clear boundaries that can later become services | Needs discipline to respect module boundaries (enforced by lint rules) |

The critical point: **a ride completion touches rides, fares, credits, driver ledger and notifications at the same moment.** In a monolith this is one database transaction — it either all happens or nothing happens. In microservices this would need sagas/compensations from day one.

**Rules that keep the monolith modular:**
1. Each module owns its tables. Other modules never query those tables directly; they call the module's public service (its "facade").
2. Cross-module side effects use **domain events** (e.g., `RideCompleted`) through an in-process event bus, with an **outbox table** for anything that must survive a crash.
3. An ESLint boundary rule (`eslint-plugin-boundaries` / Nx-style constraints) fails CI if module A imports module B's internals.

### 1.3 The unified app

| Concern | How it's handled |
|---|---|
| One account, many roles | `users` + `user_roles` (PASSENGER always; DRIVER added only on admin approval) |
| Driver Mode gating | Backend issues a *Driver-Mode token* only if `driver_profiles.status = APPROVED` and the vehicle is approved. The UI switch is cosmetic; the backend is the gate |
| Independent navigation | Two separate navigation trees (`PassengerNavigator`, `DriverNavigator`) under a root that switches based on the server-confirmed active mode |
| Background location | Runs only while Driver Mode is online or a trip is active; stopped on mode switch, logout, or going offline |
| Safe switching | Mode switch is blocked while the user has an active ride in the current mode (you can't leave Driver Mode mid-trip) |

### 1.4 How the three innovations map to modules

| Innovation | Owning module(s) | Key tables | Key mechanism |
|---|---|---|---|
| 1. Trusted Driver Network & Priority Dispatch | `favorites`, `matching` | `favorite_drivers`, `favorite_shares`, `ride_dispatch_attempts` | Two-phase dispatch state machine with a durable timer (`PRIORITY_FAVORITES` → `PUBLIC_DISPATCH`) |
| 2. Fair Negotiation with Protective Floor | `pricing`, `matching` | `city_pricing_rules`, `fare_quotes`, `ride_offers` | Server-signed quote snapshotting `suggested_fare` / `minimum_floor_fare` / `maximum_offer_fare`; every offer validated server-side + DB `CHECK` |
| 3. Instant Digital Change (closed-loop credits) | `wallet`, `ledger` | `credit_wallets`, `credit_ledger_transactions`, `driver_ledgers`, `driver_ledger_entries`, `ledger_journals`, `change_transfers` | Double-entry journal: every credit issued is backed by a driver debit or a platform expense; passenger confirms change |

### 1.5 Business risks the architecture deliberately addresses

| Risk | Architectural answer |
|---|---|
| Drivers ignore low offers → passengers wait forever | Floor protects drivers; passenger app shows "drivers accept offers near the suggested fare faster"; offer can be raised while searching |
| Favorite drivers create "private networks" off-platform | Favorites only after a *completed* ride; contact sharing is in-app (no phone numbers exposed); priority window is short and configurable |
| Credits treated as e-money by regulators | Credits are closed-loop, non-withdrawable, non-transferable between users (only driver→passenger change), with optional expiry; feature flag per country (`credits_enabled`), **legal review required per country before enabling** |
| Driver accumulates debt (cash rides + change) | Per-city negative balance limit; above it, driver can't go online until settled |
| Fraud: fake "change" transfers between colluding accounts | Change capped by `cash_received − cash_payable` and a city max; passenger must confirm; velocity limits; anomaly reports in admin |
| Poor connectivity (launch market) | Commands over REST with idempotency keys (safe retries); sockets for push only; push notifications as fallback; `GET /rides/active` resync after reconnect |

---

## 2. System Architecture

### 2.1 In plain words

Phones and the admin site talk to the backend in two ways:
- **REST (HTTPS)** — "please do this" requests: request a ride, accept an offer, approve a driver. Reliable and retryable.
- **WebSockets** — a phone line kept open so the server can push instant updates: "a driver accepted", "your driver is 2 minutes away".

The backend stores permanent data in **PostgreSQL** (with **PostGIS** for maps/geography), keeps fast-changing data (live driver positions, timers, locks) in **Redis**, and asks **Google Maps** for routes and distances.

### 2.2 High-level diagram

```
                ┌──────────────────────────────────────────────┐
                │        VRUMBORA Mobile (React Native/Expo)    │
                │  ┌────────────────┐   ┌────────────────────┐  │
                │  │ Passenger Mode │   │ Driver Mode        │  │
                │  │ (nav stack A)  │   │ (nav stack B, bg   │  │
                │  │                │   │  location task)    │  │
                │  └───────┬────────┘   └─────────┬──────────┘  │
                │          └───── API client + socket ──┘       │
                └───────────────┬───────────────▲───────────────┘
        Google Maps SDK         │ HTTPS (REST)  │ WSS (Socket.IO)      FCM / APNs
     (map tiles, autocomplete,  │               │                    (push wake-ups)
      key restricted to app)    │               │                         ▲
                                ▼               │                         │
┌──────────────────┐   ┌──────────────────────────────────────────┐      │
│ Next.js Admin    │──▶│   Load balancer / API gateway (TLS,      │      │
│ (SSR, staff only,│   │   WAF, rate limit, sticky WS sessions)   │      │
│  2FA)            │   └────────────────────┬─────────────────────┘      │
└──────────────────┘                        ▼                            │
              ┌────────────────────────────────────────────────────────┐ │
              │         NestJS Modular Monolith (N identical pods)     │ │
              │ ┌──────────┐┌──────────┐┌──────────┐┌───────────────┐  │ │
              │ │ auth/    ││ drivers/ ││ location ││ matching/     │  │ │
              │ │ users    ││ kyc      ││          ││ dispatch      │  │ │
              │ ├──────────┤├──────────┤├──────────┤├───────────────┤  │ │
              │ │ rides    ││ pricing  ││ wallet/  ││ notifications │──┼─┘
              │ │          ││          ││ ledger   ││               │  │
              │ ├──────────┤├──────────┤├──────────┤├───────────────┤  │
              │ │ ratings/ ││ safety   ││ support/ ││ config/i18n   │  │
              │ │ favorites││          ││ promos   ││ (countries,   │  │
              │ └──────────┘└──────────┘└──────────┘│  cities)      │  │
              │  REST controllers · WS gateways ·   └───────────────┘  │
              │  BullMQ workers · domain event bus · outbox relay      │
              └──────┬──────────────────┬──────────────────┬───────────┘
                     │                  │                  │
           ┌─────────▼────────┐ ┌───────▼─────────┐ ┌──────▼──────────────┐
           │ PostgreSQL 16 +  │ │ Redis 7         │ │ Google Maps Platform│
           │ PostGIS          │ │ • GEO driver idx│ │ (server key):       │
           │ • source of truth│ │ • BullMQ queues │ │ Routes API, Geocode │
           │ • ledgers, rides │ │ • Socket.IO     │ └─────────────────────┘
           │ • geofences      │ │   adapter pubsub│ ┌─────────────────────┐
           └──────────────────┘ │ • locks, rate   │ │ Object storage (S3- │
                                │   limits, OTP   │ │ compatible): KYC    │
                                └─────────────────┘ │ docs, encrypted     │
                                                    └─────────────────────┘
       External adapters (per country): SMS/OTP provider · payment providers
```

### 2.3 Request flows (examples)

**A. Passenger requests a ride (simplified):**
1. App → `POST /v1/fares/quote` with pickup/drop-off. Backend calls Google Routes API (server-side, never trusting the phone's distance), applies the city's pricing rule, stores a `fare_quote` (suggested, floor, max, expires in 5 min) and returns it.
2. Passenger chooses an offer ≥ floor → `POST /v1/rides` with `quote_id`, `offer_amount`, `apply_credits: true`, `Idempotency-Key`.
3. `matching` module creates the ride in `SEARCHING / PRIORITY_FAVORITES`, notifies eligible favorite drivers via socket + push, and schedules a BullMQ delayed job for `now + 25s`.
4. If a favorite accepts → assigned. Otherwise the timer fires → `PUBLIC_DISPATCH`, broadcast to nearby drivers.
5. Once assigned: driver location streamed to the passenger through the `ride:{id}` socket room.

**B. Admin approves a driver:** Admin → `POST /v1/admin/drivers/:id/approve` → `drivers` module validates all required documents (per country) are approved → sets `APPROVED`, grants `DRIVER` role, writes `audit_logs` → emits `DriverApproved` → notification module pushes "Driver Mode unlocked".

### 2.4 Key technology decisions

| Decision | Choice | Why (beginner version) |
|---|---|---|
| ORM / DB access | **Drizzle ORM** + drizzle-kit migrations (alternative: Prisma) | Type-safe, SQL-close, supports PostGIS geometry columns and explicit transactions/row locks needed for ledgers. Prisma treats PostGIS as "unsupported" → lots of raw SQL. *(Open decision #1)* |
| Background jobs & timers | **BullMQ** on Redis | The 25-second favorite window must survive a server restart. A plain `setTimeout` dies with the process; a Redis delayed job doesn't |
| Real-time | **Socket.IO** + `@socket.io/redis-adapter` | Works across multiple backend copies; automatic reconnection; fallbacks on bad networks |
| Validation & shared contracts | **Zod** schemas in a shared package | Same rules validate input in the app, admin, and backend — e.g., "offer ≥ floor" is checked everywhere, enforced on the server |
| Money | Integer **minor units** (`BIGINT`) + ISO 4217 currency code | Never floating point. `1700.00 AOA` is stored as `170000` with `currency='AOA'` |
| IDs | UUIDv7 | Unique across systems, time-ordered (good index performance), not guessable |
| Time | Stored in UTC (`timestamptz`), displayed in city timezone | Multi-country safe |
| API docs | OpenAPI generated from NestJS + typed client package | Mobile/admin get autocompletion and compile-time errors when the API changes |

---

## 3. Database Schema & Entity Relationships

### 3.1 In plain words

A database is a set of tables, like spreadsheets, linked by IDs. The most important design rules:

1. **Configuration lives in tables, not in code** (countries, cities, prices, document requirements) → launching a new country is data entry plus an adapter, not a rewrite.
2. **Money tables are append-only.** We never edit a balance by hand; we add a new line explaining the movement. The balance is the sum of the lines. This is how banks keep books honest.
3. **Rides snapshot their prices.** If the admin changes prices tomorrow, yesterday's rides still show what was agreed.

### 3.2 Conventions

- All tables: `id UUID PK (v7)`, `created_at timestamptz`, `updated_at timestamptz` (except append-only tables: no `updated_at`).
- Money: `*_minor BIGINT` + `currency CHAR(3)` (FK `currencies.code`).
- Geography: `geography(Point, 4326)` for points, `geography(MultiPolygon, 4326)` for areas.
- Soft deletes only where legally needed (`deleted_at`); ledgers are never deleted.
- Enums stored as PostgreSQL enums or `TEXT + CHECK` (chosen for easier migrations: `TEXT + CHECK`).

### 3.3 Entity-relationship overview

```mermaid
erDiagram
    countries ||--o{ cities : has
    currencies ||--o{ countries : "default currency"
    countries ||--o{ document_types : requires
    countries ||--o{ country_payment_methods : offers
    cities ||--o{ city_pricing_rules : "versioned rules"
    vehicle_categories ||--o{ city_pricing_rules : "priced per"
    cities ||--o{ service_areas : geofences

    users ||--o{ user_roles : has
    roles ||--o{ user_roles : grants
    users ||--o| passenger_profiles : has
    users ||--o| driver_profiles : "may have"
    driver_profiles ||--o{ driver_documents : uploads
    driver_profiles ||--o{ vehicles : owns
    vehicles ||--o{ driver_documents : "vehicle docs"
    users ||--o{ device_tokens : registers

    users ||--o{ favorite_drivers : "passenger saves"
    driver_profiles ||--o{ favorite_drivers : "is saved"
    favorite_drivers ||--o{ favorite_shares : "shared to circle"
    users ||--o{ trusted_contacts : "trusted circle"

    users ||--o{ rides : "requests (passenger)"
    driver_profiles ||--o{ rides : drives
    fare_quotes ||--o| rides : "basis for"
    rides ||--o{ ride_offers : negotiation
    rides ||--o{ ride_dispatch_attempts : "who was notified"
    rides ||--o{ ride_status_history : events
    rides ||--o{ ratings : rated
    rides ||--o{ safety_incidents : "may have"
    rides ||--o{ trip_shares : "live share links"
    rides ||--o| payments : settled

    users ||--o{ credit_wallets : "one per currency"
    credit_wallets ||--o{ credit_ledger_transactions : entries
    driver_profiles ||--o{ driver_ledgers : "one per currency"
    driver_ledgers ||--o{ driver_ledger_entries : entries
    ledger_journals ||--o{ credit_ledger_transactions : groups
    ledger_journals ||--o{ driver_ledger_entries : groups
    ledger_journals ||--o{ platform_ledger_entries : groups
    rides ||--o{ change_transfers : "digital change"
```

### 3.4 Table definitions

Below, `→` means foreign key. Only the important columns are shown; standard timestamps are implied.

#### 3.4.1 Geography, currency & configuration

**`currencies`** — ISO 4217 reference
| column | type | notes |
|---|---|---|
| code | CHAR(3) PK | `AOA`, `EUR`, `BRL`, `USD` |
| minor_unit | SMALLINT | decimal places (AOA=2, JPY=0) |
| symbol | TEXT | display only; formatting done via `Intl` |

**`countries`**
| column | type | notes |
|---|---|---|
| id | UUID PK | |
| iso2 | CHAR(2) UNIQUE | `AO`, `PT`, `BR` |
| name_i18n | JSONB | `{"pt":"Angola","en":"Angola"}` |
| default_currency | CHAR(3) → currencies | |
| default_locale | TEXT | BCP-47, e.g. `pt-AO` |
| supported_locales | TEXT[] | `{pt-AO,en}` |
| phone_calling_code | TEXT | `+244` (validation via libphonenumber, not regex) |
| status | TEXT | `DRAFT`, `ACTIVE`, `SUSPENDED` |
| platform_commission_bps | INT | basis points; 1500 = 15% (default; city can override) |
| tax_rules | JSONB | e.g. `{ "vat_bps": 1400, "applies_to": "commission" }` — validated by a Zod schema |
| credits_enabled | BOOLEAN | Innovation 3 feature flag (legal sign-off per country) |
| credits_expiry_days | INT NULL | NULL = no expiry |
| audio_recording_allowed | BOOLEAN | safety feature depends on local law |
| otp_provider_key | TEXT | which SMS adapter to use (`twilio`, `local_x` …) |

**`cities`**
| column | type | notes |
|---|---|---|
| id | UUID PK | |
| country_id | → countries | |
| name_i18n | JSONB | |
| timezone | TEXT | IANA, e.g. `Africa/Luanda` |
| center | geography(Point) | map default |
| status | TEXT | `DRAFT`, `ACTIVE`, `PAUSED` |
| config | JSONB | non-pricing ops settings (see §7.4), Zod-validated |

**`service_areas`** — where VRUMBORA operates & special zones
| column | type | notes |
|---|---|---|
| id, city_id → cities | | |
| kind | TEXT | `OPERATING_AREA`, `AIRPORT`, `RESTRICTED`, `SURCHARGE_ZONE` |
| area | geography(MultiPolygon) | GiST index |
| rules | JSONB | e.g. airport pickup fee |

**`vehicle_categories`** — global catalogue (`ECONOMY`, `COMFORT`, `MOTO`, `XL`) with `name_i18n`, `seats`.
**`city_vehicle_categories`** — which categories are enabled per city (`city_id`, `vehicle_category_id`, `enabled`, `sort_order`).

**`city_pricing_rules`** — versioned; never updated in place once active
| column | type | notes |
|---|---|---|
| id | UUID PK | |
| city_id → cities, vehicle_category_id → vehicle_categories | | |
| version | INT | unique per (city, category) |
| currency | CHAR(3) | |
| base_fare_minor | BIGINT | |
| per_km_minor | BIGINT | |
| per_minute_minor | BIGINT | |
| booking_fee_minor | BIGINT | |
| minimum_fare_minor | BIGINT | absolute minimum ride price |
| floor_ratio_bps | INT | floor = calc × ratio, e.g. 8500 = 85% |
| regulatory_floor_minor | BIGINT NULL | legal minimum if a regulator sets one |
| max_offer_ratio_bps | INT | ceiling vs suggested, e.g. 25000 = 250% (anti-error/anti-abuse) |
| rounding_increment_minor | BIGINT | e.g. round fares to 50 AOA |
| time_of_day_multipliers | JSONB | optional, capped, e.g. `[{"from":"07:00","to":"09:00","bps":11000}]` |
| favorite_priority_window_sec | INT | default 25, CHECK 10–60 |
| favorite_max_pickup_km | NUMERIC(5,2) | eligible radius for favorites |
| public_dispatch_radii_km | NUMERIC[] | expanding rings, e.g. `{2,4,6}` |
| max_counter_offers_per_driver | SMALLINT | e.g. 1 |
| offer_ttl_sec | INT | how long a counter-offer is valid |
| commission_bps | INT NULL | overrides country |
| cancellation_fee_minor | BIGINT | |
| driver_negative_balance_limit_minor | BIGINT | debt cap before driver can't go online |
| max_change_credit_minor | BIGINT | Innovation 3 cap per ride |
| effective_from / effective_to | timestamptz | rule selection by time |
| status | TEXT | `DRAFT`, `ACTIVE`, `RETIRED` |
| created_by → admin_users | | audited |

**`document_types`** — KYC requirements per country (no hardcoded "BI" or "CNH")
| column | type | notes |
|---|---|---|
| id, country_id → countries | | |
| code | TEXT | `NATIONAL_ID`, `DRIVER_LICENSE`, `VEHICLE_REGISTRATION`, `INSURANCE`, `CRIMINAL_RECORD` |
| applies_to | TEXT | `DRIVER` or `VEHICLE` |
| name_i18n | JSONB | |
| required | BOOLEAN | |
| requires_expiry | BOOLEAN | |
| vehicle_category_ids | UUID[] NULL | e.g. MOTO needs different docs |

**`country_payment_methods`** — `country_id`, `method` (`CASH`, `CARD`, `MOBILE_MONEY`, …), `provider_key` (adapter id), `enabled`, `config` (non-secret JSONB; secrets live in the secret manager referenced by key).

#### 3.4.2 Identity, roles & profiles

**`users`**
| column | type | notes |
|---|---|---|
| id | UUID PK | |
| phone_e164 | TEXT UNIQUE | primary login identifier |
| phone_verified_at | timestamptz | |
| email | CITEXT UNIQUE NULL | optional |
| first_name, last_name | TEXT | |
| preferred_locale | TEXT | |
| home_country_id | → countries | |
| status | TEXT | `ACTIVE`, `SUSPENDED`, `BANNED`, `DELETED` |
| last_active_mode | TEXT | `PASSENGER`/`DRIVER` (UX only; never trusted for auth) |
| token_version | INT | bump to invalidate all sessions |

**`roles`** — `code` (`PASSENGER`, `DRIVER`), description. *(Admin roles are separate — see `admin_users`.)*
**`user_roles`** — `user_id`, `role_code`, `granted_at`, `granted_by` (admin id or `SYSTEM`), `revoked_at`. Unique active (user, role).

**`auth_sessions`** — refresh token store: `user_id`, `refresh_token_hash`, `device_id`, `family_id` (rotation/reuse detection), `expires_at`, `revoked_at`, `ip`, `user_agent`.

**`device_tokens`** — `user_id`, `platform` (`ios`/`android`), `token`, `app_version`, `locale`, `last_seen_at`.

**`passenger_profiles`** — `user_id` (PK/FK), `rating_avg`, `rating_count`, `default_payment_method`, `safety_pin_enabled`.

**`driver_profiles`**
| column | type | notes |
|---|---|---|
| id | UUID PK | |
| user_id | → users UNIQUE | |
| city_id | → cities | where they operate |
| status | TEXT | `DRAFT`, `PENDING_REVIEW`, `CHANGES_REQUESTED`, `APPROVED`, `SUSPENDED`, `REJECTED` |
| approved_at / approved_by | | → admin_users |
| suspension_reason | TEXT | |
| active_vehicle_id | → vehicles NULL | |
| rating_avg, rating_count, acceptance_rate, cancellation_rate | | denormalized stats |
| accepts_favorites | BOOLEAN | driver can opt out of being saved |
| accepts_shared_favorites | BOOLEAN | opt-in to be shared with passengers' circles |

**`vehicles`** — `driver_profile_id`, `vehicle_category_id`, `make`, `model`, `year`, `color`, `plate_number`, `plate_country_id`, `status` (`PENDING_REVIEW`, `APPROVED`, `REJECTED`, `INACTIVE`), `approved_by`, `approved_at`. Unique (plate_country_id, plate_number).

**`driver_documents`** — `driver_profile_id`, `vehicle_id NULL`, `document_type_id`, `storage_key` (object storage, encrypted), `status` (`PENDING`, `APPROVED`, `REJECTED`, `EXPIRED`), `expires_on`, `reviewed_by`, `reviewed_at`, `rejection_reason`. A nightly job marks expired docs and can auto-suspend drivers.

**`admin_users`** — staff accounts, separate from app users: `email`, `password_hash` (argon2id), `totp_secret_enc`, `role` (`SUPER_ADMIN`, `OPS_MANAGER`, `KYC_REVIEWER`, `SUPPORT_AGENT`, `FINANCE`, `ANALYST`), `scope_country_ids UUID[]`, `scope_city_ids UUID[]`, `status`.

**`audit_logs`** — append-only: `actor_type` (`ADMIN`/`USER`/`SYSTEM`), `actor_id`, `action`, `entity_type`, `entity_id`, `before` JSONB, `after` JSONB, `ip`, `created_at`.

#### 3.4.3 Trusted network (Innovation 1)

**`favorite_drivers`**
| column | type | notes |
|---|---|---|
| id | UUID PK | |
| passenger_user_id | → users | |
| driver_profile_id | → driver_profiles | |
| source_ride_id | → rides | **must be a COMPLETED ride between them** |
| source | TEXT | `OWN_RIDE` or `SHARED_BY_CONTACT` |
| shared_from_favorite_id | → favorite_drivers NULL | |
| nickname | TEXT NULL | |
| is_active | BOOLEAN | |
| UNIQUE | (passenger_user_id, driver_profile_id) | |

**`trusted_contacts`** — passenger's trusted circle (family/friends)
| column | type | notes |
|---|---|---|
| id | UUID PK | |
| owner_user_id | → users | |
| contact_user_id | → users NULL | if the contact has a VRUMBORA account |
| contact_phone_e164 | TEXT | always kept for SOS SMS |
| display_name | TEXT | |
| relationship | TEXT | `FAMILY`, `FRIEND`, `OTHER` |
| can_receive_sos | BOOLEAN | |
| can_receive_trip_shares | BOOLEAN | |
| can_receive_favorite_shares | BOOLEAN | |
| status | TEXT | `PENDING`, `ACCEPTED`, `DECLINED` (contact must accept to link accounts) |

**`favorite_shares`** — a passenger shares a trusted driver with a circle member
| column | type | notes |
|---|---|---|
| id | UUID PK | |
| favorite_driver_id | → favorite_drivers | |
| from_user_id → users, to_user_id → users | | |
| status | TEXT | `PENDING`, `ACCEPTED`, `DECLINED`, `REVOKED` |
| responded_at | timestamptz | on ACCEPTED, a `favorite_drivers` row (`source=SHARED_BY_CONTACT`) is created for the recipient |

Shares are only possible if the driver has `accepts_shared_favorites = true`. No phone number of the driver is ever exposed — "contact sharing" means sharing the in-app trusted relationship (name, photo, rating, vehicle).

#### 3.4.4 Pricing, rides & negotiation (Innovation 2)

**`fare_quotes`** — server-computed, short-lived, the only source of fare bounds
| column | type | notes |
|---|---|---|
| id | UUID PK | |
| passenger_user_id | → users | |
| city_id, vehicle_category_id, pricing_rule_id | FKs | snapshot reference |
| pickup, dropoff | geography(Point) | |
| pickup_address, dropoff_address | TEXT | |
| distance_m, duration_s | INT | from Google Routes API (server) |
| route_polyline | TEXT | |
| currency | CHAR(3) | |
| suggested_fare_minor | BIGINT | |
| minimum_floor_fare_minor | BIGINT | |
| maximum_offer_fare_minor | BIGINT | |
| breakdown | JSONB | base, distance, time, fees — for transparency |
| expires_at | timestamptz | e.g. +5 min |
| consumed_by_ride_id | UUID NULL | one quote → one ride |

**`rides`**
| column | type | notes |
|---|---|---|
| id | UUID PK | |
| passenger_user_id | → users | |
| driver_profile_id | → driver_profiles NULL | set on assignment |
| vehicle_id | → vehicles NULL | snapshot of vehicle used |
| city_id, vehicle_category_id | FKs | |
| fare_quote_id | → fare_quotes UNIQUE | |
| pricing_rule_id | → city_pricing_rules | snapshot |
| status | TEXT | see state machine §6.5 |
| dispatch_phase | TEXT NULL | `PRIORITY_FAVORITES`, `PUBLIC_DISPATCH` |
| phase_started_at / phase_deadline_at | timestamptz | |
| pickup, dropoff | geography(Point) | GiST indexes |
| currency | CHAR(3) | |
| suggested_fare_minor, minimum_floor_fare_minor, maximum_offer_fare_minor | BIGINT | copied from quote (immutable) |
| passenger_offer_minor | BIGINT | current passenger offer |
| agreed_fare_minor | BIGINT NULL | final agreed price |
| credits_reserved_minor | BIGINT DEFAULT 0 | credits held for this ride |
| credits_applied_minor | BIGINT DEFAULT 0 | captured on completion |
| cash_payable_minor | BIGINT NULL | `agreed − credits_applied` |
| payment_method | TEXT | `CASH`, `CARD`, … |
| commission_bps | INT | snapshot |
| start_pin_hash | TEXT NULL | 4-digit safety PIN to start the trip |
| assigned_via | TEXT NULL | `FAVORITE_PRIORITY`, `PUBLIC_ACCEPT`, `COUNTER_OFFER` |
| requested_at, assigned_at, arrived_at, started_at, completed_at, cancelled_at | timestamptz | |
| cancelled_by, cancellation_reason | TEXT | |
| actual_distance_m, actual_duration_s | INT | |
| route_trace | geography(LineString) NULL | simplified trip path, written at completion |
| version | INT | optimistic locking |

DB constraints (defence in depth — application validates first, DB rejects anything that slips through):
```sql
CHECK (passenger_offer_minor >= minimum_floor_fare_minor
       AND passenger_offer_minor <= maximum_offer_fare_minor)
CHECK (agreed_fare_minor IS NULL OR agreed_fare_minor >= minimum_floor_fare_minor)
CHECK (credits_applied_minor >= 0 AND credits_applied_minor <= COALESCE(agreed_fare_minor, credits_applied_minor))
-- one active ride per passenger:
CREATE UNIQUE INDEX one_active_ride_per_passenger ON rides(passenger_user_id)
  WHERE status IN ('SEARCHING','DRIVER_ASSIGNED','DRIVER_ARRIVING','DRIVER_ARRIVED','IN_PROGRESS');
-- one active ride per driver:
CREATE UNIQUE INDEX one_active_ride_per_driver ON rides(driver_profile_id)
  WHERE status IN ('DRIVER_ASSIGNED','DRIVER_ARRIVING','DRIVER_ARRIVED','IN_PROGRESS');
```

**`ride_offers`** — the negotiation log
| column | type | notes |
|---|---|---|
| id | UUID PK | |
| ride_id | → rides | |
| driver_profile_id | → driver_profiles NULL | NULL for passenger offers |
| kind | TEXT | `PASSENGER_OFFER`, `PASSENGER_RAISE`, `DRIVER_ACCEPT`, `DRIVER_COUNTER` |
| amount_minor | BIGINT | CHECK via trigger against ride floor/ceiling |
| eta_to_pickup_s | INT NULL | for driver offers, shown to passenger |
| dispatch_phase | TEXT | phase when offer was made |
| status | TEXT | `ACTIVE`, `ACCEPTED`, `DECLINED`, `EXPIRED`, `WITHDRAWN`, `SUPERSEDED` |
| expires_at | timestamptz | |
| idempotency_key | TEXT UNIQUE | |

**`ride_dispatch_attempts`** — who was notified, when, and the response (powers fairness analytics and debugging)
`ride_id`, `driver_profile_id`, `phase`, `ring_km`, `distance_m`, `eta_s`, `notified_at`, `response` (`ACCEPTED`, `COUNTERED`, `DECLINED`, `IGNORED`, `TOO_LATE`), `responded_at`.

**`ride_status_history`** — append-only: `ride_id`, `from_status`, `to_status`, `actor_type`, `actor_id`, `metadata`, `created_at`.

#### 3.4.5 Money: credits, ledgers & payments (Innovation 3)

**Concept — double-entry bookkeeping.** Every money event is a **journal** (`ledger_journals`) with several **entries** that must sum to zero. Entries live in three tables (passenger credits, driver ledger, platform accounts) but all reference the same journal. Because entries are never edited, the full history is always auditable.

**`ledger_journals`**
| column | type | notes |
|---|---|---|
| id | UUID PK | |
| type | TEXT | `RIDE_SETTLEMENT`, `CREDIT_REDEMPTION`, `CHANGE_AS_CREDITS`, `PROMO_GRANT`, `DRIVER_PAYOUT`, `DRIVER_DEBT_PAYMENT`, `ADJUSTMENT`, `CREDIT_EXPIRY`, `REVERSAL` |
| currency | CHAR(3) | single currency per journal (no FX inside a journal) |
| ride_id | → rides NULL | |
| idempotency_key | TEXT UNIQUE | a retried request can never double-post |
| reverses_journal_id | → ledger_journals NULL | corrections are new reversing journals, never edits |
| created_by_type / created_by_id | | user, admin, system |
| memo | TEXT | |

**`credit_wallets`** — one per (user, currency)
| column | type | notes |
|---|---|---|
| id | UUID PK | |
| user_id | → users | |
| country_id | → countries | |
| currency | CHAR(3) | |
| balance_minor | BIGINT | cached sum of entries, CHECK ≥ 0 |
| reserved_minor | BIGINT | held for in-progress rides, CHECK 0 ≤ reserved ≤ balance |
| version | INT | optimistic lock |
| status | TEXT | `ACTIVE`, `FROZEN` |
| UNIQUE | (user_id, currency) | |

**`credit_ledger_transactions`** — append-only wallet entries
`id`, `journal_id → ledger_journals`, `wallet_id → credit_wallets`, `amount_minor` (signed: + credit in, − credit out), `balance_after_minor`, `kind` (`CHANGE_RECEIVED`, `RIDE_REDEMPTION`, `PROMO`, `REFUND`, `EXPIRY`, `ADJUSTMENT`), `expires_at NULL` (for expiring lots), `ride_id NULL`, `created_at`.

**`driver_ledgers`** — one per (driver, currency); positive balance = platform owes driver, negative = driver owes platform
`id`, `driver_profile_id`, `currency`, `balance_minor` (may be negative), `version`, `status`. UNIQUE (driver_profile_id, currency).

**`driver_ledger_entries`** — append-only
`id`, `journal_id`, `driver_ledger_id`, `amount_minor` (signed), `balance_after_minor`, `kind` (`COMMISSION`, `TAX_ON_COMMISSION`, `CREDITS_REDEEMED_COMPENSATION`, `CHANGE_ISSUED`, `PROMO_COMPENSATION`, `PAYOUT`, `DEBT_PAYMENT`, `CANCELLATION_FEE`, `ADJUSTMENT`), `ride_id NULL`, `created_at`.

**`platform_accounts`** + **`platform_ledger_entries`** — system accounts per currency: `COMMISSION_REVENUE`, `TAX_PAYABLE`, `CREDITS_LIABILITY`, `PROMO_EXPENSE`, `DRIVER_RECEIVABLES_CLEARING`, `CASH_CLEARING`.

**`change_transfers`** — the "Send Change as Credits" request & confirmation
| column | type | notes |
|---|---|---|
| id | UUID PK | |
| ride_id | → rides UNIQUE | one change transfer per ride |
| driver_profile_id, passenger_user_id | FKs | |
| currency | CHAR(3) | |
| cash_payable_minor | BIGINT | what the passenger owed in cash |
| cash_received_minor | BIGINT | bill amount the driver says they received |
| change_amount_minor | BIGINT | CHECK > 0 AND ≤ cash_received − cash_payable |
| status | TEXT | `PROPOSED`, `CONFIRMED`, `DISPUTED`, `EXPIRED`, `REVERSED` |
| journal_id | → ledger_journals NULL | set on CONFIRMED |
| proposed_at, confirmed_at, expires_at | timestamptz | |

**`payments`** — one per ride (or per attempt for electronic methods)
`ride_id`, `method`, `provider_key`, `provider_reference`, `amount_minor`, `currency`, `status` (`PENDING`, `AUTHORIZED`, `CAPTURED`, `FAILED`, `REFUNDED`, `CASH_COLLECTED`), `raw_response` (sanitized JSONB).

**`payouts`** / **`driver_debt_payments`** — settlement of driver ledger balances through country payment providers.

#### 3.4.6 Ratings, safety, support, promotions, notifications

**`ratings`** — `ride_id`, `rater_user_id`, `ratee_user_id`, `rater_role` (`PASSENGER`/`DRIVER`), `stars` (1–5), `tags TEXT[]` (e.g. `clean_car`, `safe_driving`), `comment`, `created_at`. UNIQUE (ride_id, rater_role). Rating screen includes "Save as Favorite Driver" (writes `favorite_drivers`).

**`safety_incidents`**
| column | type | notes |
|---|---|---|
| id | UUID PK | |
| ride_id | → rides NULL | |
| reporter_user_id | → users | |
| reporter_role | TEXT | |
| type | TEXT | `SOS`, `ACCIDENT`, `HARASSMENT`, `ROUTE_DEVIATION`, `UNSAFE_DRIVING`, `OTHER` |
| severity | TEXT | `CRITICAL`, `HIGH`, `MEDIUM`, `LOW` |
| location | geography(Point) | |
| description | TEXT | |
| audio_storage_key | TEXT NULL | encrypted, only if country allows & user consented |
| status | TEXT | `OPEN`, `ACKNOWLEDGED`, `ESCALATED`, `RESOLVED` |
| assigned_admin_id | → admin_users | |
| contacts_notified_at | timestamptz | |

**`trip_shares`** — `ride_id`, `shared_by_user_id`, `token_hash`, `recipient_contact_id NULL`, `expires_at` (ride end + 30 min), `revoked_at`. Public page shows live position without login.

**`support_tickets`** / **`support_messages`** — `user_id`, `ride_id NULL`, `category`, `status`, `priority`, `assigned_admin_id`; messages thread.

**`promotions`** — `country_id`, `city_ids`, `code`, `kind` (`CREDIT_GRANT`, `PERCENT_OFF`, `FIXED_OFF`), `value`, `budget_minor`, `max_redemptions_per_user`, `starts_at`, `ends_at`, `status`. Promotions that discount rides are funded by the platform (`PROMO_EXPENSE`) — **never** reduce the driver's agreed fare, and never lower a fare below the floor *for the driver's earnings*.
**`promotion_redemptions`** — `promotion_id`, `user_id`, `ride_id`, `journal_id`.

**`notifications`** — in-app inbox: `user_id`, `type`, `title_key`, `body_key`, `params` JSONB (translated by locale at send time), `read_at`.

**`outbox_events`** — reliable domain events: `aggregate_type`, `aggregate_id`, `event_type`, `payload`, `published_at`. Written in the same transaction as the business change.

### 3.5 Worked ledger examples (currency: AOA, commission 15%)

**Example A — Credits applied at checkout.** Fare 1,700; passenger has 300 credits; cash payable = 1,400.

| Account | Entry | Why |
|---|---|---|
| Passenger credit wallet | −300 | credits redeemed |
| Platform `CREDITS_LIABILITY` | +300 (liability reduced) | balancing |
| Driver ledger | +300 | platform owes driver the part not paid in cash |
| Driver ledger | −255 | commission (15% of 1,700) |
| Platform `COMMISSION_REVENUE` | +255 | |
| Platform `DRIVER_RECEIVABLES_CLEARING` | −300 / +255 balancing | |

Driver result: received 1,400 cash + 45 net on ledger = **1,445 = 1,700 − 255**. ✅

**Example B — Change as credits.** Fare 1,700 cash, no credits. Passenger hands 2,000; driver has no change → proposes 300 as credits; passenger confirms.

| Account | Entry |
|---|---|
| Passenger credit wallet | +300 (`CHANGE_RECEIVED`) |
| Driver ledger | −300 (`CHANGE_ISSUED`) — driver kept 300 extra cash |
| Driver ledger | −255 (`COMMISSION`) |
| Platform accounts | balancing entries (`CREDITS_LIABILITY` −300 …) |

Driver result: received 2,000 cash − 555 owed = **1,445**. Same earnings, no change problem. ✅
**Invariant:** total passenger credits outstanding = `CREDITS_LIABILITY` balance, always backed by driver receivables or promo expense. A nightly reconciliation job verifies `SUM(entries per journal) = 0` and `wallet.balance = SUM(wallet entries)`; any mismatch pages the on-call engineer.

---

## 4. Core API Specification & WebSocket Events

### 4.1 In plain words

- **REST endpoints** are like counters at an office: you ask for something specific and get a definite answer. We use them for every *command* (anything that changes data), because they're easy to retry safely and easy to secure.
- **WebSocket events** are like a loudspeaker announcing news to you. We use them for *notifications* the server pushes, plus one high-frequency command: the driver's GPS location.

### 4.2 Conventions

- Base path `/v1`. JSON. `Authorization: Bearer <access_token>`.
- `Accept-Language` for localized messages; `X-App-Version` + `X-Platform` (server can force-upgrade outdated apps).
- `Idempotency-Key: <uuid>` **required** on every money- or ride-changing POST. The server stores the key + response for 24h; retries return the same response.
- Money always as `{ "amountMinor": 170000, "currency": "AOA" }`.
- Errors: RFC 7807 problem+json with a stable `code` the app translates, e.g.:
```json
{ "type": "https://errors.vrumbora.com/offer-below-floor",
  "code": "OFFER_BELOW_FLOOR", "status": 422,
  "detail": "Offer is below the minimum allowed fare.",
  "params": { "minimumFloorFare": { "amountMinor": 145000, "currency": "AOA" } } }
```
- Guards: 🅿 = Passenger mode token required · 🅳 = Driver mode token required (and driver APPROVED) · 🅰 = admin with role/scope · 🌐 = public.

### 4.3 REST endpoints

#### Auth & mode switching
| Method & path | Guard | Purpose |
|---|---|---|
| `POST /v1/auth/otp/request` | 🌐 (rate-limited) | send OTP to phone (country SMS adapter) |
| `POST /v1/auth/otp/verify` | 🌐 | verify OTP → `{accessToken, refreshToken, user, availableModes}` (token in PASSENGER mode) |
| `POST /v1/auth/refresh` | 🌐 + refresh token | rotate refresh token, new access token (same mode) |
| `POST /v1/auth/logout` | any | revoke session |
| `GET /v1/me` | any | profile, roles, `availableModes`, driver status |
| `POST /v1/me/mode` | any | body `{ "mode": "DRIVER" }` → server checks eligibility & no active ride in current mode → **new access token** scoped to that mode. Errors: `DRIVER_NOT_APPROVED`, `ACTIVE_RIDE_IN_PROGRESS`, `DRIVER_SUSPENDED`, `DRIVER_BALANCE_LIMIT_EXCEEDED` (switch allowed, but going online blocked) |
| `POST /v1/me/devices` | any | register FCM/APNs token |

#### Configuration
| `GET /v1/config/bootstrap?lat&lng` | any | resolves city from location (PostGIS point-in-polygon) → enabled categories, currency, locale, feature flags, min app version |
|---|---|---|

#### Passenger: profile, trusted circle, favorites
| Method & path | Guard | Purpose |
|---|---|---|
| `GET/POST /v1/trusted-contacts`, `PATCH/DELETE /v1/trusted-contacts/:id` | 🅿 | manage circle |
| `POST /v1/trusted-contacts/:id/respond` | any | contact accepts/declines link |
| `GET /v1/favorites` | 🅿 | list favorite drivers with online status (coarse: "online nearby" yes/no — never exact location) |
| `POST /v1/favorites` | 🅿 | `{ rideId }` → requires COMPLETED ride with that driver |
| `DELETE /v1/favorites/:id` | 🅿 | |
| `POST /v1/favorites/:id/shares` | 🅿 | `{ trustedContactId }` share driver with circle member |
| `POST /v1/favorite-shares/:id/respond` | 🅿 | accept/decline a shared favorite |

#### Driver onboarding & KYC
| Method & path | Guard | Purpose |
|---|---|---|
| `POST /v1/driver/application` | 🅿 | start driver application (creates `driver_profiles` DRAFT) — available from Passenger mode |
| `GET /v1/driver/application` | 🅿 | status + required documents for the user's country |
| `POST /v1/driver/documents/upload-url` | 🅿 | returns pre-signed upload URL (file goes straight to storage) |
| `POST /v1/driver/documents` | 🅿 | register uploaded document |
| `POST /v1/driver/vehicles` | 🅿 | add vehicle |
| `POST /v1/driver/application/submit` | 🅿 | → `PENDING_REVIEW` |

#### Driver operations
| Method & path | Guard | Purpose |
|---|---|---|
| `POST /v1/driver/availability` | 🅳 | `{ "online": true, "vehicleId" }` → checks docs valid, balance above limit, vehicle approved |
| `GET /v1/driver/ride-requests` | 🅳 | currently visible requests (resync after reconnect) |
| `POST /v1/driver/ride-requests/:rideId/accept` | 🅳 | accept passenger's current offer (atomic, first wins) |
| `POST /v1/driver/ride-requests/:rideId/counter` | 🅳 | `{ amountMinor }` within [floor, max], limited per driver |
| `POST /v1/driver/ride-requests/:rideId/decline` | 🅳 | |
| `POST /v1/driver/rides/:id/arrived` | 🅳 | |
| `POST /v1/driver/rides/:id/start` | 🅳 | `{ pin }` if passenger safety PIN enabled |
| `POST /v1/driver/rides/:id/complete` | 🅳 | → settlement; returns `cashPayable` |
| `POST /v1/driver/rides/:id/change-credits` | 🅳 | `{ cashReceivedMinor, changeAmountMinor }` → `change_transfers` PROPOSED |
| `POST /v1/driver/rides/:id/cancel` | 🅳 | with reason |
| `GET /v1/driver/ledger` | 🅳 | balance, entries, debt limit |
| `GET /v1/driver/earnings?from&to` | 🅳 | |

#### Fares & rides (passenger)
| Method & path | Guard | Purpose |
|---|---|---|
| `POST /v1/fares/quote` | 🅿 | `{pickup, dropoff, vehicleCategoryId}` → `{quoteId, suggested, minimumFloor, maximumOffer, breakdown, expiresAt, creditsAvailable}` |
| `POST /v1/rides` | 🅿 | `{quoteId, offerMinor, paymentMethod, applyCredits}` → ride in SEARCHING |
| `GET /v1/rides/active` | 🅿/🅳 | single source of truth after reconnect |
| `GET /v1/rides/:id` | owner | |
| `POST /v1/rides/:id/offer` | 🅿 | raise offer while searching (≥ current, ≤ max) |
| `GET /v1/rides/:id/offers` | 🅿 | active counter-offers |
| `POST /v1/rides/:id/offers/:offerId/accept` | 🅿 | accept counter-offer (atomic) |
| `POST /v1/rides/:id/offers/:offerId/decline` | 🅿 | |
| `POST /v1/rides/:id/cancel` | 🅿 | fee rules from pricing snapshot |
| `POST /v1/rides/:id/change-credits/:transferId/confirm` | 🅿 | confirm/dispute driver's change |
| `POST /v1/rides/:id/rating` | 🅿/🅳 | `{ stars, tags, comment, saveAsFavorite? }` |
| `GET /v1/rides?cursor` | 🅿 | history |

#### Wallet
| `GET /v1/wallet` | 🅿 | balances per currency (only the current country's usable) |
|---|---|---|
| `GET /v1/wallet/transactions?cursor` | 🅿 | entries |
| `POST /v1/promotions/redeem` | 🅿 | `{ code }` |

#### Safety & support
| Method & path | Guard | Purpose |
|---|---|---|
| `POST /v1/safety/sos` | 🅿/🅳 | `{ rideId?, location }` → incident CRITICAL, notify contacts + ops |
| `POST /v1/safety/incidents` | 🅿/🅳 | non-emergency report |
| `POST /v1/safety/incidents/:id/audio-upload-url` | 🅿/🅳 | only if country allows & consent given |
| `POST /v1/rides/:id/share` | 🅿 | create trip share link (to trusted contacts) |
| `GET /v1/public/trips/:token` | 🌐 | live trip view (limited data) |
| `POST /v1/support/tickets`, `GET /v1/support/tickets`, `POST /v1/support/tickets/:id/messages` | any | |

#### Admin (`/v1/admin/*`, all 🅰, scoped by country/city)
| Area | Endpoints |
|---|---|
| Geography & config | `CRUD /countries`, `/cities`, `/service-areas`, `/document-types`, `/payment-methods` |
| Pricing | `GET/POST /cities/:id/pricing-rules` (create version as DRAFT), `POST /pricing-rules/:id/activate`, `POST /pricing-rules/:id/simulate` (preview fares for sample trips) |
| KYC | `GET /drivers?status=PENDING_REVIEW`, `GET /drivers/:id`, `POST /drivers/:id/documents/:docId/approve|reject`, `POST /drivers/:id/vehicles/:vid/approve|reject`, `POST /drivers/:id/approve`, `POST /drivers/:id/suspend`, `POST /drivers/:id/reinstate` |
| Ops | `GET /rides?filters`, `GET /rides/:id` (with dispatch attempts & offers timeline), `GET /live-map` (drivers online by city) |
| Finance | `GET /ledgers/drivers`, `POST /ledgers/adjustments` (requires FINANCE role + reason; creates reversing journals, dual approval above threshold), `GET /reconciliation/reports`, `GET /change-transfers?status=DISPUTED` |
| Safety & support | `GET /safety/incidents`, `PATCH /safety/incidents/:id`, `GET/PATCH /support/tickets` |
| Promotions & reports | `CRUD /promotions`, `GET /reports/{rides,revenue,drivers,favorites,negotiation}` |
| Audit | `GET /audit-logs` |

### 4.4 WebSocket design

**Connection:** `wss://api.vrumbora.com/realtime` (Socket.IO). Access token sent in the handshake `auth` payload; server validates, reads `mode`, and joins rooms:
- `user:{userId}` — always
- `driver:{driverProfileId}` — only when token mode = DRIVER
- `ride:{rideId}` — joined by server when the user becomes a participant of a ride; left when ride ends

Token expiry: client sends `auth.refresh` with a new token; server re-validates and re-assigns rooms. On mode switch, the server **disconnects** old-mode rooms (event `session.mode_changed`).

All server events carry an envelope: `{ id, type, occurredAt, version, data }`. Clients deduplicate by `id`; important state is always re-fetchable via REST.

#### Client → Server
| Event | Mode | Payload | Notes |
|---|---|---|---|
| `driver.location.update` | 🅳 | `{lat, lng, heading, speed, accuracy, ts}` | every 3–5 s when online/on trip; throttled server-side; rejected if not online |
| `passenger.location.update` | 🅿 | `{lat, lng, ts}` | only during pickup phase (helps driver find passenger), optional |
| `auth.refresh` | any | `{accessToken}` | |
| `ping` / ack | any | | latency/heartbeat |

#### Server → Client
| Event | Recipient room | Payload (key fields) | When |
|---|---|---|---|
| `session.mode_changed` | `user:` | `{mode}` | after `POST /me/mode` |
| `driver.approval_updated` | `user:` | `{status, reason?}` | admin approves/rejects/suspends |
| `ride.request.priority` | `driver:` (favorites only) | `{rideId, pickup(approx), dropoffArea, distanceToPickupM, offer, floor, max, phaseDeadlineAt, isFavorite: true, passengerFirstName, passengerRating}` | PRIORITY_FAVORITES phase |
| `ride.request.new` | `driver:` (eligible nearby) | same, `isFavorite: false` | PUBLIC_DISPATCH phase / ring expansion |
| `ride.request.updated` | `driver:` | `{rideId, offer}` | passenger raised offer |
| `ride.request.withdrawn` | `driver:` | `{rideId, reason}` (`TAKEN`, `CANCELLED`, `PHASE_ENDED`) | remove from driver screen |
| `ride.phase_changed` | `user:` (passenger) | `{rideId, phase: "PUBLIC_DISPATCH"}` | favorites window ended |
| `ride.offer.countered` | `user:` (passenger) | `{rideId, offerId, driver{name, rating, vehicle, isFavorite}, amount, etaS, expiresAt}` | driver counter-offer |
| `ride.offer.expired` / `ride.offer.declined` | `driver:` | `{rideId, offerId}` | |
| `ride.driver_assigned` | `ride:` | `{rideId, driver, vehicle, agreedFare, cashPayable, creditsApplied, etaS, assignedVia}` | |
| `ride.driver_location` | `ride:` | `{lat, lng, heading, etaS}` | throttled to ~1/2 s |
| `ride.status_changed` | `ride:` | `{rideId, status, at}` | ARRIVED, IN_PROGRESS, COMPLETED, CANCELLED |
| `ride.completed_summary` | `ride:` | `{agreedFare, creditsApplied, cashPayable}` | |
| `wallet.change.proposed` | `user:` (passenger) | `{transferId, rideId, cashReceived, changeAmount, expiresAt}` | driver tapped "Send change as credits" |
| `wallet.change.resolved` | `user:` + `driver:` | `{transferId, status}` | confirmed/disputed/expired |
| `wallet.credited` / `wallet.debited` | `user:` | `{amount, balance, kind}` | |
| `driver.ledger_updated` | `driver:` | `{balance, limit, canGoOnline}` | |
| `safety.sos.acknowledged` | `user:` | `{incidentId, by}` | ops acknowledged |
| `favorite.share_received` | `user:` | `{shareId, fromName, driver}` | |
| `notification.new` | `user:` | in-app inbox item | |

**Push notifications (FCM/APNs)** mirror the critical events (`ride.request.*`, `ride.driver_assigned`, `ride.offer.countered`, `wallet.change.proposed`, SOS), because the app may be backgrounded or the socket dropped. Driver ride requests use high-priority data messages.

---

## 5. Authentication, RBAC & Security Architecture

### 5.1 In plain words

- You log in with your phone number and a one-time SMS code.
- The server gives the app a short-lived "badge" (access token, 15 min) that says *who you are* and *which mode you're in*, plus a long-lived "renewal ticket" (refresh token).
- To enter Driver Mode, the app asks the server for a **Driver badge**. The server only issues it if an admin approved you. Every driver endpoint checks for that badge **and** re-checks that you're still approved. Hiding a button in the app is not security — the server check is.

### 5.2 Token design

```
Access token (JWT, 15 min, signed with asymmetric key — ES256, key ID rotation):
{
  "sub": "user-uuid",
  "sid": "session-uuid",
  "roles": ["PASSENGER","DRIVER"],
  "mode": "DRIVER",            // the active mode
  "dpid": "driver-profile-uuid", // only in DRIVER mode
  "ctry": "AO",
  "tv": 3,                     // token_version (mass revocation)
  "iat": ..., "exp": ...
}
Refresh token: opaque random 256-bit, stored hashed (SHA-256) in auth_sessions,
rotated on every use; reuse of an old token ⇒ whole session family revoked.
Mobile storage: expo-secure-store (Keychain / Android Keystore). Never AsyncStorage.
```

### 5.3 Mode switching flow

```mermaid
sequenceDiagram
    participant App
    participant API as NestJS (auth + drivers)
    participant DB as PostgreSQL
    App->>API: POST /v1/me/mode {mode: DRIVER}
    API->>DB: user_roles has DRIVER? driver_profiles.status = APPROVED?<br/>active vehicle approved? docs not expired? user not suspended?
    API->>DB: any active ride as passenger? (block if yes)
    alt eligible
        API-->>App: 200 {accessToken(mode=DRIVER), driverProfile}
        API-->>App: WS session.mode_changed
        App->>App: swap to DriverNavigator, request location permission
    else not eligible
        API-->>App: 403 {code: DRIVER_NOT_APPROVED | ...}
    end
```

### 5.4 Backend RBAC enforcement (NestJS)

Layered guards, applied globally with opt-outs only for `@Public()` routes:
1. `JwtAuthGuard` — signature, expiry, `tv` matches `users.token_version` (cached in Redis, 60 s).
2. `ModeGuard` — `@RequireMode('DRIVER')` on driver controllers; rejects tokens in the wrong mode.
3. `DriverEligibilityGuard` — for driver endpoints, reads driver status from Redis cache (`driver:status:{id}`), invalidated immediately on admin suspend → suspension takes effect within seconds, not 15 min.
4. `ResourceOwnershipGuard` / policy checks — e.g., only the ride's passenger or assigned driver may read it (prevents IDOR).
5. `AdminRoleGuard` + `ScopeGuard` — `@AdminRoles('KYC_REVIEWER')` and country/city scope check against the entity.

Mobile UI mirrors permissions (`availableModes` from `/me`) purely for UX.

### 5.5 Driver approval gating

```
DRAFT ─submit─▶ PENDING_REVIEW ─approve─▶ APPROVED ─suspend─▶ SUSPENDED ─reinstate─▶ APPROVED
                     │   ▲                                 │
          request changes│   │resubmit                      └─(docs expired: auto-suspend)
                     ▼   │
              CHANGES_REQUESTED          PENDING_REVIEW ─reject─▶ REJECTED
```
- Approval requires: all `required` document types for the country approved & unexpired, at least one approved vehicle, reviewer with `KYC_REVIEWER` role scoped to that city.
- Approval grants role `DRIVER` in `user_roles` + audit log; suspension leaves the role but blocks the Driver token (status check) and forces any online session offline.
- Optional "four-eyes" setting per country: a second reviewer must confirm.

### 5.6 API key & secret protection

| Secret | Where it lives | Protection |
|---|---|---|
| Google Maps **mobile** keys | in app binary (unavoidable) | restricted to Android package + SHA-1 and iOS bundle ID; only Maps SDK & Places Autocomplete enabled; quota alerts |
| Google Maps **server** key | backend secret manager | IP-restricted to backend egress; only Routes/Geocoding APIs; never sent to clients |
| JWT signing keys | secret manager (KMS-backed) | rotation with `kid`; old public keys kept for validation window |
| DB/Redis credentials, SMS & payment provider secrets | secret manager → env vars at runtime | never in Git; `.env.example` with placeholders only; `gitleaks` scan in CI |
| Mobile build secrets | EAS Secrets / GitHub Actions secrets | |
| KYC documents | private bucket, SSE encryption | pre-signed URLs (5 min) for upload/view; viewing logged in `audit_logs` |

### 5.7 Ledger integrity

1. **Single writer:** only the `ledger` module writes ledger tables; DB role for the app has no `UPDATE/DELETE` on entry tables (enforced with PostgreSQL grants + trigger that raises on UPDATE/DELETE).
2. **Atomic journals:** journal + all entries + cached balances written in one `SERIALIZABLE` (or `REPEATABLE READ` + `SELECT … FOR UPDATE` on wallet rows) transaction; balancing check before commit.
3. **Idempotency:** unique `idempotency_key` on journals; ride settlement keyed as `ride:{id}:settlement`, change as `ride:{id}:change`.
4. **Constraints:** wallet `balance_minor ≥ 0`, `reserved ≤ balance`; change ≤ `cash_received − cash_payable` and ≤ city cap.
5. **Two-sided confirmation** for change: passenger must confirm within N minutes (default 10); if not confirmed → `EXPIRED`, no credits move. Disputes go to support.
6. **Corrections only via reversing journals**, admin adjustments require reason, FINANCE role, and dual approval above threshold.
7. **Reconciliation job** nightly + on-demand: sums per journal = 0; cached balances = sum of entries; credits outstanding = liability account.
8. **Velocity/fraud rules:** max change transfers per driver/day, per passenger/day; alerts for unusual pairs (same driver ↔ passenger repeatedly).

### 5.8 General application security

- OTP: 6 digits, 5 min TTL, stored hashed in Redis, max 5 attempts, per-phone and per-IP rate limits, exponential resend backoff; detection of SMS pumping (block premium number ranges, per-country daily caps).
- Rate limiting via Redis (`@nestjs/throttler` + Redis storage) per user, IP and endpoint.
- Input validation with Zod on every endpoint; output DTOs never leak internal fields (e.g., driver exact location to non-participants, passenger phone to drivers).
- **Phone number masking:** drivers and passengers communicate via in-app chat / masked calls (provider adapter), never seeing real numbers.
- Helmet headers, strict CORS (admin origin only), CSRF protection for admin (cookie-based session with SameSite=strict).
- Admin: email + password (argon2id) + mandatory TOTP, IP allowlist option, session timeout, all writes audited.
- PII: encryption at rest (managed DB), column-level encryption for document numbers; data retention policies per country; account deletion flow (required by App Store/Play).
- Dependency scanning (Dependabot/Renovate), SAST (CodeQL), container scanning (Trivy).
- Mobile: certificate pinning considered for later (operational risk), jailbreak/root detection soft-signal for drivers, no secrets in JS bundle.

---

## 6. Real-Time Location & Dispatch Architecture

### 6.1 In plain words

- Drivers' phones send their position every few seconds. We keep these "live dots" in **Redis**, which is in memory and extremely fast at "find all drivers within 3 km".
- We **don't** store every dot in PostgreSQL (that would be millions of rows per day). PostgreSQL gets the important geography: city boundaries, airports, and a simplified path of each completed trip.
- When a ride is requested, the **matching engine** first gives the passenger's favorite drivers an exclusive 25-second chance. A "timer" stored in Redis guarantees the switch to public dispatch happens even if a server restarts.

### 6.2 Driver location pipeline

```
Driver phone (expo-location + expo-task-manager background task)
  │  every 3–5 s while moving, every 15–30 s when stationary (adaptive)
  │  batched if offline, newest-first on reconnect
  ▼
WS driver.location.update ──▶ LocationGateway (validate: mode=DRIVER, online, speed sanity,
                                               accuracy < 100m, timestamp monotonic)
  │
  ├─▶ Redis GEOADD geo:drivers:{cityId}:{categoryId}:available  (only if AVAILABLE)
  ├─▶ Redis HSET  driver:state:{driverId} {lat,lng,heading,status,rideId,ts} + EXPIRE 60s
  ├─▶ If on ride: publish to ride:{rideId} room (throttled), append to Redis stream trip:{rideId}
  └─▶ Every 30 s sample → (optional) PostGIS driver_location_samples for heatmaps (partitioned, 30-day retention)

Stale cleanup job (every 15 s): drivers whose driver:state expired → ZREM from GEO sets, mark OFFLINE.
On ride completion: trip stream simplified (Douglas-Peucker) → rides.route_trace (LineString) in PostGIS.
```

**Redis keys**
| Key | Type | Purpose |
|---|---|---|
| `geo:drivers:{cityId}:{categoryId}:available` | GEO (sorted set) | candidate search (`GEOSEARCH … BYRADIUS … ASC COUNT`) |
| `driver:state:{driverId}` | HASH + TTL | heartbeat, status (`AVAILABLE`, `OFFERING`, `ON_RIDE`), current ride |
| `driver:status:{driverId}` | STRING | cached approval status (for guards) |
| `ride:lock:{rideId}` | STRING (SET NX PX) | short lock during accept operations (optimization; DB is final arbiter) |
| `ride:candidates:{rideId}` | SET | drivers already notified (avoid duplicates) |
| `driver:offering:{driverId}` | SET + TTL | rides a driver currently sees (cap concurrent requests per driver) |
| BullMQ queues `dispatch`, `notifications`, `settlement`, `expiry` | | timers & async jobs |

**Background location on mobile (battery & OS rules):**
- Android: foreground service with a persistent notification ("VRUMBORA Driver: you are online") — required by Android 14+; `ACCESS_BACKGROUND_LOCATION` requested only when the user goes online for the first time, with an explanatory screen first.
- iOS: "Always" location permission requested only for Driver Mode, `UIBackgroundModes: location`, `showsBackgroundLocationIndicator`, `pausesUpdatesAutomatically=false` only while on trip.
- Accuracy: `Balanced` when waiting, `High` during pickup/trip. Distance filter ~10–20 m.
- Tracking starts on `availability=online` or ride start; stops on offline, mode switch to Passenger, logout, or app kill (server marks offline via TTL).
- Passenger Mode never runs background location.

### 6.3 Matching engine — two-phase dispatch

```mermaid
sequenceDiagram
    participant P as Passenger app
    participant API as Matching module
    participant R as Redis (GEO + BullMQ)
    participant DB as PostgreSQL
    participant F as Favorite driver(s)
    participant D as Nearby drivers

    P->>API: POST /rides {quoteId, offer, applyCredits}
    API->>DB: validate quote, offer ≥ floor, reserve credits, create ride (SEARCHING, PRIORITY_FAVORITES)
    API->>DB: favorites of passenger (accepts_favorites=true, APPROVED)
    API->>R: filter favorites: driver:state AVAILABLE, same category, within favorite_max_pickup_km
    alt has eligible favorites
        API->>F: ride.request.priority (socket + push)
        API->>R: BullMQ delayed job "endPriority(rideId)" at now+25s
        F->>API: accept or counter
        alt favorite accepts (within window)
            API->>DB: atomic assign (see 6.4)
            API->>P: ride.driver_assigned (assignedVia=FAVORITE_PRIORITY)
            API->>R: remove delayed job
        else window expires / all favorites declined
            R->>API: endPriority(rideId)
        end
    else no eligible favorites
        API->>API: skip directly to public phase
    end
    API->>DB: phase = PUBLIC_DISPATCH (only if still SEARCHING & phase = PRIORITY — conditional update)
    API->>P: ride.phase_changed
    API->>R: GEOSEARCH ring 1 (e.g. 2 km), top N by score
    API->>D: ride.request.new
    Note over API,R: if no acceptance after ring_timeout, expand to next ring (4 km, 6 km)…<br/>after max search time → NO_DRIVERS_FOUND (passenger can raise offer & retry)
    D->>API: accept / counter
    API->>P: ride.offer.countered (passenger chooses) or ride.driver_assigned
```

**Favorite phase rules**
- Window duration: `city_pricing_rules.favorite_priority_window_sec` (default 25, allowed 10–60).
- Eligible favorite: active `favorite_drivers` row (own or accepted share), driver APPROVED, `accepts_favorites`, online & AVAILABLE, matching vehicle category, ETA/distance within `favorite_max_pickup_km`, driver ledger above debt limit.
- **Early exit:** if every notified favorite declines, the phase ends immediately (no pointless waiting).
- During the window the request is invisible to non-favorite drivers.
- Favorites may also counter-offer; the passenger sees it tagged "⭐ Your trusted driver".
- Passenger can tap "Skip — search everyone now" to end the window early.

**Public dispatch scoring (configurable weights per city):**
`score = w1·ETA + w2·(1 − acceptance_rate) + w3·idle_time_bonus + w4·rating` — starts simple (ETA only from Google Routes Matrix for the top ~10 straight-line candidates), with weights stored in `cities.config`.

### 6.4 Negotiation & atomic acceptance

**Passenger offer rules (enforced in `pricing` + `matching` service, Zod, and DB CHECKs):**
- `minimum_floor_fare ≤ offer ≤ maximum_offer_fare` (all from the quote snapshot).
- While searching, passenger may only **raise** (`PASSENGER_RAISE`); each raise is broadcast as `ride.request.updated`.

**Driver counter-offer rules:**
- `floor ≤ counter ≤ max`, and counter > current passenger offer (otherwise they would simply accept).
- At most `max_counter_offers_per_driver` per ride; valid `offer_ttl_sec` (e.g., 30 s).
- The passenger can accept one; all others become `SUPERSEDED` and drivers get `ride.request.withdrawn`.

**Fare formula (all values from the versioned city rule; integers; rounded to `rounding_increment_minor`):**
```
raw            = base_fare + per_km × km + per_minute × min + booking_fee + zone_fees
time_factor    = time_of_day_multiplier (default 1.00, capped by rule)
suggested_fare = round( max(minimum_fare, raw × time_factor) )
floor_fare     = round_up( max(minimum_fare, regulatory_floor, raw × floor_ratio) )
max_offer      = round( suggested_fare × max_offer_ratio )
invariant: floor_fare ≤ suggested_fare ≤ max_offer   (validated when a rule is activated, via simulation)
```

**Race-free acceptance (two drivers tap "accept" at the same moment):**
```sql
UPDATE rides
   SET status = 'DRIVER_ASSIGNED', driver_profile_id = $driver, agreed_fare_minor = $amount,
       assigned_at = now(), assigned_via = $via, version = version + 1
 WHERE id = $ride AND status = 'SEARCHING'
   AND ($phase_required IS NULL OR dispatch_phase = $phase_required)
RETURNING id;
-- 1 row  → this driver won; 0 rows → respond 409 RIDE_ALREADY_TAKEN
```
Wrapped in a transaction that also: marks the winning `ride_offers` ACCEPTED and others SUPERSEDED, recalculates `credits_applied`/`cash_payable` (credits ≤ agreed fare), sets Redis driver state `ON_RIDE`, and writes the outbox event. The partial unique index on active rides per driver makes double assignment impossible even with bugs. For priority acceptances, `$phase_required = 'PRIORITY_FAVORITES'` plus `now() ≤ phase_deadline_at` (small grace for network latency, e.g., 2 s).

### 6.5 Ride lifecycle state machine

```
           ┌────────────── passenger cancels / NO_DRIVERS_FOUND ───────────────┐
           │                                                                    ▼
SEARCHING ──assign──▶ DRIVER_ASSIGNED ──▶ DRIVER_ARRIVING ──▶ DRIVER_ARRIVED ──▶ IN_PROGRESS ──▶ COMPLETED ──▶ SETTLED
 (phases:                │                      │                   │              │                │
  PRIORITY_FAVORITES     └──────── cancelled (by passenger/driver, with fee rules) ┘               └─ change_transfer
  → PUBLIC_DISPATCH)                                                                                  PROPOSED → CONFIRMED
```
Transitions are implemented as an explicit state machine (table-driven, unit-tested): every transition checks the actor, the allowed previous status, and writes `ride_status_history`. Illegal transitions throw `INVALID_RIDE_TRANSITION`.

**Completion & settlement:** `complete` → compute final fare (agreed fare; optional adjustment rules for big route changes, configurable and passenger-visible) → capture reserved credits → `cash_payable = agreed − credits_applied` → ledger journal (§3.5) → `COMPLETED`. If the passenger's credits were reserved but the ride is cancelled, the reservation is released.

### 6.6 WebSocket scaling & reliability

- Multiple NestJS pods share socket rooms via the Redis adapter; load balancer uses sticky sessions for the WS upgrade.
- Socket events are "best effort"; the app always resyncs via `GET /rides/active` on reconnect/foreground.
- Driver ride requests are sent via socket **and** high-priority push; whichever arrives first, deduplicated by event id.
- Separate deployment profile later (same code) for "realtime" pods vs "API" pods if needed — the modular monolith allows running the same image with different roles (`APP_ROLE=api|realtime|worker`).

---

## 7. Internationalization & Multi-City Configuration

### 7.1 In plain words

Nothing about a specific country is written into the code. The code asks the database: "In this city, what is the currency? the price per km? which documents does a driver need? which payment methods are allowed?" Launching a new country = adding rows in the admin dashboard + (if needed) one new adapter for a local payment or SMS provider.

### 7.2 Configuration hierarchy

```
Global defaults (code constants, safe values)
   └── Country (currency, locales, phone code, tax, commission, credits flag, docs, payment methods, OTP provider)
         └── City (timezone, service areas, dispatch settings, enabled vehicle categories)
               └── City × Vehicle category pricing rule (versioned, effective dates)
```
Resolution happens in a `ConfigService` with Redis caching (invalidated on admin publish). Each config document is validated by a Zod schema before saving — a typo can't break production.

### 7.3 Language & formatting

| Layer | Approach |
|---|---|
| Mobile | `i18next` + `react-i18next` + `expo-localization`; translation catalogs in `packages/i18n` (`pt-AO`, `pt-PT`, `pt-BR`, `en`, `fr` …) with fallback chain (`pt-AO → pt → en`); ICU message format for plurals |
| Admin | `next-intl` with the same catalogs |
| Backend | errors return stable `code` + `params`; push/SMS/email texts rendered server-side in the user's `preferred_locale` from the same catalogs |
| Money | `Intl.NumberFormat(locale, { style: 'currency', currency })` using `currencies.minor_unit`; arithmetic only in integer minor units (shared `money` package) |
| Dates/times | stored UTC; displayed in the city's IANA timezone with `Intl.DateTimeFormat` |
| Phone numbers | `libphonenumber-js`; country picker defaults from SIM/locale; stored E.164 |
| Addresses | Google Places autocomplete biased to city bounds & language; addresses stored as returned (no country-specific parsing) |
| RTL | layouts use logical properties (`start/end`) so RTL languages can be added later |
| Units | km vs miles from country config (display only; storage always meters/seconds) |

### 7.4 Country-specific behaviour through adapters (Strategy pattern)

```ts
// Illustrative interfaces only — not implementation
interface PaymentProvider {
  key: string;                         // 'cash', 'card_stripe', 'mobile_money_x'
  supports(method: PaymentMethod): boolean;
  authorize(input: AuthorizeInput): Promise<PaymentResult>;
  capture(input: CaptureInput): Promise<PaymentResult>;
  refund(input: RefundInput): Promise<PaymentResult>;
  handleWebhook(req: RawWebhook): Promise<WebhookOutcome>; // signature-verified
}
interface OtpProvider { key: string; send(phoneE164: string, code: string, locale: string): Promise<void>; }
interface TaxCalculator { calculate(ctx: TaxContext): TaxBreakdown; } // driven by countries.tax_rules
```
A registry resolves the adapter by `provider_key` from country config. `CashPaymentProvider` ships first (works everywhere); electronic providers are added per country without touching ride/matching code.

### 7.5 Adding a new country — checklist (no code changes unless a new adapter is needed)
1. Add currency (if new) and country (locales, calling code, commission, tax rules, credits flag after legal review).
2. Add document types & payment methods; configure OTP provider.
3. Add city, draw operating area polygon in admin map, enable vehicle categories.
4. Create pricing rules as DRAFT → run simulation → activate.
5. Add/verify translations for the locale.
6. Toggle country/city to ACTIVE.

---

## 8. Monorepo Structure

**Decision:** single GitHub repository using **pnpm workspaces + Turborepo** (fast cached builds, simple for a small team). Shared types prevent the app and backend from disagreeing about data shapes.

```
vrumbora/
├── apps/
│   ├── mobile/                      # Expo (React Native + TS), EAS builds
│   │   ├── app.config.ts            # env-driven config (no secrets)
│   │   └── src/
│   │       ├── app/                 # root: auth gate → ModeRouter
│   │       ├── navigation/
│   │       │   ├── PassengerNavigator.tsx
│   │       │   └── DriverNavigator.tsx
│   │       ├── features/
│   │       │   ├── auth/  passenger/  driver/  ride/  negotiation/
│   │       │   ├── favorites/  wallet/  safety/  support/  driver-onboarding/
│   │       ├── services/            # api client, socket client, location task, push
│   │       ├── state/               # Zustand stores + TanStack Query (server state)
│   │       └── ui/                  # design system components
│   ├── admin/                       # Next.js (App Router, TS)
│   │   └── src/app/(auth)/ (dashboard)/{drivers,kyc,rides,pricing,cities,finance,safety,support,promotions,reports,audit}
│   └── api/                         # NestJS modular monolith
│       ├── src/
│       │   ├── main.ts              # APP_ROLE = api | realtime | worker
│       │   ├── common/              # guards, interceptors, filters, idempotency, outbox, money
│       │   ├── infrastructure/      # db (drizzle), redis, queues, storage, google-maps, push
│       │   └── modules/
│       │       ├── auth/            ├── users/            ├── config/        # countries, cities, i18n
│       │       ├── drivers/         # profiles, kyc, vehicles
│       │       ├── passengers/      ├── trusted-circle/   ├── favorites/
│       │       ├── location/        ├── pricing/          ├── matching/
│       │       ├── rides/           ├── wallet/           ├── ledger/
│       │       ├── payments/        # adapters
│       │       ├── ratings/         ├── notifications/    ├── safety/
│       │       ├── support/         ├── promotions/       ├── reporting/
│       │       └── admin/           # admin users, audit
│       │       (each: *.module.ts, controllers/, application/ (use cases), domain/, infra/, *.facade.ts)
│       ├── db/migrations/           # drizzle-kit SQL migrations (incl. PostGIS, triggers, grants)
│       └── test/                    # e2e (Testcontainers: real Postgres+PostGIS & Redis)
├── packages/
│   ├── contracts/                   # Zod schemas, DTO types, WS event types, error codes
│   ├── api-client/                  # typed REST + socket client (generated from OpenAPI + contracts)
│   ├── money/                       # integer money math, rounding, formatting helpers
│   ├── i18n/                        # translation catalogs + helpers
│   ├── domain-rules/                # pure functions: fare formula, offer validation, state machine tables
│   ├── ui-tokens/                   # colors, spacing, typography shared by mobile & admin
│   └── config/                      # eslint (incl. module boundaries), tsconfig, prettier
├── infra/
│   ├── docker/                      # Dockerfiles (api multi-stage, admin)
│   ├── compose/docker-compose.yml   # postgis, redis, mailpit, minio, api, admin
│   └── terraform/                   # (Phase 9) cloud resources
├── .github/workflows/               # ci.yml, deploy-api.yml, deploy-admin.yml, mobile-eas.yml
├── docs/                            # ADRs (architecture decision records), runbooks, this blueprint
├── turbo.json  pnpm-workspace.yaml  package.json  .env.example
```

`packages/domain-rules` is important: the fare formula and offer validation are **pure functions** shared by backend and apps. The app uses them to show instant feedback ("minimum is 1,450 AOA"); the backend uses the *same code* to enforce it.

---

## 9. Development, Deployment & Phased Roadmap

### 9.1 Environments

| Env | Purpose | Data | Deploy trigger |
|---|---|---|---|
| `local` | developer laptop | seed data (fake city "Testópolis" + one real-city config from fixtures) | `docker compose up` + `pnpm dev` |
| `dev` | integration, shared | synthetic | merge to `main` |
| `staging` | production-like, QA, pilot drivers testing | anonymized/synthetic | release tag `vX.Y.Z-rc` |
| `production` | live | real | approved release tag `vX.Y.Z` (manual approval gate) |

Secrets per environment in the cloud secret manager; GitHub Environments with required reviewers for production.

### 9.2 Local Docker setup
`docker-compose.yml` services: `postgres` (`postgis/postgis:16-3.4`), `redis:7`, `minio` (S3-compatible storage), `mailpit` (email), optional `api` and `admin` containers. Mobile runs via Expo Dev Client on a device/emulator pointing at the local API. A stub OTP provider prints codes to the console **only** when `NODE_ENV=development` (guarded so it can never activate in production).

### 9.3 CI/CD (GitHub Actions)

```
Pull request:
  install (pnpm, cached) → lint (incl. module boundaries) → typecheck → unit tests
  → API e2e tests with Testcontainers (Postgres+PostGIS, Redis) → build (turbo, affected only)
  → security: gitleaks, CodeQL, dependency audit, Trivy image scan
  → migration check (apply on empty DB + diff)
main:
  build & push Docker images (tagged by commit SHA) → deploy to dev → run migrations → smoke tests
release tag:
  staging deploy → e2e regression → manual approval → production (rolling deploy, health checks,
  automatic rollback on failed health) → migrations are backward-compatible (expand/contract pattern)
Mobile:
  EAS Build (dev / preview / production profiles) → internal testing tracks (TestFlight, Play Internal)
  → staged rollout; EAS Update for JS-only fixes, with runtime version pinning
```

### 9.4 Hosting (proposal, cloud-agnostic containers)
- Containers on a managed platform (e.g., AWS ECS Fargate or GCP Cloud Run/GKE) — **open decision #3**.
- Managed PostgreSQL with PostGIS (RDS / Cloud SQL), daily backups + point-in-time recovery, read replica later for reporting.
- Managed Redis (ElastiCache / Memorystore) with persistence for BullMQ.
- Region close to the launch city for latency (for Luanda, e.g., AWS `af-south-1` Cape Town or a European region — to evaluate latency & data-residency law).
- CDN + WAF in front of API and admin.

### 9.5 Observability & operations
- Structured logs (pino, JSON) with request/ride correlation IDs; no PII in logs.
- OpenTelemetry traces → (Grafana Tempo / Datadog / etc.); metrics via Prometheus: dispatch time, favorite-phase acceptance rate, offers below suggested, socket connections, location update lag, ledger reconciliation status.
- Sentry for API, admin and mobile crash reporting.
- Alerts: SOS not acknowledged within 60 s, reconciliation mismatch, dispatch success rate drop, Google Maps quota.
- Runbooks in `docs/runbooks/`.

### 9.6 Testing strategy
| Level | What | Tools |
|---|---|---|
| Unit | fare formula, floor/offer validation, state machine, ledger balancing | Vitest/Jest |
| Property-based | money math never loses a unit; journals always sum to zero | fast-check |
| Integration/e2e API | full ride flow incl. race on accept, favorite window expiry, change credits | Testcontainers + Supertest + Socket.IO client |
| Load | dispatch & location ingestion (e.g., 5k online drivers, 1 update/4 s) | k6 |
| Mobile | component tests + E2E happy paths | Jest + React Native Testing Library, Maestro |

### 9.7 Phased implementation roadmap

| Phase | Scope | Exit criteria |
|---|---|---|
| **1 — Architecture** (this doc) | blueprint, decisions | your approval |
| **2 — Foundation** | monorepo, Docker, CI, NestJS skeleton with module boundaries, DB migrations for config & identity, config/i18n module, phone OTP auth, JWT + refresh rotation, RBAC guards, mode switching, Expo app shell with two navigators, Next.js admin shell with 2FA login | user can sign up, see Passenger mode; admin can log in; CI green |
| **3 — Driver onboarding & KYC** | driver application, document upload (pre-signed), vehicles, admin KYC review, approval gating, Driver mode unlock | approved user can switch to Driver mode; unapproved cannot (tested at API level) |
| **4 — Location, pricing & core rides** | driver online/offline, background location, Redis GEO, Google Routes integration, pricing rules + admin simulator, fare quote, public dispatch, accept, ride lifecycle, live tracking | end-to-end cash ride in staging |
| **5 — Negotiation** | passenger offers with floor/max, raises, driver counter-offers, passenger selection | no offer below floor accepted (API + DB tests); races handled |
| **6 — Trusted Driver Network** | favorites, trusted circle, favorite sharing, PRIORITY_FAVORITES phase with BullMQ timer, early exit, skip | favorite gets exclusive window; fallback always happens within window + 2 s |
| **7 — Wallet, credits & ledger** | credit wallets, double-entry journals, credits at checkout, Send Change as Credits with confirmation, driver ledger, debt limit, reconciliation, finance admin | reconciliation passes on simulated 10k rides; legal sign-off for launch country |
| **8 — Safety, ratings, notifications** | ratings + favorite tagging, push (FCM/APNs), in-app inbox, SOS, trip sharing links, safety PIN, incident dashboard | SOS reaches ops & contacts in < 10 s |
| **9 — Support, promotions, reporting & hardening** | support tickets, promo codes (platform-funded), reports, load testing, security review/pentest, infra as code, app store submission | pilot readiness review |
| **10 — Pilot launch** | one city, limited driver cohort, monitoring, iteration | KPIs: dispatch success, avg pickup time, favorite-phase usage, ledger accuracy |

---

## 10. Open Decisions Requiring Your Approval

| # | Decision | My recommendation |
|---|---|---|
| 1 | ORM | **Drizzle** (better PostGIS & transaction control). Prisma is acceptable if your team already knows it, at the cost of raw SQL for geo |
| 2 | Launch city & country | Confirm (examples suggest **Luanda, Angola / AOA**). Needed to seed the first config, choose SMS provider and hosting region |
| 3 | Cloud provider & region | AWS (ECS Fargate + RDS + ElastiCache) in the region with the best measured latency to the launch city |
| 4 | Payment methods at launch | **Cash only** + closed-loop credits; electronic providers added via adapters in a later phase |
| 5 | Vehicle categories at launch | e.g., `ECONOMY` and `MOTO` (if moto-taxis are legal and desired) — please confirm |
| 6 | Commission model | Percentage of agreed fare (e.g., 10–20%, configurable); confirm whether a fixed per-ride fee is also needed |
| 7 | Credits legal review | Confirm you'll obtain local legal opinion that closed-loop, non-withdrawable credits don't require an e-money license; credits ship behind `credits_enabled` flag until then |
| 8 | Credit expiry | Default: no expiry at launch (simpler, customer-friendly); configurable per country |
| 9 | SMS/OTP provider | International provider (e.g., Twilio/Vonage) initially + local aggregator later for cost; or WhatsApp OTP where allowed |
| 10 | Audio recording in safety | Off by default; enabled per country only after legal confirmation |

---

**Next step:** please review and reply with **"Approved"** (optionally with answers/changes to the decisions in §10). On approval, Phase 2 starts with the monorepo, Docker setup, CI, and the authentication + mode-switching foundation.
