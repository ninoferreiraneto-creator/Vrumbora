# Phase 5 — Fair negotiation

Passengers and drivers can agree on a price, always inside limits that protect both sides. The limits come from the
city's pricing rule (Phase 4): nobody can go below the **floor** or above the **maximum**.

## 1. In plain words

1. **The passenger offers a price** when requesting (Phase 4), anywhere between the floor and the maximum.
2. **While searching, the passenger may raise it**, never lower it. Drivers with the request on screen see the new
   price at once. The app hints that offers near the suggested fare are accepted faster.
3. **A driver may accept, decline, or propose a higher price** (a *counter-offer*). It must be above the
   passenger's current offer, at most the maximum, and in the city's rounding step.
4. **The passenger sees the counter-offers**, cheapest first, each with the driver's first name, car and distance.
   Each one counts down (30 s by default) and disappears when it expires.
5. **The passenger accepts one, or none.** Accepting gives the ride to that driver at that price. All other drivers
   are told the ride is gone.

A driver who countered can still accept the passenger's own price. Declining after countering withdraws the counter.

## 2. Rules (per city and category, in the pricing rule)

| Setting | Default | Meaning |
|---|---|---|
| `maxCounterOffersPerDriver` | 1 | Counter-offers one driver may make on one ride. **0 turns negotiation off**: drivers can only accept or decline. |
| `counterOfferTtlSec` | 30 | How long a counter-offer stays open (10–120 s). |

Ops change them in *Regras de preço* like any other price setting (new version → simulate → activate).

## 3. What stops abuse and races

- **Bounds, three times:** the API checks every amount, the ride row has `CHECK` constraints, and a trigger on
  `ride_offers` refuses any amount outside the ride's floor and maximum. Offers cannot be edited or deleted: only
  their status moves on.
- **Raise vs counter at the same moment:** both lock the ride row first, so a counter can never end at or below a
  raise. A raise that reaches an open counter closes it (`SUPERSEDED`), since the driver can now simply accept.
- **Passenger accepts a counter while another driver accepts the passenger's price:** both go through the same
  conditional `UPDATE … WHERE status = 'SEARCHING'`, so exactly one wins (tested in a loop).
- **The countering driver went offline or took another ride:** the counter is withdrawn and the passenger gets
  `OFFER_NOT_FOUND`. The database's one-active-ride-per-driver index backs this up.
- **An expired counter** cannot be accepted (`OFFER_EXPIRED`), even if a screen still shows it.

## 4. Data

`ride_offers` is the negotiation log: the passenger's opening offer and raises, and drivers' counter-offers.

| Field | Values |
|---|---|
| `kind` | `PASSENGER_OFFER`, `PASSENGER_RAISE`, `DRIVER_COUNTER` |
| `status` | `ACTIVE`, `ACCEPTED`, `DECLINED`, `EXPIRED`, `WITHDRAWN`, `SUPERSEDED` |

`ride_dispatch_attempts.response` gains `COUNTERED`. `rides.assigned_via` is `PUBLIC_ACCEPT` or `COUNTER_OFFER`.
The admin ride page shows the whole negotiation next to the dispatch log.

## 5. API and events

| Method | Path | Who |
|---|---|---|
| POST | `/v1/rides/:id/offer` `{amountMinor}` | Passenger: raise |
| GET | `/v1/rides/:id/offers` | Passenger: open counter-offers |
| POST | `/v1/rides/:id/offers/:offerId/accept` | Passenger |
| POST | `/v1/rides/:id/offers/:offerId/decline` | Passenger |
| POST | `/v1/driver/ride-requests/:id/counter` `{amountMinor}` | Driver |

`GET /v1/driver/ride-requests` now also returns `maximumOfferMinor`, `roundingIncrementMinor`, `countersLeft` and
`myCounter`.

Socket events:

- `ride.request.updated` (driver): the passenger raised their offer.
- `ride.offer.countered` (passenger): a new counter-offer.
- `ride.offer.closed` (both): a counter-offer was declined, withdrawn, expired or superseded.

New errors: `OFFER_NOT_FOUND` (404), `OFFER_EXPIRED` (410), `COUNTER_LIMIT_REACHED` (409).

## 6. Verification

- e2e (`apps/api/test/negotiation.e2e-spec.ts`, 8 tests): raise rules, a full negotiated ride, raise vs counter,
  expired/declined/withdrawn counters, a driver going offline, the accept race, the database trigger, and socket
  delivery. The whole API suite passes (65 tests).
- A real-server run with three socket clients: the passenger raised from 3850 to 3950 AOA. Ana countered 4250 and
  Bruno 4100. The passenger chose Ana, Bruno's screen cleared, and the trip completed at 4250 AOA cash.

## 7. Not in this phase

Favourite drivers' priority window (Phase 6), the driver's rating on counter-offers (Phase 8), and push
notifications for counter-offers when the app is in the background (Phase 8).
