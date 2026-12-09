# Phase 3 — Driver onboarding & KYC

This phase lets any VRUMBORA user apply to drive with the **same account**. It also gives staff a console to check
documents and vehicles before Driver Mode unlocks. "KYC" ("know your customer") here means checking who a driver is
and that their documents are valid.

## 1. The journey in plain words

1. **Apply (mobile, any mode).** On the Account screen, tap *Become a driver*. Enter your legal name and pick a
   city where VRUMBORA operates. This creates a **draft** application.
2. **Add your vehicle.** You can only pick the vehicle categories the city has switched on (for example
   ECONOMY or MOTO in Luanda). A city can also set an oldest model year it accepts.
3. **Upload documents.** The checklist comes from the **country's data**, never from code. For Angola the seed adds
   six documents: profile photo, BI, driving licence, criminal record, vehicle registration and insurance. You can
   take a photo, pick one from the gallery, or choose a PDF. Documents that expire ask for the expiry date.
4. **Submit.** The *Submit* button only works when nothing is missing. The application then locks while staff
   review it.
5. **Review (admin console).** A reviewer opens the queue (oldest first) and views each file. Every view is logged.
   They approve or reject each document and the vehicle; a rejection needs a reason, which the driver sees.
6. **Decision.**
   - **Approve** is only possible when every required item is approved. It grants the DRIVER role in the same
     database transaction.
   - **Request changes** unlocks the application so the driver can fix it.
   - **Reject** ends the application.
7. **Live update.** The phone receives a realtime event (`driver.approval_updated`) and refreshes. *Switch to
   Driver Mode* then works, because the server now agrees.

```
DRAFT ──submit──▶ PENDING_REVIEW ──approve──▶ APPROVED ◀──reinstate── SUSPENDED
  ▲                   │    │                     │                       ▲
  └─request changes───┘    └──reject──▶ REJECTED └──suspend / expiry─────┘
     (CHANGES_REQUESTED → submit again)
```

## 2. How file uploads stay safe

KYC files are some of the most sensitive data we hold, so they never pass through or sit on our API servers.

| Step | What happens | Why |
|---|---|---|
| 1. `POST /v1/driver-application/documents/upload-url` | The API checks the document type applies to this driver or vehicle and that the declared type and size are allowed. It records a `PENDING_UPLOAD` row and returns a presigned PUT URL valid for 5 minutes. | The phone uploads straight to private storage. The URL signs the exact content type and size. |
| 2. Phone `PUT`s the file | Goes directly to S3-compatible storage. | Large files don't load the API. |
| 3. `POST …/documents/:id/complete` | The API reads the stored object back. It checks the real size, and the **real file type from the first bytes** (JPEG/PNG/PDF signatures, not the file name). It also checks the expiry date. A mismatch deletes the file. | Never trust what the client claims a file is. |

- **Storage keys hold only opaque IDs** (`kyc/{driverProfileId}/{documentId}`), so no names or document numbers
  appear in storage logs.
- **Admins never get permanent links.** The admin console's server asks the API for a 60-second link and redirects
  the browser to it, so the admin token never reaches the browser. The API writes an audit entry
  (`kyc.document_viewed`): who looked at whose document, and when.
- **Abuse limits:** at most 10 unfinished uploads per driver, plus a rate limit on upload URLs. Abandoned uploads
  are deleted after 24 hours.

## 3. Rules that live in data, not code

| Table | What it controls |
|---|---|
| `document_types` | Per **country**: which documents, whether required, whether they expire, and whether they apply to the driver or to vehicles (optionally only some categories, e.g. a helmet photo just for MOTO). |
| `vehicle_categories` | Global list (ECONOMY, COMFORT, MOTO, XL) with fixed IDs. |
| `city_vehicle_categories` | Which categories a **city** offers, with an optional `min_vehicle_year`. |

Launching a new country means inserting rows; no deploy is needed. The pure rules that decide "can submit" and
"can approve" live in `apps/api/src/modules/drivers/kyc-rules.ts` and have their own unit tests.

## 4. Documents that expire

An hourly job (`DocumentExpiryJob`) does three things. A Redis lock means only one API instance runs it at a time.

1. It marks documents whose expiry date has passed **in the city's own time zone** as `EXPIRED`.
2. It suspends approved drivers who no longer meet the requirements, with the reason `DOCUMENT_EXPIRED`. They drop
   out of Driver Mode on their next driver request.
3. It deletes abandoned uploads.

A suspended driver can still upload the renewed document. When staff approve it, the automatic suspension lifts by
itself. Suspensions an admin made by hand need an explicit *Reinstate*.

## 5. Who can do what (admin)

| Action | Roles | Scope |
|---|---|---|
| Queue, details, view files, review items, approve / request changes / reject | KYC_REVIEWER, OPS_MANAGER, SUPER_ADMIN | Only drivers in the admin's assigned countries/cities |
| Suspend / reinstate | OPS_MANAGER, SUPER_ADMIN | Same |

Every change is written to the append-only `audit_logs`. The driver page shows it as a history.

## 6. Data integrity guarantees (enforced by PostgreSQL, not just code)

- A plate number can belong to only one live vehicle per country (partial unique index).
- For each driver, document type and vehicle there is at most **one document awaiting review and one approved**.
  This lets a renewal wait next to the still-valid approved copy.
- An `APPROVED` driver must have an active vehicle (CHECK constraint plus a foreign key).
- Submissions, decisions and uploads lock the application row, so two reviewers can't race each other.

## 7. API summary

Applicant (any signed-in user, either mode):

| Method & path | Purpose |
|---|---|
| `GET /v1/config/cities` | Cities accepting drivers (public) |
| `GET /v1/driver-application` | Checklist, vehicles, what's missing |
| `POST /v1/driver-application` `{cityId}` | Start (idempotent) |
| `POST /v1/driver-application/vehicles` | Add vehicle |
| `POST /v1/driver-application/documents/upload-url` | Get presigned upload |
| `POST /v1/driver-application/documents/:id/complete` | Verify & register upload |
| `POST /v1/driver-application/submit` | Send for review |

Admin:

| Method & path | Purpose |
|---|---|
| `GET /v1/admin/drivers?status=&cursor=&limit=` | Queue (keyset pagination) |
| `GET /v1/admin/drivers/:id` | Full application, blockers, history |
| `GET /v1/admin/drivers/:id/documents/:docId/view-url` | 60-second link (audited) |
| `POST /v1/admin/drivers/:id/documents/:docId/review` | Approve / reject a document |
| `POST /v1/admin/drivers/:id/vehicles/:vehicleId/review` | Approve / reject a vehicle |
| `POST /v1/admin/drivers/:id/decision` | APPROVE / REQUEST_CHANGES / REJECT |
| `POST /v1/admin/drivers/:id/suspend` · `/reinstate` | Operations |

## 8. Running it locally

```bash
pnpm infra:up                               # PostGIS, Redis
pnpm --filter @vrumbora/api dev:s3          # local S3 on :9000
cd apps/api && pnpm db:migrate && pnpm db:seed && pnpm dev
```

The e2e suite starts its own in-process S3 server. It covers the full journey and file spoofing (a PDF declared as
a JPEG). It also covers size and expiry checks, duplicate plates, "changes requested", role and country scope, audit
of file views, expiry-driven suspension with automatic reinstatement, and manual suspend/reinstate.

## 9. Production notes and what is not done yet

- **Storage:** use a private bucket with encryption on (`S3_SSE=AES256` or `aws:kms`) and block all public access.
  Give the API an IAM role limited to `s3:PutObject`, `s3:GetObject` and `s3:DeleteObject` on the KYC prefix; keys
  belong in the secret manager, never in `.env` files in Git. Add a lifecycle rule that removes objects
  of deleted documents.
- **Malware scanning** of uploads (e.g. an S3-triggered scanner) is recommended before files reach reviewers. The
  signature check only blocks wrong file types.
- **Data retention:** how long KYC files must be kept after a driver leaves is a legal question for each country.
  The schema supports deletion, but no retention job exists yet.
- **Mobile date entry** is a text field (`YYYY-MM-DD`); a native date picker is a later UX improvement.
- Not in this phase: removing or replacing vehicles after approval, background-check provider integrations,
  liveness/selfie matching, and push notifications for decisions (the realtime socket covers the open app; push
  arrives with the notifications module).
