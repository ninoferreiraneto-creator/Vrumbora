# Phase 6 — Trusted drivers and trusted circle

Passengers can keep a short list of drivers they trust. Those drivers get the passenger's next requests a few
seconds before everyone else. Passengers can also build a **trusted circle** (family, friends) and recommend
drivers to each other. Drivers decide whether they take part.

## 1. In plain words

1. **After a completed ride**, the passenger can tap *Guardar motorista*. Only drivers the passenger actually rode
   with can be saved, and only if the driver accepts favourites.
2. **On the next request**, trusted drivers who are online, free, in the same city, with a matching car category
   and close enough get the request first (25 s by default). The passenger sees a banner with a countdown.
3. **When the window ends, or every trusted driver declined**, the request goes to the public dispatch as usual.
   The passenger can also tap *Procurar todos os motoristas já* to skip the window.
4. **A trusted driver who accepts** gets the ride (`assignedVia = FAVORITE_PRIORITY`). Drivers see a ★ on requests
   from passengers who trust them; passengers see a ★ on counter-offers from their trusted drivers.
5. **Trusted circle:** the passenger adds up to 10 contacts by mobile number (any country). The contact accepts the
   invitation in their own app, even if they join VRUMBORA later.
6. **Recommending a driver:** a passenger can share a trusted driver with an accepted contact. The contact accepts
   or declines the recommendation. Shared drivers only receive priority if the driver turned on *Podem recomendar-me
   recomendações*.

## 2. Settings

Per city and category, in the pricing rule (new version → simulate → activate):

| Setting | Default | Range | Meaning |
|---|---|---|---|
| `favoritePriorityWindowSec` | 25 | 10–60 s | How long trusted drivers have the request to themselves. |
| `favoriteMaxPickupM` | 5000 | 500–20000 m | A trusted driver farther than this does not get priority. |

Driver, in *Conta*: `acceptsFavorites` (default on) and `acceptsSharedFavorites` (default off).

## 3. Privacy and safety

- Nobody sees anybody's phone number or exact location through this feature. The favourites list shows first
  name, car and a coarse *online/indisponível* state only.
- A driver sees how many passengers trust them, never who.
- Removing a favourite also cancels pending recommendations of that driver.
- Contacts are matched by phone only after they accept; a declined invitation reveals nothing.
- The priority window never delays a ride: it ends as soon as no trusted driver is deciding.

## 4. Data

| Table | Purpose |
|---|---|
| `favorite_drivers` | Passenger → driver, `source` `OWN_RIDE` or `SHARED_BY_CONTACT`, nickname, `is_active`. |
| `trusted_contacts` | Passenger → phone (and user once matched), relationship, status `PENDING/ACCEPTED/DECLINED`. |
| `favorite_shares` | Recommendation of a favourite to a trusted contact, status `PENDING/ACCEPTED/DECLINED/REVOKED`. |

`rides.dispatch_phase` is `PRIORITY_FAVORITES` or `PUBLIC_DISPATCH`; dispatch attempts record the phase. The admin
ride page marks priority attempts with ★.

## 5. API and events

| Method | Path | Who |
|---|---|---|
| POST | `/v1/rides/:id/favorite` | Passenger: save driver after a completed ride |
| POST | `/v1/rides/:id/skip-priority` | Passenger: open to everyone now |
| GET / PATCH / DELETE | `/v1/favorites`, `/v1/favorites/:id` | Passenger |
| POST | `/v1/favorites/:id/shares` `{trustedContactId}` | Passenger: recommend |
| GET / POST | `/v1/favorite-shares`, `/v1/favorite-shares/:id/respond` | Contact |
| GET / POST / PATCH / DELETE | `/v1/trusted-contacts`, `/v1/trusted-contacts/:id` | Passenger |
| POST | `/v1/trusted-contacts/:id/respond` | Invited contact |
| GET / PATCH | `/v1/driver/preferences` | Driver |

Realtime: `ride.phase_changed`, `favorite.share_received`, `trusted_contact.invited`.
Errors: `FAVORITE_NOT_ALLOWED` (422), `TRUSTED_CONTACT_LIMIT` (409), `TRUSTED_CONTACT_EXISTS` (409),
`SHARE_NOT_ALLOWED` (422).

## 6. Verification

- 8 new end-to-end tests (`test/favorites.e2e-spec.ts`): save rules, head start then public, priority accept, early
  exit and skip, ineligible favourites (far / offline / paused), counter-offer badge, circle with late joiners,
  sharing with driver consent. Whole API suite: 73 tests.
- Real-server check with the real timer: the trusted driver got the request at once; the passenger was told the
  phase changed and the nearer, non-trusted driver got it after 25 s.
