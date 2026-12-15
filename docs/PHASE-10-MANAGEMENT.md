# Phase 10: Management, store review sign-in and web account deletion

Four pieces needed before a public launch, all managed from the admin console. Every change is
written to the audit log.

## Staff accounts (`modules/admin`: `StaffService`, `StaffController`)

Super admins only.

| Endpoint | What it does |
|---|---|
| `GET /v1/admin/staff` | Lists all accounts (never the password hash or the authenticator secret). |
| `POST /v1/admin/staff` | Creates an account. Returns a random temporary password and an `otpauth://` URI **once**. |
| `PATCH /v1/admin/staff/:id` | Changes the name, role, countries, cities or status. |
| `POST /v1/admin/staff/:id/reset-credentials` | New password and new authenticator secret, returned once. |
| `POST /v1/admin/me/password` | Any admin changes their own password (current password required). |

Rules:

- **Tokens end at once.** `admin_users.token_version` is in every admin token (`tv`). Disabling an
  account, changing its role or scope, resetting its credentials or changing a password bumps the
  version. The guard (`AdminTokenState`, cached in Redis for 5 minutes and cleared on change)
  rejects older tokens on the next request. Renaming alone keeps sessions.
- An admin cannot change their own role or status, or reset their own credentials
  (`ADMIN_SELF_CHANGE`). Super admins can therefore never remove the last super admin through
  the API. The `ADMIN_LAST_SUPER_ADMIN` check covers two super admins demoting each other at the
  same moment.
- Roles other than super admin need at least one country. Cities must belong to those countries.
- The audit log records who changed what (before and after), never passwords.

## Countries, cities and driver rules (`modules/settings`)

| Endpoint | Who |
|---|---|
| `GET /v1/admin/settings/countries`, `PATCH …/countries/:id` (status, commission, tax) | Read: ops managers in scope; change: super admins only |
| `GET /v1/admin/settings/cities`, `PATCH …/cities/:id` (status, IANA time zone) | Ops managers in scope, super admins |
| `PATCH …/cities/:id/categories/:categoryId` (enabled, max vehicle age, order) | Same |
| `GET /v1/admin/settings/document-types`, `PATCH …/document-types/:id` (required, has expiry, in use) | Same, by country |

- Tax is stored as `taxRules = { vatBps, appliesTo: 'commission' }`. This matches the ledger, which
  takes the tax out of the commission (tax included).
- Changing a country clears the cached country config, so pausing a country stops sign-ins
  there immediately.
- Creating countries or cities (operating-area polygons) and changing currencies are still done
  with data migrations.

## App-store review sign-in (`modules/auth`: `ReviewAccessService`)

Apple and Google need to sign in to approve the app. A super admin creates an access for a phone
number the company controls (`POST /v1/admin/review-access`):

- The server makes a random 6-digit code, returns it **once** and stores only
  `HMAC(OTP_HMAC_SECRET, phone + code)` (table `review_access`, migration `0012`).
- While the access is active, `OtpService` sends no SMS to that number and checks the fixed code
  instead. Wrong codes count; after `OTP_MAX_ATTEMPTS` the number is locked for 15 minutes.
- It expires after at most 90 days and can be switched off at any time
  (`POST /v1/admin/review-access/:id/disable`). There is at most one active access per number
  (partial unique index).
- A number that already belongs to a customer is refused (`PHONE_IN_USE`), so a review access can
  never open a real person's account.
- Every sign-in is audited (`auth.review_access_used`). It works in production on purpose: no
  hard-coded numbers or codes exist anywhere.

## Account deletion from the web (`modules/privacy`: `WebDeletionService`)

App stores ask for a web link to delete an account, besides the in-app button. The page lives in
the admin web app at `/eliminar-conta` (also `/delete-account`). It is public and uses no admin
session.

1. `POST /v1/privacy/deletion/start {phone}`: sends an SMS code only if the number has an account.
   It applies the same cooldown and hourly cap either way, so the answer never reveals whether an
   account exists.
2. `POST /v1/privacy/deletion/verify {phone, code}`: returns a single-use ticket (10 minutes,
   stored as a SHA-256 key in Redis), the credits that would be lost and whether driver money is
   unsettled. The web page keeps the ticket in an httpOnly cookie.
3. `POST /v1/privacy/deletion/confirm {ticket, forfeitCredits}`: runs exactly the same deletion as
   the in-app button (credit forfeit journal, anonymisation, sessions revoked). The ticket survives
   a refusal, so the person can tick "I give up my credits" and try again.

## Admin console

New pages:

- **Equipa** (`/dashboard/staff`): one-time password, plus a QR code for the authenticator.
- **A minha conta** (`/dashboard/account`).
- **Países e cidades** (now editable; ops managers and super admins).
- **Revisão das lojas** (`/dashboard/review`).

Sign-in details are shown from the form action's result only. They never go into a URL, a cookie
or a cache.

## Tests

`test/management.e2e-spec.ts` has 14 scenarios. They cover:

- one-time credentials that work;
- tokens revoked on role change, disable and reset;
- self-change refused;
- password change;
- commission and tax;
- pausing a country with no stale cache;
- city and vehicle rules in scope;
- document types;
- review sign-in without SMS, with lockout and with customer numbers refused;
- web deletion that reveals nothing, the forfeit flow and single-use tickets.
