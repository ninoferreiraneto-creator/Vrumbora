# Phase 7 — Wallet, credits and instant digital change

> **Legal gate.** Credits are stored value. They are **off by default in every country**
> (`countries.credits_enabled = false`). Finance staff switch them on per country in
> *Admin → Finanças → Definições por país* only once legal counsel confirms that
> stored value / digital change is allowed there (e-money, consumer-protection and tax rules).
> Commission accounting and the driver debt limit work with credits off.

## What it does

| Who | Feature |
|---|---|
| Driver | After a completed cash ride with no coins for change, records the cash received and sends the change as **credits**. |
| Passenger | Gets a push + inbox item + realtime event and **confirms** (or disputes) within 10 minutes. Only the confirmation moves money. |
| Passenger | "Pay part with my credits" toggle during a ride (or `applyCredits` when requesting). At completion the available balance (up to the fare) is used and the cash to pay drops. |
| Driver | "My account with VRUMBORA": commission owed on cash rides, credits owed to them, history. Above the country's **debt limit** they are taken offline and cannot go online (`DRIVER_DEBT_LIMIT`) until finance records their payment. |
| Finance | Reconciliation, driver balances (record payment / payout), change queue (disputed and unanswered first, decide with a note), per-country settings, adjustments with a reason. Every action is audited. |

## Money model (double entry)

* `ledger_accounts`: `USER_CREDITS` (passenger), `DRIVER`, `PLATFORM` (`COMMISSION_REVENUE`, `TAX_PAYABLE`, `CASH_CLEARING`, `ADJUSTMENTS`), one per currency.
  Sign convention: **> 0 the platform owes the holder**. A driver at −2 242,50 owes the company 2 242,50.
* `ledger_journals`: one per money event, with a unique `idempotency_key` (`ride:<id>:settlement`, `ride:<id>:change`, `admin:<key>`). Replays return the first journal; a key reused for a different journal type is refused (`IDEMPOTENCY_CONFLICT`).
* `ledger_entries`: signed amounts, append-only.
* `change_transfers`: the two-sided change proposals (`PROPOSED → CONFIRMED | DISPUTED | EXPIRED → CONFIRMED | REJECTED`).

| Event | Entries |
|---|---|
| Ride completed (fare F, commission C, tax T inside C, credits X) | driver −C · revenue +(C−T) · tax +T · passenger −X · driver +X |
| Change confirmed (amount A) | passenger +A · driver −A |
| Driver pays the company (P) | driver +P · cash clearing −P |
| Payout to driver (P) | driver −P · cash clearing +P |
| Adjustment (±A) | holder ±A · adjustments ∓A |

Commission = fare × `platform_commission_bps` (half-up, integer maths). When the country's
`tax_rules.appliesTo = 'commission'`, tax is taken **out of** the commission
(`C × vat / (1 + vat)`), so the driver's cost does not change. Tax on the fare itself is the
driver's own obligation and is not booked by the platform.

### Guarantees enforced by PostgreSQL (migration `0010_wallet.sql`)

1. Entries and journals can never be updated or deleted; accounts and change transfers never deleted.
2. A `BEFORE INSERT` trigger moves the account's cached balance in the same statement and stores `balance_after`; the entry's currency must match the journal's.
3. A guard trigger refuses any direct edit of a balance or of an account's owner/currency.
4. A deferred constraint trigger refuses to commit a journal whose entries do not sum to zero.
5. `CHECK`: passenger credits can never be negative (`INSUFFICIENT_BALANCE`).

Settlement runs **inside the same transaction** as the `COMPLETE` status change: both happen or neither does.

The reconciliation page proves it: per currency the sum of all balances must be 0, no account may differ from the sum of its entries, no journal may be unbalanced.

## Country settings (data, never code)

| Column | Meaning |
|---|---|
| `credits_enabled` | Credits and change-as-credits available in the country. |
| `max_change_credit_minor` | Largest change per ride; null = change unavailable. |
| `driver_debt_limit_minor` | Max commission a driver may owe; null = no limit. |
| `platform_commission_bps`, `tax_rules` | As before (Phase 2). |

Velocity rules: 20 change proposals per driver per 24 h, change only within 30 min of completion, one proposal per ride, HTTP throttle 10/min.

## API

Passenger: `GET /v1/wallet`, `GET /v1/wallet/transactions`, `POST /v1/wallet/changes/:id/confirm`, `POST /v1/wallet/changes/:id/dispute`, `POST /v1/rides/:id/payment {applyCredits}`.
Driver: `GET /v1/driver/ledger`, `GET /v1/driver/ledger/transactions`, `POST /v1/driver/rides/:id/change {cashReceivedMinor, changeAmountMinor}`.
Admin (FINANCE, SUPER_ADMIN; scoped by country/city): `GET /v1/admin/finance/{reconciliation,drivers,changes,countries}`, `POST drivers/:id/money`, `POST adjustments`, `POST changes/:id/resolve`, `PATCH countries/:id`.
Realtime: `wallet.change.updated`. Ride DTO: `applyCredits`, `creditsAppliedMinor`, `cashPayableMinor`, `change`.

## Not done yet (deliberately)

* **Credit expiry** (`credits_expiry_days`) is stored but not applied — needs the legal answer on whether credits may expire.
* Mobile-money / card top-ups and payouts through a provider: payments to/from drivers are recorded manually by finance with a reference.
* Refund of credits to cash on account closure — policy decision pending.

## Tests

`apps/api/src/modules/ledger/ledger.spec.ts` (rounding, tax, credits, debt limit) and
`apps/api/test/wallet.e2e-spec.ts` (7 scenarios: settlement once, credits off, two-sided change,
redemption, dispute/expiry/finance decision, debt limit + idempotent payment, database guards).
