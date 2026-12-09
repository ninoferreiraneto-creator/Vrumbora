import type { AdminDriverDetail, DocumentUploadTicket, DriverApplicationDto } from '@vrumbora/contracts';
import { and, eq } from 'drizzle-orm';
import { totp } from '../src/common/crypto/totp.js';
import { auditLogs, cities, cityVehicleCategories, documentTypes, vehicleCategories } from '../src/infrastructure/database/schema/index.js';
import { DocumentExpiryJob } from '../src/modules/drivers/index.js';
import { createAdmin, createTestApp, login, resetRateLimits, type TestContext } from './setup/test-app.js';

const PASSWORD = 'correct horse battery staple';
const FAR_FUTURE = '2035-01-01';

// Smallest byte sequences the server recognizes by signature (magic bytes).
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2044, 7)]);
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(1015, 32)]);

let adminCounter = 0;
// Model years relative to today, so the suite does not start failing as years pass.
const THIS_YEAR = new Date().getUTCFullYear();

describe('Driver onboarding & KYC', () => {
  let ctx: TestContext;
  let luandaId: string;
  let superToken: string;

  const as = (token: string) => ({
    get: (url: string) => ctx.http().get(url).auth(token, { type: 'bearer' }),
    post: (url: string, body: object = {}) => ctx.http().post(url).auth(token, { type: 'bearer' }).send(body),
    patch: (url: string, body: object) => ctx.http().patch(url).auth(token, { type: 'bearer' }).send(body),
  });

  async function adminToken(role: string, scopeCountryIds: string[] = []): Promise<string> {
    adminCounter += 1;
    const email = `kyc-${role.toLowerCase()}-${adminCounter}@example.test`;
    const { totpSecret } = await createAdmin(ctx, { email, password: PASSWORD, role, scopeCountryIds });
    const res = await ctx.http().post('/v1/admin/auth/login').send({ email, password: PASSWORD, totp: totp(totpSecret) }).expect(200);
    return res.body.accessToken as string;
  }

  async function newApplicant(): Promise<string> {
    const t = await login(ctx);
    await as(t.accessToken).patch('/v1/me', { firstName: 'Ana', lastName: 'Silva' }).expect(200);
    await as(t.accessToken).post('/v1/driver-application', { cityId: luandaId }).expect(200);
    return t.accessToken;
  }

  function vehicleBody(app: DriverApplicationDto, plate: string, over: { category?: string; year?: number; color?: string; make?: string } = {}) {
    const category = app.vehicleCategories.find((c) => c.code === (over.category ?? 'ECONOMY'))!;
    return {
      vehicleCategoryId: category.id,
      make: over.make ?? 'Toyota',
      model: 'Corolla',
      year: over.year ?? THIS_YEAR - 3,
      color: over.color ?? 'WHITE',
      plateNumber: plate,
    };
  }

  async function addVehicle(
    token: string,
    plate: string,
    over: { category?: string; year?: number; color?: string; make?: string } = {},
  ): Promise<string> {
    const app = (await as(token).get('/v1/driver-application').expect(200)).body as DriverApplicationDto;
    const res = await as(token).post('/v1/driver-application/vehicles', vehicleBody(app, plate, over)).expect(201);
    return res.body.id as string;
  }

  async function upload(
    token: string,
    input: { documentTypeId: string; vehicleId?: string | null; body?: Buffer; contentType?: string; expiresOn?: string },
  ) {
    const body = input.body ?? JPEG;
    const contentType = input.contentType ?? 'image/jpeg';
    const ticket = (
      await as(token)
        .post('/v1/driver-application/documents/upload-url', {
          documentTypeId: input.documentTypeId,
          ...(input.vehicleId ? { vehicleId: input.vehicleId } : {}),
          contentType,
          sizeBytes: body.length,
        })
        .expect(201)
    ).body as DocumentUploadTicket;
    const put = await fetch(ticket.upload.url, { method: 'PUT', headers: ticket.upload.headers, body: new Uint8Array(body) });
    expect(put.ok).toBe(true);
    return {
      ticket,
      complete: () =>
        as(token).post(
          `/v1/driver-application/documents/${ticket.documentId}/complete`,
          input.expiresOn ? { expiresOn: input.expiresOn } : {},
        ),
    };
  }

  /** Uploads every outstanding requirement; `expiryFor` overrides the expiry per type code. */
  async function uploadAll(token: string, expiryFor: Record<string, string> = {}): Promise<DriverApplicationDto> {
    const app = (await as(token).get('/v1/driver-application').expect(200)).body as DriverApplicationDto;
    for (const r of app.requirements.filter((x) => !x.satisfied)) {
      const expiresOn = r.documentType.requiresExpiry ? (expiryFor[r.documentType.code] ?? FAR_FUTURE) : undefined;
      const u = await upload(token, { documentTypeId: r.documentType.id, vehicleId: r.vehicleId, expiresOn });
      await u.complete().expect(200);
    }
    return (await as(token).get('/v1/driver-application').expect(200)).body as DriverApplicationDto;
  }

  async function approveEverything(admin: string, profileId: string): Promise<AdminDriverDetail> {
    let detail = (await as(admin).get(`/v1/admin/drivers/${profileId}`).expect(200)).body as AdminDriverDetail;
    for (const v of detail.application.vehicles.filter((x) => x.status === 'PENDING_REVIEW')) {
      await as(admin).post(`/v1/admin/drivers/${profileId}/vehicles/${v.id}/review`, { decision: 'APPROVE' }).expect(200);
    }
    for (const r of detail.application.requirements) {
      if (r.document?.status === 'PENDING_REVIEW') {
        await as(admin)
          .post(`/v1/admin/drivers/${profileId}/documents/${r.document.id}/review`, { decision: 'APPROVE' })
          .expect(200);
      }
    }
    detail = (await as(admin).get(`/v1/admin/drivers/${profileId}`).expect(200)).body as AdminDriverDetail;
    return detail;
  }

  beforeAll(async () => {
    ctx = await createTestApp();
    const [luanda] = await ctx.db.select({ id: cities.id }).from(cities).limit(1);
    luandaId = luanda!.id;
    superToken = await adminToken('SUPER_ADMIN');
  });
  afterAll(async () => {
    await ctx.close();
  });
  beforeEach(async () => {
    await resetRateLimits(ctx);
  });

  it('lists served cities publicly', async () => {
    const res = await ctx.http().get('/v1/config/cities').expect(200);
    expect(res.body).toContainEqual(expect.objectContaining({ id: luandaId, countryIso2: 'AO' }));
  });

  it('runs the full journey: apply → upload → submit → review → approve → Driver Mode', async () => {
    const token = await newApplicant();
    let app = (await as(token).get('/v1/driver-application').expect(200)).body as DriverApplicationDto;
    expect(app.profile.status).toBe('DRAFT');
    expect(app.canSubmit).toBe(false);
    expect(app.missing).toContain('VEHICLE');
    expect(app.missing).toContain('DOCUMENT:DRIVER_LICENSE');

    const vehicleId = await addVehicle(token, 'LD-12-34-AB');
    app = await uploadAll(token);
    expect(app.vehicles[0]).toMatchObject({ id: vehicleId, plateNumber: 'LD1234AB', status: 'PENDING_REVIEW' });
    expect(app.requirements.every((r) => r.satisfied)).toBe(true);
    expect(app.canSubmit).toBe(true);

    app = (await as(token).post('/v1/driver-application/submit').expect(200)).body as DriverApplicationDto;
    expect(app.profile.status).toBe('PENDING_REVIEW');
    expect(app.editable).toBe(false);
    // Locked while under review.
    const locked = await as(token)
      .post('/v1/driver-application/vehicles', {
        vehicleCategoryId: app.vehicleCategories[0]!.id, make: 'Kia', model: 'Rio', year: THIS_YEAR - 4, color: 'RED', plateNumber: 'LD-99-99-ZZ',
      })
      .expect(409);
    expect(locked.body.code).toBe('DRIVER_APPLICATION_LOCKED');

    const queue = await as(superToken).get('/v1/admin/drivers?status=PENDING_REVIEW&limit=100').expect(200);
    expect(queue.body.items.map((i: { id: string }) => i.id)).toContain(app.profile.id);

    // Nothing reviewed yet: approval is refused with the list of blockers.
    const early = await as(superToken).post(`/v1/admin/drivers/${app.profile.id}/decision`, { decision: 'APPROVE' }).expect(422);
    expect(early.body.code).toBe('KYC_REQUIREMENTS_NOT_MET');

    const detail = await approveEverything(superToken, app.profile.id);
    expect(detail.approvable).toBe(true);
    const decided = await as(superToken).post(`/v1/admin/drivers/${app.profile.id}/decision`, { decision: 'APPROVE' }).expect(200);
    expect(decided.body.application.profile).toMatchObject({ status: 'APPROVED', activeVehicleId: vehicleId });
    expect(decided.body.history.map((h: { action: string }) => h.action)).toEqual(
      expect.arrayContaining(['driver.application_submitted', 'kyc.document_approved', 'driver.approve']),
    );

    // The same account can now enter Driver Mode.
    const sw = await as(token).post('/v1/me/mode', { mode: 'DRIVER' }).expect(200);
    expect(sw.body.user.activeMode).toBe('DRIVER');
  });

  it('verifies uploaded files on the server (type by signature, size, expiry)', async () => {
    const token = await newApplicant();
    const app = (await as(token).get('/v1/driver-application').expect(200)).body as DriverApplicationDto;
    const byCode = (code: string) => app.requirements.find((r) => r.documentType.code === code)!.documentType.id;

    // Declared JPEG but the bytes are a PDF: rejected and the object deleted.
    const spoof = await upload(token, { documentTypeId: byCode('PROFILE_PHOTO'), body: PDF });
    expect((await spoof.complete().expect(415)).body.code).toBe('FILE_TYPE_NOT_ALLOWED');
    // The same document id cannot be completed again.
    expect((await spoof.complete().expect(404)).body.code).toBe('UPLOAD_NOT_FOUND');

    // PDFs are fine when declared as PDFs, for document types that accept them…
    const pdf = await upload(token, { documentTypeId: byCode('NATIONAL_ID'), body: PDF, contentType: 'application/pdf', expiresOn: FAR_FUTURE });
    await pdf.complete().expect(200);
    // …but a profile photo must be an image.
    const pdfPhoto = await as(token)
      .post('/v1/driver-application/documents/upload-url', {
        documentTypeId: byCode('PROFILE_PHOTO'), contentType: 'application/pdf', sizeBytes: PDF.length,
      })
      .expect(415);
    expect(pdfPhoto.body.code).toBe('FILE_TYPE_NOT_ALLOWED');

    const tooBig = await as(token)
      .post('/v1/driver-application/documents/upload-url', {
        documentTypeId: byCode('PROFILE_PHOTO'), contentType: 'image/jpeg', sizeBytes: 50 * 1024 * 1024,
      })
      .expect(413);
    expect(tooBig.body.code).toBe('FILE_TOO_LARGE');

    const noExpiry = await upload(token, { documentTypeId: byCode('DRIVER_LICENSE') });
    expect((await noExpiry.complete().expect(422)).body.code).toBe('DOCUMENT_EXPIRY_REQUIRED');
    const expired = await upload(token, { documentTypeId: byCode('DRIVER_LICENSE'), expiresOn: '2020-01-01' });
    expect((await expired.complete().expect(422)).body.code).toBe('DOCUMENT_ALREADY_EXPIRED');

    // Vehicle documents need a vehicle of this driver.
    const [insurance] = await ctx.db
      .select({ id: documentTypes.id })
      .from(documentTypes)
      .where(eq(documentTypes.code, 'VEHICLE_INSURANCE'));
    const noVehicle = await as(token).post('/v1/driver-application/documents/upload-url', {
      documentTypeId: insurance!.id, contentType: 'image/jpeg', sizeBytes: 100,
    });
    expect(noVehicle.body.code).toBe('DOCUMENT_TYPE_NOT_APPLICABLE');
    expect(noVehicle.status).toBe(422);
  });

  it('refuses incomplete submissions and duplicate plates', async () => {
    const token = await newApplicant();
    const res = await as(token).post('/v1/driver-application/submit').expect(422);
    expect(res.body.code).toBe('DRIVER_APPLICATION_INCOMPLETE');
    expect(res.body.params.missing).toContain('VEHICLE');

    await addVehicle(token, 'LD-55-66-CC');
    const other = await newApplicant();
    const app = (await as(other).get('/v1/driver-application').expect(200)).body as DriverApplicationDto;
    const dup = await as(other)
      .post('/v1/driver-application/vehicles', {
        vehicleCategoryId: app.vehicleCategories[0]!.id, make: 'Kia', model: 'Rio', year: THIS_YEAR - 4, color: 'RED', plateNumber: 'ld 55 66 cc',
      })
      .expect(409);
    expect(dup.body.code).toBe('VEHICLE_PLATE_TAKEN');
  });

  it('supports "changes requested" with per-document reasons, then resubmission', async () => {
    const token = await newApplicant();
    await addVehicle(token, 'LD-10-20-DD');
    let app = await uploadAll(token);
    app = (await as(token).post('/v1/driver-application/submit').expect(200)).body as DriverApplicationDto;
    const photo = app.requirements.find((r) => r.documentType.code === 'PROFILE_PHOTO')!;

    await as(superToken)
      .post(`/v1/admin/drivers/${app.profile.id}/documents/${photo.document!.id}/review`, { decision: 'REJECT' })
      .expect(422); // a reason is mandatory
    await as(superToken)
      .post(`/v1/admin/drivers/${app.profile.id}/documents/${photo.document!.id}/review`, { decision: 'REJECT', reason: 'Face not visible' })
      .expect(200);
    await as(superToken)
      .post(`/v1/admin/drivers/${app.profile.id}/decision`, { decision: 'REQUEST_CHANGES', reason: 'Please retake your photo' })
      .expect(200);

    app = (await as(token).get('/v1/driver-application').expect(200)).body as DriverApplicationDto;
    expect(app.profile).toMatchObject({ status: 'CHANGES_REQUESTED', decisionReason: 'Please retake your photo' });
    const rejected = app.requirements.find((r) => r.documentType.code === 'PROFILE_PHOTO')!;
    expect(rejected).toMatchObject({ satisfied: false, document: { status: 'REJECTED', rejectionReason: 'Face not visible' } });
    expect(app.missing).toEqual(['DOCUMENT:PROFILE_PHOTO']);

    app = await uploadAll(token);
    const again = await as(token).post('/v1/driver-application/submit').expect(200);
    expect(again.body.profile.status).toBe('PENDING_REVIEW');
  });

  it('enforces admin roles and country scope, and audits document views', async () => {
    const token = await newApplicant();
    await addVehicle(token, 'LD-31-41-EE');
    const app = await uploadAll(token);
    const docId = app.requirements[0]!.document!.id;

    const support = await adminToken('SUPPORT_AGENT', [crypto.randomUUID()]);
    expect((await as(support).get('/v1/admin/drivers').expect(403)).body.code).toBe('FORBIDDEN');

    const foreignReviewer = await adminToken('KYC_REVIEWER', [crypto.randomUUID()]);
    const denied = await as(foreignReviewer).get(`/v1/admin/drivers/${app.profile.id}`).expect(403);
    expect(denied.body.code).toBe('ADMIN_SCOPE_DENIED');
    // Keyset pagination walks the whole queue without repeats.
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: { body: { items: { id: string }[]; nextCursor: string | null } } = await as(superToken)
        .get(`/v1/admin/drivers?limit=2${cursor ? `&cursor=${cursor}` : ''}`)
        .expect(200);
      seen.push(...page.body.items.map((i) => i.id));
      cursor = page.body.nextCursor;
    } while (cursor);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).toContain(app.profile.id);
    expect((await as(superToken).get('/v1/admin/drivers?cursor=bogus').expect(422)).body.code).toBe('VALIDATION_FAILED');

    const list = await as(foreignReviewer).get('/v1/admin/drivers').expect(200);
    expect(list.body.items).toHaveLength(0);

    const [luanda] = await ctx.db.select({ countryId: cities.countryId }).from(cities).limit(1);
    const reviewer = await adminToken('KYC_REVIEWER', [luanda!.countryId]);
    const view = await as(reviewer).get(`/v1/admin/drivers/${app.profile.id}/documents/${docId}/view-url`).expect(200);
    const file = await fetch(view.body.url);
    expect(Buffer.from(await file.arrayBuffer()).subarray(0, 3)).toEqual(JPEG.subarray(0, 3));
    const audits = await ctx.db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.action, 'kyc.document_viewed'), eq(auditLogs.entityId, app.profile.id)));
    expect(audits).toHaveLength(1);

    // Reviewers cannot suspend; that is an operations decision.
    expect((await as(reviewer).post(`/v1/admin/drivers/${app.profile.id}/suspend`, { reason: 'test' }).expect(403)).body.code).toBe('FORBIDDEN');
  });

  it('suspends drivers whose documents expire, and reinstates them once the renewal is approved', async () => {
    const token = await newApplicant();
    await addVehicle(token, 'LD-77-88-FF');
    let app = await uploadAll(token, { DRIVER_LICENSE: '2028-06-30' });
    app = (await as(token).post('/v1/driver-application/submit').expect(200)).body as DriverApplicationDto;
    await approveEverything(superToken, app.profile.id);
    await as(superToken).post(`/v1/admin/drivers/${app.profile.id}/decision`, { decision: 'APPROVE' }).expect(200);

    const job = ctx.app.get(DocumentExpiryJob);
    const result = await job.runOnce(new Date('2028-07-02T12:00:00Z'));
    expect(result.expired).toBeGreaterThanOrEqual(1);
    expect(result.suspended).toBeGreaterThanOrEqual(1);

    app = (await as(token).get('/v1/driver-application').expect(200)).body as DriverApplicationDto;
    expect(app.profile).toMatchObject({ status: 'SUSPENDED', decisionReason: 'DOCUMENT_EXPIRED' });
    expect((await as(token).post('/v1/me/mode', { mode: 'DRIVER' }).expect(403)).body.code).toBe('DRIVER_SUSPENDED');

    // Renew the licence; approving it lifts the automatic suspension.
    const license = app.requirements.find((r) => r.documentType.code === 'DRIVER_LICENSE')!;
    expect(license.document?.status).toBe('EXPIRED');
    const renewal = await upload(token, { documentTypeId: license.documentType.id, expiresOn: FAR_FUTURE });
    const renewed = (await renewal.complete().expect(200)).body;
    const after = await as(superToken)
      .post(`/v1/admin/drivers/${app.profile.id}/documents/${renewed.id}/review`, { decision: 'APPROVE' })
      .expect(200);
    expect(after.body.application.profile.status).toBe('APPROVED');
    await as(token).post('/v1/me/mode', { mode: 'DRIVER' }).expect(200);
  });

  it('lets operations suspend and reinstate a driver', async () => {
    const token = await newApplicant();
    await addVehicle(token, 'LD-13-57-GG');
    let app = await uploadAll(token);
    app = (await as(token).post('/v1/driver-application/submit').expect(200)).body as DriverApplicationDto;
    await approveEverything(superToken, app.profile.id);
    await as(superToken).post(`/v1/admin/drivers/${app.profile.id}/decision`, { decision: 'APPROVE' }).expect(200);

    const ops = await adminToken('OPS_MANAGER', [(await ctx.db.select({ c: cities.countryId }).from(cities).limit(1))[0]!.c]);
    await as(ops).post(`/v1/admin/drivers/${app.profile.id}/suspend`, { reason: 'Safety complaint under investigation' }).expect(200);
    expect((await as(token).post('/v1/me/mode', { mode: 'DRIVER' }).expect(403)).body.code).toBe('DRIVER_SUSPENDED');
    // Suspending twice is not a valid transition.
    expect((await as(ops).post(`/v1/admin/drivers/${app.profile.id}/suspend`, { reason: 'again' }).expect(409)).body.code).toBe('INVALID_STATE_TRANSITION');

    await as(ops).post(`/v1/admin/drivers/${app.profile.id}/reinstate`).expect(200);
    await as(token).post('/v1/me/mode', { mode: 'DRIVER' }).expect(200);
  });

  it('applies each category\'s rules: rolling age limit, colour and enabled categories', async () => {
    const token = await newApplicant();
    const app = (await as(token).get('/v1/driver-application').expect(200)).body as DriverApplicationDto;
    const byCode = Object.fromEntries(app.vehicleCategories.map((c) => [c.code, c]));
    // Launch set for Luanda: Economy (10 years), Moto (7), Comfort (7). XL and Black are switched off.
    expect(Object.keys(byCode)).toEqual(['ECONOMY', 'MOTO', 'COMFORT']);
    expect(byCode.ECONOMY).toMatchObject({ maxVehicleAgeYears: 10, minModelYear: THIS_YEAR - 10 });
    expect(byCode.COMFORT).toMatchObject({ maxVehicleAgeYears: 7, minModelYear: THIS_YEAR - 7 });

    const tooOld = await as(token)
      .post('/v1/driver-application/vehicles', vehicleBody(app, 'LD-00-11-HH', { year: THIS_YEAR - 11 }))
      .expect(422);
    expect(tooOld.body).toMatchObject({ code: 'VEHICLE_TOO_OLD', params: { minYear: THIS_YEAR - 10 } });
    const comfortTooOld = await as(token)
      .post('/v1/driver-application/vehicles', vehicleBody(app, 'LD-00-11-HH', { category: 'COMFORT', year: THIS_YEAR - 8 }))
      .expect(422);
    expect(comfortTooOld.body.code).toBe('VEHICLE_TOO_OLD');

    const [black] = await ctx.db.select({ id: vehicleCategories.id }).from(vehicleCategories).where(eq(vehicleCategories.code, 'BLACK'));
    const blackBody = { ...vehicleBody(app, 'LD-00-22-JJ', { year: THIS_YEAR - 2 }), vehicleCategoryId: black!.id };
    expect((await as(token).post('/v1/driver-application/vehicles', blackBody).expect(422)).body.code).toBe(
      'VEHICLE_CATEGORY_NOT_AVAILABLE',
    );
    // Once a city switches Black on, only black cars qualify.
    const blackInLuanda = and(eq(cityVehicleCategories.cityId, luandaId), eq(cityVehicleCategories.vehicleCategoryId, black!.id));
    await ctx.db.update(cityVehicleCategories).set({ enabled: true }).where(blackInLuanda);
    try {
      expect((await as(token).post('/v1/driver-application/vehicles', blackBody).expect(422)).body.code).toBe('VEHICLE_NOT_ELIGIBLE');
      const ok = await as(token)
        .post('/v1/driver-application/vehicles', { ...blackBody, color: 'BLACK' })
        .expect(201);
      // A new black car also qualifies for the cheaper car categories (city order).
      expect(ok.body.eligibleCategoryIds).toEqual([byCode.ECONOMY!.id, byCode.COMFORT!.id, black!.id]);
      expect(ok.body.agesOutOn).toBe(`${THIS_YEAR - 2 + 5 + 1}-01-01`);
    } finally {
      await ctx.db.update(cityVehicleCategories).set({ enabled: false }).where(blackInLuanda);
    }
  });

  it('moves ageing cars to a category they still fit, then pauses the driver until a newer car is approved', async () => {
    const token = await newApplicant();
    const year = THIS_YEAR - 5;
    const oldCar = await addVehicle(token, 'LD-24-68-KK', { category: 'COMFORT', year });
    let app = await uploadAll(token);
    app = (await as(token).post('/v1/driver-application/submit').expect(200)).body as DriverApplicationDto;
    await approveEverything(superToken, app.profile.id);
    await as(superToken).post(`/v1/admin/drivers/${app.profile.id}/decision`, { decision: 'APPROVE' }).expect(200);
    const economyId = app.vehicleCategories.find((c) => c.code === 'ECONOMY')!.id;
    const job = ctx.app.get(DocumentExpiryJob);

    // Eight years old: past Comfort's 7-year limit, still fine for Economy (10).
    const r1 = await job.runOnce(new Date(`${year + 8}-03-01T12:00:00Z`));
    expect(r1.vehiclesRecategorized).toBeGreaterThanOrEqual(1);
    app = (await as(token).get('/v1/driver-application').expect(200)).body as DriverApplicationDto;
    expect(app.vehicles[0]).toMatchObject({ id: oldCar, vehicleCategoryId: economyId, status: 'APPROVED' });
    expect(app.profile.status).toBe('APPROVED');

    // Eleven years old: too old for every car category → retired, driver paused.
    const r2 = await job.runOnce(new Date(`${year + 11}-03-01T12:00:00Z`));
    expect(r2.vehiclesRetired).toBeGreaterThanOrEqual(1);
    app = (await as(token).get('/v1/driver-application').expect(200)).body as DriverApplicationDto;
    expect(app.vehicles[0]).toMatchObject({ id: oldCar, status: 'INACTIVE' });
    expect(app.profile).toMatchObject({ status: 'SUSPENDED', decisionReason: 'VEHICLE_TOO_OLD' });
    expect((await as(token).post('/v1/me/mode', { mode: 'DRIVER' }).expect(403)).body.code).toBe('DRIVER_SUSPENDED');

    // The suspended driver adds a newer car; approving it lifts the automatic suspension.
    const newCar = await addVehicle(token, 'LD-13-57-LL');
    await uploadAll(token);
    const detail = await approveEverything(superToken, app.profile.id);
    expect(detail.application.profile).toMatchObject({ status: 'APPROVED', activeVehicleId: newCar });
    await as(token).post('/v1/me/mode', { mode: 'DRIVER' }).expect(200);
  });
});
