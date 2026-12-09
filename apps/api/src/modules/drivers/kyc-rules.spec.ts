import { describe, expect, it } from 'vitest';
import {
  agesOutOn,
  checkVehicle,
  eligibleCategories,
  evaluateKyc,
  normalizePlate,
  todayIn,
  type CategoryRule,   type DocRow,
  type DocTypeRow,
  type VehicleRow,
} from './kyc-rules.js';

const t = (code: string, appliesTo: 'DRIVER' | 'VEHICLE', extra: Partial<DocTypeRow> = {}): DocTypeRow => ({
  id: code, code, appliesTo, name: { en: code }, required: true, requiresExpiry: false,
  vehicleCategoryIds: null, contentTypes: null, sortOrder: 0, ...extra,
});
const LICENSE = t('LICENSE', 'DRIVER', { requiresExpiry: true });
const PHOTO = t('PHOTO', 'DRIVER');
const OPTIONAL = t('OPTIONAL', 'DRIVER', { required: false });
const INSURANCE = t('INSURANCE', 'VEHICLE');
const MOTO_HELMET = t('HELMET', 'VEHICLE', { vehicleCategoryIds: ['moto'] });
const types = [LICENSE, PHOTO, OPTIONAL, INSURANCE, MOTO_HELMET];

let n = 0;
const doc = (type: DocTypeRow, status: DocRow['status'], extra: Partial<DocRow> = {}): DocRow => ({
  id: `d${++n}`, documentTypeId: type.id, vehicleId: null, status, expiresOn: null,
  createdAt: new Date(2026, 0, n), ...extra,
});
const car = (status: VehicleRow['status'] = 'APPROVED', id = 'car'): VehicleRow => ({
  id, vehicleCategoryId: 'economy', status, createdAt: new Date(2026, 0, 1),
});
const today = '2026-12-09';

describe('evaluateKyc', () => {
  it('lists everything missing for an empty application', () => {
    const r = evaluateKyc({ docTypes: types, vehicles: [], documents: [], today, hasLegalName: false });
    expect(r.canSubmit).toBe(false);
    expect(r.missing).toEqual(['PROFILE_NAME', 'VEHICLE', 'DOCUMENT:LICENSE', 'DOCUMENT:PHOTO']);
    expect(r.blockers).toContain('VEHICLE');
  });

  it('only asks for vehicle documents that apply to the vehicle category', () => {
    const r = evaluateKyc({ docTypes: types, vehicles: [car('PENDING_REVIEW')], documents: [], today, hasLegalName: true });
    expect(r.missing).toEqual(['DOCUMENT:LICENSE', 'DOCUMENT:PHOTO', 'DOCUMENT:INSURANCE:car']);
  });

  it('submission accepts pending documents; approval needs approved ones', () => {
    const docs = [
      doc(LICENSE, 'PENDING_REVIEW', { expiresOn: '2030-01-01' }),
      doc(PHOTO, 'APPROVED'),
      doc(INSURANCE, 'PENDING_REVIEW', { vehicleId: 'car' }),
    ];
    const r = evaluateKyc({ docTypes: types, vehicles: [car('PENDING_REVIEW')], documents: docs, today, hasLegalName: true });
    expect(r.canSubmit).toBe(true);
    expect(r.approvable).toBe(false);
    expect(r.blockers).toEqual(['DOCUMENT:LICENSE', 'VEHICLE']);
  });

  it('is approvable with approved documents and vehicle, picking that vehicle', () => {
    const docs = [doc(LICENSE, 'APPROVED'), doc(PHOTO, 'APPROVED'), doc(INSURANCE, 'APPROVED', { vehicleId: 'car' })];
    const r = evaluateKyc({ docTypes: types, vehicles: [car()], documents: docs, today, hasLegalName: true });
    expect(r).toMatchObject({ approvable: true, blockers: [], approvableVehicleId: 'car' });
  });

  it('treats approved documents past their expiry as missing', () => {
    const docs = [
      doc(LICENSE, 'APPROVED', { expiresOn: today }),
      doc(PHOTO, 'APPROVED'),
      doc(INSURANCE, 'APPROVED', { vehicleId: 'car' }),
    ];
    const r = evaluateKyc({ docTypes: types, vehicles: [car()], documents: docs, today, hasLegalName: true });
    expect(r.blockers).toEqual(['DOCUMENT:LICENSE']);
  });

  it('shows a pending renewal ahead of the approved copy, and ignores rejected vehicles', () => {
    const approved = doc(PHOTO, 'APPROVED');
    const renewal = doc(PHOTO, 'PENDING_REVIEW');
    const r = evaluateKyc({
      docTypes: types, vehicles: [car('REJECTED')], documents: [approved, renewal, doc(PHOTO, 'SUPERSEDED')], today, hasLegalName: true,
    });
    const slot = r.slots.find((s) => s.docType.code === 'PHOTO')!;
    expect(slot.document?.id).toBe(renewal.id);
    expect(slot.approved).toBe(true);
    expect(r.missing).toContain('VEHICLE');
  });
});

describe('helpers', () => {
  it('normalizes plates', () => expect(normalizePlate('ld-12 34 ab')).toBe('LD1234AB'));
  it('computes the local date', () => {
    expect(todayIn('Africa/Luanda', new Date('2026-12-09T23:30:00Z'))).toBe('2026-12-10');
    expect(todayIn('America/Sao_Paulo', new Date('2026-12-10T01:00:00Z'))).toBe('2026-12-09');
  });
});

describe('vehicle category rules', () => {
  const rule = (id: string, kind: CategoryRule['kind'], max: number | null, extra: Partial<CategoryRule> = {}): CategoryRule => ({
    id, kind, maxVehicleAgeYears: max, allowedColors: null, allowedMakes: null, ...extra,
  });
  const ECONOMY = rule('economy', 'CAR', 10);
  const COMFORT = rule('comfort', 'CAR', 7);
  const BLACK = rule('black', 'CAR', 5, { allowedColors: ['BLACK'], allowedMakes: ['Mercedes-Benz', 'toyota'] });
  const MOTO = rule('moto', 'MOTO', 7);
  const rules = [ECONOMY, MOTO, COMFORT, BLACK];

  it('uses a rolling age: the limit year moves forward each year', () => {
    const car = { year: 2016, color: 'WHITE', make: 'Kia' };
    expect(checkVehicle(car, ECONOMY, 2026)).toBe('OK'); // 10 years old: still allowed
    expect(checkVehicle(car, ECONOMY, 2027)).toBe('TOO_OLD');
    expect(agesOutOn(2016, ECONOMY)).toBe('2027-01-01');
    expect(agesOutOn(2016, rule('x', 'CAR', null))).toBeNull();
  });

  it('checks colour and make, ignoring case and spacing of the make', () => {
    expect(checkVehicle({ year: 2024, color: 'WHITE', make: 'Toyota' }, BLACK, 2026)).toBe('NOT_ELIGIBLE');
    expect(checkVehicle({ year: 2024, color: 'BLACK', make: ' TOYOTA ' }, BLACK, 2026)).toBe('OK');
    expect(checkVehicle({ year: 2024, color: 'BLACK', make: 'Kia' }, BLACK, 2026)).toBe('NOT_ELIGIBLE');
  });

  it('lists every same-body category a vehicle qualifies for, in city order', () => {
    const newBlackToyota = { year: 2024, color: 'BLACK', make: 'Toyota' };
    expect(eligibleCategories(newBlackToyota, 'CAR', rules, 2026).map((r) => r.id)).toEqual(['economy', 'comfort', 'black']);
    const olderCar = { year: 2018, color: 'BLACK', make: 'Toyota' };
    expect(eligibleCategories(olderCar, 'CAR', rules, 2026).map((r) => r.id)).toEqual(['economy']);
    expect(eligibleCategories({ year: 2022, color: 'RED', make: 'Honda' }, 'MOTO', rules, 2026).map((r) => r.id)).toEqual(['moto']);
  });
});
