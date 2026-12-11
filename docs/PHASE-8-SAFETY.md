# Phase 8 — Safety, ratings and notifications

Everything that helps a person feel safe before, during and after a ride, and the tools the
safety team needs to act fast.

## 1. In plain words

| Feature | Who | What happens |
|---|---|---|
| **SOS button** | Passenger and driver, during a ride (or any time) | Held for 2 seconds, it creates a *critical* alert on the safety team's screen, sends the trusted circle an SMS (and an in-app alert to those with the app) with a **live trip link**, and keeps sending the phone's position every 15 s. *Estou em segurança* closes it and tells the circle. |
| **Live trip link** | Passenger | *Partilhar viagem* creates a link anyone can open in a browser, without an account: status, driver's first name, car and plate, and the car on a map. No phone numbers. It stops working 30 minutes after the trip, or at once when revoked. |
| **Safety PIN** | Passenger (opt-in, in *Conta*) | Each assigned ride gets a 4-digit code. The driver must type it to start the trip, so nobody can take a passenger who is not theirs. After 5 wrong codes the trip is locked, the passenger is warned and the safety team gets an incident. |
| **Ratings** | Both sides | After a completed ride, 1–5 stars, quick tags and an optional comment; once per ride, within 7 days. The driver's average appears to passengers. |
| **Reports** | Both sides | A non-emergency report (accident, harassment, strange route, unsafe driving, other) goes to the same queue with a severity. |
| **Notifications** | Everyone | An inbox in the app (new *Notificações* tab) and push notifications on the phone, in each person's language. |
| **Safety dashboard** | Ops (OPS_MANAGER, SUPPORT_AGENT) | *Segurança* in the admin: open SOS on top in red, refreshed every 10 s; each incident shows the person, phone, last position (map link), the ride, the driver's live position and a timeline. Actions: confirm, escalate, resolve (with a note), add notes. Confirming tells the person "help is on the way". Every action is in the audit log. |

## 2. Design choices

- **SOS never depends on one channel.** The incident is saved first; contacts get both SMS and
  in-app alerts; the app keeps posting the position. Pressing again returns the same open alert
  (one open SOS per person, enforced by a unique index) instead of sending a second wave.
- **Contacts without the app** (for example family abroad) get the SMS in the language of the
  person asking for help. Contacts who declined the invitation are never alerted.
- **Trip links:** 24 random bytes; only the SHA-256 hash is stored, so a database leak reveals no
  working link. Every failure answers 404 the same way, so links cannot be probed.
- **PIN:** cryptographic random, compared in constant time, wrong attempts counted atomically in
  the database.
- **Evidence is kept:** ratings and incident timelines cannot be edited or deleted (database
  triggers); incidents cannot be deleted.
- **Scope:** admins see incidents of their countries/cities only (ride's city, else the
  reporter's country), like rides.
- **No country-specific rules:** messages say "local emergency services" rather than a number.

## 3. Settings (environment)

| Variable | Default | Production |
|---|---|---|
| `PUBLIC_WEB_URL` | `http://localhost:3001` | must be `https://…`; the site that serves `/trip/<token>` (the admin web app serves it publicly, outside the login) |
| `PUSH_PROVIDER` | `log` | `expo` (required) |
| `EXPO_ACCESS_TOKEN` | — | optional, from the secret manager |
| `SMS_PROVIDER` | `console` | a real SMS provider adapter is required (same as for login codes) |

The mobile app needs `EXPO_PUBLIC_EAS_PROJECT_ID` (after `eas init`) to receive push
notifications; without it the inbox and live socket still work.

## 4. Data (migration `0009_safety`)

`notifications`, `ratings`, `safety_incidents`, `safety_incident_events`, `trip_shares`;
`rides.start_pin` and `pin_failed_attempts`; `driver_profiles.rating_avg` / `rating_count`.

## 5. API

| Method | Path | Who |
|---|---|---|
| POST | `/v1/safety/sos` `{rideId?, location?}` | Passenger / driver |
| POST | `/v1/safety/sos/:id/location`, `/v1/safety/sos/:id/safe` | Same person |
| POST / GET | `/v1/safety/incidents` | Report / my incidents |
| GET / PATCH | `/v1/safety/settings` | Safety PIN |
| POST / GET | `/v1/rides/:id/shares`, POST `/v1/rides/:id/shares/:shareId/revoke` | Passenger |
| GET | `/v1/public/trips/:token` | Anyone with the link |
| POST | `/v1/rides/:id/rating`, `/v1/driver/rides/:id/rating` | Passenger / driver |
| POST | `/v1/driver/rides/:id/start` `{pin?}` | Driver |
| GET / POST | `/v1/notifications`, `/:id/read`, `/read-all`, `/devices`, `/devices/remove` | Everyone |
| GET / POST | `/v1/admin/safety/incidents`, `/:id`, `/:id/actions` | Ops |

Realtime: `notification.new`, `safety.sos.acknowledged`. Errors: `RATING_NOT_ALLOWED` (422),
`ALREADY_RATED` (409), `PIN_REQUIRED` / `PIN_INVALID` (422), `PIN_LOCKED` (423), `INCIDENT_CLOSED` (409).

## 6. Verification

- 8 new end-to-end tests (`test/safety.e2e-spec.ts`); whole API suite 81 tests.
- Real-server run: PIN shown to the passenger, wrong PIN refused, right PIN starts the trip; SOS
  alerted 2 contacts (app + SMS to a number abroad) with a live link; the admin queue showed the
  red banner; confirming and adding a note worked; the public page showed the SOS banner, car and
  plate, and no phone numbers.
- Known limit in this sandbox: the OpenStreetMap map on the public page cannot load here (network
  blocked); it loads on a normal connection.
