# Phase 9 — Operations: promotions, support, reports, privacy and audit

This phase adds the tools a team needs to run the service day to day, and the
reports institutions usually ask for.

## Promotions (`modules/promotions`)

- Promo codes are configured per **country** by `OPS_MANAGER` or `FINANCE`. Nothing
  about a market is hardcoded.
  - **Kinds:** `PERCENT` (basis points) or `FIXED` (minor units).
  - **Limits:** optional maximum discount, minimum fare, validity window, total
    uses, uses per person, and first ride only.
- **Lifecycle:**
  - **Validate:** `POST /v1/promos/validate` gives the passenger feedback and an
    estimated discount. It is rate-limited.
  - **Reserve:** `POST /v1/rides` with `promoCode`. The promo row is locked
    (`FOR UPDATE`), every rule is checked, a `RESERVED` redemption is inserted,
    and the use counter is incremented. All of this happens in the ride's own
    transaction. A DB CHECK keeps `redemption_count ≤ max_redemptions`.
  - **Apply:** at completion the discount is computed on the agreed fare (half-up,
    capped, never more than the fare). The redemption becomes `APPLIED`.
  - **Release:** cancelled or no-driver rides release the reservation, which gives
    the use back.
- **Who pays:** the platform pays for the promotion, never the driver.
  - The passenger pays `fare − promo − credits` in cash.
  - The settlement journal adds `driver +D (PROMO_DISCOUNT)` and `PROMOTIONS −D`.
    The driver therefore ends up exactly as if the full fare had been paid.
  - `rides_settlement_chk` now requires `credits + cash + promo = agreed fare`.
  - Reconciliation reports `promotionsCostMinor`.

## Support (`modules/support`)

- Passengers and drivers open requests ("Ajuda" tab). A request can be linked to
  one of their rides. A person can have at most 5 open requests.
- `SUPPORT_AGENT` and `OPS_MANAGER` see a queue scoped to their countries or cities.
  The order is: waiting for us, then waiting for the customer, oldest first.
- **Status changes:**
  - A reply from the team sets the request to `ANSWERED` and assigns it to that
    team member.
  - A reply from the customer sets it back to `OPEN`.
  - A closed request (`RESOLVED`) accepts no more messages; the person opens a
    new one.
- Customers see "VRUMBORA support", never a staff name. A push and inbox
  notification announces each reply.
- Messages are append-only (DB trigger), and tickets cannot be deleted.

## Reports (`modules/reports`)

- `GET /v1/admin/reports/summary?from&to&cityId` is open to `ANALYST`,
  `OPS_MANAGER` and `FINANCE`, within their scope. It covers:
  - rides: requested, completed, cancellations by who, average distance and
    pickup wait, trusted-driver and negotiated rides
  - money per currency: gross, commission, promotions, credits
  - people: new accounts, approved drivers, active drivers and passengers
  - safety: SOS alerts, reports, PIN locks, average rating
  - support: requests opened and resolved
  - a daily series
- Days are **local calendar days** of the cities in the report: a trip at 00:30 in
  Luanda counts on that Luanda day. When the cities in scope use different time
  zones, the report falls back to UTC days. The zone used is returned as `timezone`
  and shown on the page. The maximum range is 366 days.
- `rides.csv` exports trips **without names or phone numbers**, up to 50 000 rows.
  CSV cells are quoted, and values starting with `= + - @` are neutralised so they
  cannot act as spreadsheet formulas. The admin console downloads it through a
  server route, so the admin token never reaches the browser.

## Privacy and audit (`modules/privacy`)

- `GET /v1/me/export` returns a JSON copy of everything held about the person. It
  is rate-limited and audited.
- `POST /v1/me/delete` with `confirm` = `DELETE`, `APAGAR` or `ELIMINAR`:
  - **Refused when:** a ride is active, or a driver account is not settled (a debt,
    or money the company still owes the driver).
  - **Unused passenger credits:** credits cannot be cashed out, so the person may
    give them up. Without `forfeitCredits: true` the API answers
    `CREDITS_FORFEIT_REQUIRED` with the amount. The app shows the amount and asks
    for an explicit tick. The credits move to the platform `ADJUSTMENTS` account
    in an audited journal, so the books stay balanced.
  - **Anonymisation:**
    - Name and email are erased.
    - The phone becomes `deleted:<id>`, so the number can register again as a new
      person.
    - All sessions are revoked, and the cached auth state is dropped so old
      tokens stop immediately.
    - Devices, contacts, favourites and notifications are removed.
    - A driver profile is suspended and removed from the live map.
  - **Kept:** trips, ledger entries and safety records stay, without identity, as
    financial and safety law requires.
- `GET /v1/admin/audit` is **super admin only**. It returns the audit log with
  filters and cursor pagination.

## Apps

- **Mobile:**
  - an optional promo field in booking, and the discount shown on the receipt
  - an "Ajuda" tab in both modes, plus a shortcut from a finished trip
  - "Os meus dados" (export / delete) in the account screen
- **Admin:** *Suporte*, *Promoções*, *Relatórios* (with CSV) and *Registo de
  auditoria*. Each link appears only for the roles the API accepts.

## Tests

- `test/operations.e2e-spec.ts` covers:
  - promo reserve, apply and release, limits, scope and ledger
  - the support round trip and scope
  - reports and CSV without personal data
  - export, deletion, and re-registration of the same number
  - giving up credits on deletion
  - local-time report days
  - refusals while a ride is active or money is owed
  - audit visible only to the super admin
- Unit tests cover the promo maths, CSV escaping, and settlement with a promotion.
