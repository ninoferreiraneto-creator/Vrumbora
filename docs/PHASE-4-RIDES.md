# Phase 4 — Pricing, live locations, dispatch and the ride lifecycle

This phase delivers VRUMBORA's core loop: a passenger asks for a price, offers a fare, a nearby driver accepts, and
the trip runs from pickup to drop-off with **cash** payment. Everything below is driven by data (cities, categories,
pricing rules), never by country-specific code.

Out of scope here (later phases): fare negotiation and counter-offers (Phase 5), favourite places and drivers
(Phase 6), wallet and credits (Phase 7), ratings, push notifications, SOS and the ride PIN (Phase 8).

## 1. The journey in plain words

1. **Driver goes online.** In Driver Mode the driver taps *Go online*. The phone sends its location, and the
   server checks that the driver is APPROVED, has an approved active vehicle, and is inside a city VRUMBORA serves.
   The phone keeps sending its position, in the background as well (an Android foreground service shows a
   notification while this happens).
2. **Passenger asks for a price.** The passenger picks a pickup point (current GPS) and a destination (searched with
   the phone's own geocoder). The server computes the route and returns a **quote** for each category the city
   offers: a *suggested* fare, plus the lowest and highest offer allowed. A quote is valid for **5 minutes** and can
   be used once.
3. **Passenger requests.** They pick a category, adjust the offer within the allowed range, and request. Payment is
   cash.
4. **Public dispatch.** The server offers the ride to the nearest available drivers in **rings** that get wider
   (for example 2 km, then 4 km, then 7 km). Each ring waits a set time (25 s in the dev data). If every notified
   driver declines, the next ring starts at once. If nobody accepts in time, the ride ends as *No drivers found*.
5. **Accept.** The first driver to accept gets the ride. The server guarantees that only one can win (section 6).
   Phone numbers become visible to both sides, and only while the trip is active.
6. **The trip.** The driver marks *Arrived*, then *Start trip*, then *Complete*. The passenger sees the driver's
   position live. Navigation opens Google Maps on the phone.
7. **Finish.** The passenger sees the amount to pay in cash. The server stores the simplified trip trace and the
   distance actually driven.

```
            accept               arrived             start              complete
SEARCHING ─────────▶ DRIVER_ASSIGNED ──────▶ DRIVER_ARRIVED ─────▶ IN_PROGRESS ─────▶ COMPLETED
    │  ▲                │       │                 │
    │  └─driver cancel──┘       │                 │
    │    (back to searching,    └──passenger cancel / admin cancel──▶ CANCELLED
    │     driver excluded)          (admin can cancel any active ride)
    └──search window ends──▶ NO_DRIVERS_FOUND
```

## 2. Pricing

### 2.1 Versioned rules

Each **city + vehicle category** has its own pricing rule. Rules are versioned:

- **DRAFT**: editable and deletable.
- **ACTIVE**: the one used for quotes. Only one can be active per city and category.
- **RETIRED**: kept for history. Old rides still point at the version that priced them.

Activating a draft retires the previous active version in the same transaction, and the change is written to the
audit log. A **database trigger** refuses any edit or delete of a non-draft rule (the only change allowed is
ACTIVE → RETIRED), so history cannot be rewritten, even by mistake in SQL.

### 2.2 The formula

All amounts are integers in the currency's minor units (`@vrumbora/money`); no floating point touches money.

```
raw       = base + per_km × km + per_min × min + booking_fee
suggested = round_half_up( max(minimum, raw × time_multiplier) )
floor     = round_up(    max(minimum, regulatory_floor, raw × floor_ratio) )
max       = round_down(  suggested × max_offer_ratio )
then:  floor ≤ suggested ≤ max   (a legal floor always wins)
```

Rounding goes to the rule's increment (50 AOA in the dev data). Time-of-day multipliers use the **city's own time
zone**, and a window such as `22:00-05:00` wraps past midnight.

Example with the dev Economy rule (base 500, 250/km, 30/min, booking 100, minimum 1000, floor 85 %, max 250 %),
10 km and 20 min at noon:

| | AOA |
|---|---|
| raw = 500 + 2500 + 600 + 100 | 3700 |
| suggested | 3700 |
| floor = 85 % of 3700 = 3145, rounded up | 3150 |
| max = 250 % of 3700 | 9250 |

At 23:00 the night multiplier (×1.10) applies: 4070, rounded to 4050.

### 2.3 Admin console

*Regras de preço* (`/dashboard/pricing`) shows each city and category: the active rule (read-only), drafts (save,
activate, delete), *Nova versão* to start a draft from the current values, and earlier versions. Each rule has a
**simulator**: enter distance, duration and local time, and see the suggested fare, floor and maximum before
activating anything. The admin form uses major units, percentages and kilometres; the server stores minor units,
basis points and metres.

Roles: OPS_MANAGER can create, edit and activate rules. FINANCE and ANALYST can read and simulate. Everyone is limited
to their country or city scope.

### 2.4 The dev prices are placeholders

`pnpm db:seed` (outside production) adds **placeholder** Luanda prices for every category, with the note "Development
placeholder: replace with the approved price list before launch". They are not a business decision. Put real prices
in through the admin console (new version → simulate → activate).

## 3. Routing (distance and duration)

`RoutingService` (`apps/api/src/infrastructure/routing/routing.ts`) has two providers:

| `ROUTING_PROVIDER` | What it does | Where |
|---|---|---|
| `google` | Google **Routes API** `computeRoutes` (driving, traffic-aware). Results cached in Redis for 10 minutes; 5 s timeout. | Required in production |
| `estimate` | Straight-line distance × 1.3 at 25 km/h. No network. | Development and tests only; refused when `NODE_ENV=production` |

The key (`GOOGLE_MAPS_API_KEY`) is used **by the server only**, never shipped to the app. Keep it in the secret
manager or your gitignored `apps/api/.env`. In Google Cloud, enable only the Routes API for it, and restrict it by
API (and by IP once the server has a fixed address).

## 4. Live driver locations

Locations live in Redis, not in Postgres, because they change every few seconds:

- `driver:state:{driverProfileId}` is a hash (status AVAILABLE or ON_RIDE, city, vehicle, categories, position) that
  expires after **90 s** without updates. A driver whose phone goes silent drops out of dispatch by itself.
- `geo:drivers:{cityId}:{categoryId}` are Redis GEO sets with only the **available** drivers. A driver is listed in
  their vehicle's category and in the cheaper categories that vehicle also qualifies for (a Comfort car can take an
  Economy ride). Stale entries are cleaned up during searches.

`POST /v1/driver/location` takes a batch of fixes. Fixes are ignored when accuracy is worse than 100 m, when they are
older than 10 minutes, or when they are more than 30 s in the future. During a trip, each fix is also added to the
trip trace and sent live to the passenger.

Going offline is blocked during a trip. Switching to Passenger Mode, or losing APPROVED status, takes the driver off
the map at once.

## 5. Dispatch

- The rings come from the pricing rule: `dispatchRadiiM`, `ringTimeoutSec` and `maxCandidatesPerRing`.
- Total search time = number of rings × ring timeout. The last ring may repeat to fill it.
- Drivers are skipped when they already declined, cancelled, accepted, or still have this request pending. The
  passenger's own driver profile is skipped too. Drivers who ignored an earlier ring can be offered it again.
- Timers are kept in the Redis sorted set `dispatch:timers`, so they survive an API restart. A poller checks it every
  `DISPATCH_POLL_MS` (1 s by default). It is off in tests, which drive time with `processDue(now)`.
- When a ring ends or the ride is taken, pending offers are withdrawn (`ride.request.withdrawn`), so other drivers'
  screens clear at once.

## 6. Accepting safely

Two drivers can tap *Accept* in the same millisecond. Only one wins because:

1. The accept is a conditional `UPDATE rides SET … WHERE id = ? AND status = 'SEARCHING'`. The loser updates 0 rows
   and gets `RIDE_ALREADY_TAKEN`.
2. Partial unique indexes allow **one active ride per passenger** and **one active ride per driver**, enforced by
   the database itself.

Every status change is written to `ride_status_history`, which is append-only: a trigger refuses updates and
deletes.

## 7. API and realtime events

Passenger (Passenger Mode):

| Method | Path | Purpose |
|---|---|---|
| POST | `/v1/fares/quote` | Prices for every category (30/min) |
| POST | `/v1/rides` | Request a ride from a quote and an offer |
| GET | `/v1/rides/active` | The current ride, if any |
| GET | `/v1/rides/:id` | One ride |
| POST | `/v1/rides/:id/cancel` | Cancel (searching, assigned or arrived) |

Driver (Driver Mode):

| Method | Path | Purpose |
|---|---|---|
| GET/POST | `/v1/driver/availability` | Online / offline |
| POST | `/v1/driver/location` | Location batch (120/min) |
| GET | `/v1/driver/ride-requests` | Offers waiting for a reply |
| POST | `/v1/driver/ride-requests/:id/accept` and `/decline` | Reply to an offer |
| POST | `/v1/driver/rides/:id/arrived`, `/start`, `/complete`, `/cancel` | Trip steps |

Admin:

| Method | Path | Roles |
|---|---|---|
| GET | `/v1/admin/pricing-rules?cityId=`, `/categories?cityId=` | OPS_MANAGER, FINANCE, ANALYST |
| POST | `/v1/admin/pricing-rules/simulate` | same |
| POST, PATCH, DELETE | `/v1/admin/pricing-rules[/:id]` | OPS_MANAGER (drafts only) |
| POST | `/v1/admin/pricing-rules/:id/activate` | OPS_MANAGER |
| GET | `/v1/admin/rides`, `/v1/admin/rides/:id` | scoped staff |
| POST | `/v1/admin/rides/:id/cancel` | OPS_MANAGER, SUPPORT_AGENT (audited) |

Socket.IO events:

- `ride.request.new` and `ride.request.withdrawn` go to the driver.
- `ride.status_changed` goes to both sides.
- `ride.driver_location` goes to the passenger during the trip.

## 8. Mobile

- **Passenger:** destination search with the device geocoder, a quote per category, an offer stepper inside the
  allowed range, a search screen with cancel, then driver details, live distance, call button and the cash total.
- **Driver:** an online/offline switch, incoming offers with accept and decline, then trip steps with a button that
  opens Google Maps navigation.
- Location permissions: foreground first, then background. Background tracking uses `expo-location` with
  `expo-task-manager`. If background permission is refused, it falls back to tracking while the app is open.

There is **no in-app map yet**. Android map rendering needs a Google Maps SDK key, which is planned together with
the production key.

## 9. Verification

- Unit tests: the fare formula (14) and the state machine (5).
- e2e (`apps/api/test/rides.e2e-spec.ts`, 16 tests): quotes and offer limits, a full cash ride, the accept race,
  one-active-ride rules, realtime delivery, ring expansion and expiry, decline → next ring, driver cancel, passenger
  cancel, own-profile exclusion, availability rules, mode switch, pricing versioning (including the DB trigger and
  roles), admin rides.
- A real-server smoke run with two socket clients: a driver online in Luanda received the request, accepted, and
  completed a 5000 AOA cash ride. The live poller opened ring 2 after 25 s.
- The admin pricing (simulate → draft → activate) and rides pages were checked in a real browser.

## 10. Before launch

- **Real prices** per city and category, replacing the placeholders.
- A **Google Maps Platform key** with the Routes API (server) and, later, Maps SDK for Android and iOS (in-app map).
- Testing on real Android and iOS phones (background location behaves differently on each maker's Android).
- Still open from earlier phases: SMS provider, cloud region, commission and payment providers, background-check
  provider, KYC retention period.
