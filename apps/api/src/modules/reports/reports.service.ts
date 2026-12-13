import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, type ReportQuery, type ReportSummary } from '@vrumbora/contracts';
import { inArray, sql, type SQL } from 'drizzle-orm';
import type { AdminPrincipal } from '../../common/auth/auth-context.js';
import { AppError } from '../../common/errors/app-error.js';
import { DB, type Database } from '../../infrastructure/database/database.module.js';
import { cities } from '../../infrastructure/database/schema/index.js';
import { scopeOf } from '../admin/index.js';

const MAX_DAYS = 366;
const CSV_LIMIT = 50_000;

interface Range {
  /** ISO instants (the raw-SQL driver binds strings, not Date objects). */
  from: string;
  /** Exclusive: the day after `to`. */
  until: string;
  cityIds: string[] | null;
  countryIds: string[] | null;
  /** IANA zone whose calendar days the report uses (the cities' own zone, UTC if they differ). */
  tz: string;
}

/**
 * Operational reports for managers and public authorities. Aggregates only: no names or
 * phone numbers leave this module. Days are UTC calendar days.
 */
@Injectable()
export class ReportsService {
  constructor(@Inject(DB) private readonly db: Database) {}

  async summary(admin: AdminPrincipal, q: ReportQuery): Promise<ReportSummary> {
    const r = await this.range(admin, q);
    const rideScope = this.cityCond(sql`r.city_id`, r);
    const inRange = sql`r.requested_at >= ${r.from}::timestamptz AND r.requested_at < ${r.until}::timestamptz`;

    const [rideRow] = await this.db.execute<Record<string, string | null>>(sql`
      SELECT count(*) AS requested,
        count(*) FILTER (WHERE r.status = 'COMPLETED') AS completed,
        count(*) FILTER (WHERE r.status = 'CANCELLED' AND r.cancelled_by = 'PASSENGER') AS cancelled_passenger,
        count(*) FILTER (WHERE r.status = 'CANCELLED' AND r.cancelled_by = 'DRIVER') AS cancelled_driver,
        count(*) FILTER (WHERE r.status = 'CANCELLED' AND r.cancelled_by NOT IN ('PASSENGER','DRIVER')) AS cancelled_other,
        count(*) FILTER (WHERE r.status = 'NO_DRIVERS_FOUND') AS no_drivers,
        avg(coalesce(nullif(r.actual_distance_m, 0), r.distance_m)) FILTER (WHERE r.status = 'COMPLETED') AS avg_distance_m,
        avg(extract(epoch FROM r.arrived_at - r.assigned_at)) FILTER (WHERE r.arrived_at IS NOT NULL) AS avg_wait_s,
        count(*) FILTER (WHERE r.status = 'COMPLETED' AND r.assigned_via = 'FAVORITE_PRIORITY') AS via_trusted,
        count(*) FILTER (WHERE r.status = 'COMPLETED' AND r.assigned_via = 'COUNTER_OFFER') AS via_negotiation,
        count(DISTINCT r.driver_profile_id) FILTER (WHERE r.status = 'COMPLETED') AS active_drivers,
        count(DISTINCT r.passenger_user_id) FILTER (WHERE r.status = 'COMPLETED') AS active_passengers
      FROM rides r WHERE ${inRange} AND ${rideScope}`);

    const money = await this.db.execute<Record<string, string | number>>(sql`
      SELECT r.currency, cur.minor_unit,
        coalesce(sum(r.agreed_fare_minor), 0) AS gross,
        coalesce(sum(r.promo_discount_minor), 0) AS promo,
        coalesce(sum(r.credits_applied_minor), 0) AS credits,
        coalesce(round(avg(r.agreed_fare_minor)), 0) AS avg_fare,
        coalesce((SELECT -sum(e.amount_minor) FROM ledger_entries e JOIN rides r2 ON r2.id = e.ride_id
          WHERE e.kind = 'COMMISSION' AND e.amount_minor < 0 AND r2.currency = r.currency
            AND r2.status = 'COMPLETED' AND r2.requested_at >= ${r.from}::timestamptz AND r2.requested_at < ${r.until}::timestamptz
            AND ${this.cityCond(sql`r2.city_id`, r)}), 0) AS commission
      FROM rides r JOIN currencies cur ON cur.code = r.currency
      WHERE r.status = 'COMPLETED' AND ${inRange} AND ${rideScope}
      GROUP BY r.currency, cur.minor_unit ORDER BY r.currency`);

    const countryScope = (col: SQL) => (r.countryIds ? (r.countryIds.length ? sql`${col} IN ${inList(r.countryIds)}` : sql`false`) : sql`true`);
    const [people] = await this.db.execute<Record<string, string>>(sql`
      SELECT
        (SELECT count(*) FROM users u WHERE u.created_at >= ${r.from}::timestamptz AND u.created_at < ${r.until}::timestamptz AND u.status <> 'DELETED'
           AND ${countryScope(sql`u.home_country_id`)}) AS new_passengers,
        (SELECT count(*) FROM driver_profiles d WHERE d.approved_at >= ${r.from}::timestamptz AND d.approved_at < ${r.until}::timestamptz
           AND ${this.cityCond(sql`d.city_id`, r)}) AS drivers_approved`);

    const [safety] = await this.db.execute<Record<string, string | null>>(sql`
      SELECT
        count(*) FILTER (WHERE i.type = 'SOS') AS sos,
        count(*) FILTER (WHERE i.type NOT IN ('SOS','PIN_FAILURES')) AS reports,
        count(*) FILTER (WHERE i.type = 'PIN_FAILURES') AS pin_locks
      FROM safety_incidents i
      LEFT JOIN rides r ON r.id = i.ride_id
      JOIN users u ON u.id = i.reporter_user_id
      WHERE i.created_at >= ${r.from}::timestamptz AND i.created_at < ${r.until}::timestamptz
        AND (CASE WHEN r.id IS NOT NULL THEN ${this.cityCond(sql`r.city_id`, r)} ELSE ${r.cityIds && !r.countryIds ? sql`false` : countryScope(sql`u.home_country_id`)} END)`);
    const [rating] = await this.db.execute<Record<string, string | null>>(sql`
      SELECT avg(g.stars) AS avg FROM ratings g JOIN rides r ON r.id = g.ride_id
      WHERE g.rater_role = 'PASSENGER' AND g.created_at >= ${r.from}::timestamptz AND g.created_at < ${r.until}::timestamptz AND ${rideScope}`);
    const [support] = await this.db.execute<Record<string, string>>(sql`
      SELECT count(*) FILTER (WHERE t.created_at >= ${r.from}::timestamptz AND t.created_at < ${r.until}::timestamptz) AS opened,
             count(*) FILTER (WHERE t.resolved_at >= ${r.from}::timestamptz AND t.resolved_at < ${r.until}::timestamptz) AS resolved
      FROM support_tickets t JOIN users u ON u.id = t.user_id LEFT JOIN rides r ON r.id = t.ride_id
      WHERE (CASE WHEN r.id IS NOT NULL THEN ${this.cityCond(sql`r.city_id`, r)} ELSE ${countryScope(sql`u.home_country_id`)} END)`);

    const days = await this.db.execute<Record<string, string>>(sql`
      SELECT to_char(d.day, 'YYYY-MM-DD') AS date,
        count(r.id) AS requested,
        count(r.id) FILTER (WHERE r.status = 'COMPLETED') AS completed,
        count(r.id) FILTER (WHERE r.status = 'CANCELLED') AS cancelled,
        count(r.id) FILTER (WHERE r.status = 'NO_DRIVERS_FOUND') AS no_drivers
      FROM generate_series(${q.from}::date, ${q.to}::date, interval '1 day') AS d(day)
      LEFT JOIN rides r ON ${inRange} AND (r.requested_at AT TIME ZONE ${r.tz})::date = d.day::date AND ${rideScope}
      GROUP BY d.day ORDER BY d.day`);

    const n = (v: unknown) => Number(v ?? 0);
    const requested = n(rideRow?.requested);
    const completed = n(rideRow?.completed);
    return {
      from: q.from,
      to: q.to,
      cityId: q.cityId ?? null,
      timezone: r.tz,
      rides: {
        requested,
        completed,
        cancelledByPassenger: n(rideRow?.cancelled_passenger),
        cancelledByDriver: n(rideRow?.cancelled_driver),
        cancelledOther: n(rideRow?.cancelled_other),
        noDriversFound: n(rideRow?.no_drivers),
        completionRate: requested ? Math.round((completed / requested) * 1000) / 1000 : 0,
        averageDistanceKm: rideRow?.avg_distance_m == null ? null : Math.round(Number(rideRow.avg_distance_m) / 100) / 10,
        averagePickupWaitS: rideRow?.avg_wait_s == null ? null : Math.round(Number(rideRow.avg_wait_s)),
        viaTrustedDriver: n(rideRow?.via_trusted),
        viaNegotiation: n(rideRow?.via_negotiation),
      },
      money: money.map((m) => ({
        currency: String(m.currency),
        currencyMinorUnit: n(m.minor_unit),
        grossFareMinor: n(m.gross),
        commissionMinor: n(m.commission),
        promoCostMinor: n(m.promo),
        creditsUsedMinor: n(m.credits),
        averageFareMinor: n(m.avg_fare),
      })),
      people: {
        newPassengers: n(people?.new_passengers),
        driversApproved: n(people?.drivers_approved),
        activeDrivers: n(rideRow?.active_drivers),
        activePassengers: n(rideRow?.active_passengers),
      },
      safety: {
        sos: n(safety?.sos),
        reports: n(safety?.reports),
        pinLocks: n(safety?.pin_locks),
        averageDriverRating: rating?.avg == null ? null : Math.round(Number(rating.avg) * 100) / 100,
      },
      support: { opened: n(support?.opened), resolved: n(support?.resolved) },
      days: days.map((d) => ({ date: d.date!, requested: n(d.requested), completed: n(d.completed), cancelled: n(d.cancelled), noDrivers: n(d.no_drivers) })),
    };
  }

  /** One line per ride, without personal data (for regulators and spreadsheets). */
  async ridesCsv(admin: AdminPrincipal, q: ReportQuery): Promise<string> {
    const r = await this.range(admin, q);
    const rows = await this.db.execute<Record<string, string | number | null>>(sql`
      SELECT r.id, to_char(r.requested_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS requested_at,
        to_char(r.requested_at AT TIME ZONE ${r.tz}, 'YYYY-MM-DD HH24:MI') AS requested_local,
        c.name_i18n->>'en' AS city, vc.code AS category, r.status, r.cancelled_by, r.assigned_via,
        r.currency, r.agreed_fare_minor, r.cash_payable_minor, r.credits_applied_minor, r.promo_discount_minor,
        round(coalesce(nullif(r.actual_distance_m, 0), r.distance_m) / 1000.0, 2) AS distance_km,
        round(coalesce(r.actual_duration_s, r.duration_s) / 60.0, 1) AS duration_min
      FROM rides r JOIN cities c ON c.id = r.city_id JOIN vehicle_categories vc ON vc.id = r.vehicle_category_id
      WHERE r.requested_at >= ${r.from}::timestamptz AND r.requested_at < ${r.until}::timestamptz AND ${this.cityCond(sql`r.city_id`, r)}
      ORDER BY r.requested_at LIMIT ${CSV_LIMIT}`);
    const cols = ['id', 'requested_at', 'requested_local', 'city', 'category', 'status', 'cancelled_by', 'assigned_via', 'currency', 'agreed_fare_minor', 'cash_payable_minor', 'credits_applied_minor', 'promo_discount_minor', 'distance_km', 'duration_min'];
    return [cols.join(','), ...rows.map((row) => cols.map((c) => csvCell(row[c])).join(','))].join('\r\n') + '\r\n';
  }

  private async range(admin: AdminPrincipal, q: ReportQuery): Promise<Range> {
    const days = (Date.parse(`${q.to}T00:00:00Z`) - Date.parse(`${q.from}T00:00:00Z`)) / 86_400_000 + 1;
    if (!(days >= 1 && days <= MAX_DAYS)) {
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'invalid date range', { issues: [{ path: 'to', message: `1 to ${MAX_DAYS} days, from ≤ to` }] });
    }
    const s = scopeOf(admin);
    let cityIds: string[] | null = s.cities;
    if (!cityIds && s.countries) {
      cityIds = s.countries.length ? (await this.db.select({ id: cities.id }).from(cities).where(inArray(cities.countryId, s.countries))).map((c) => c.id) : [];
    }
    if (q.cityId) {
      if (cityIds && !cityIds.includes(q.cityId)) throw new AppError(ErrorCode.NOT_FOUND);
      cityIds = [q.cityId];
    }
    let countryIds = s.countries;
    if (q.cityId) {
      const [c] = await this.db.select({ countryId: cities.countryId }).from(cities).where(inArray(cities.id, [q.cityId]));
      if (!c) throw new AppError(ErrorCode.NOT_FOUND);
      countryIds = [c.countryId];
    }
    // Days follow the local calendar of the cities in the report, so a trip at 00:30 in
    // Luanda counts on that day. Cities in different zones fall back to UTC days.
    const zones = await this.db
      .selectDistinct({ tz: cities.timezone })
      .from(cities)
      .where(cityIds ? (cityIds.length ? inArray(cities.id, cityIds) : sql`false`) : undefined);
    const tz = zones.length === 1 ? zones[0]!.tz : 'UTC';
    const [b] = await this.db.execute<{ f: string; u: string }>(sql`
      SELECT to_char((${q.from}::date)::timestamp AT TIME ZONE ${tz} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS f,
             to_char((${q.to}::date + 1)::timestamp AT TIME ZONE ${tz} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS u`);
    return { from: b!.f, until: b!.u, cityIds, countryIds, tz };
  }

  private cityCond(col: SQL, r: Range): SQL {
    if (!r.cityIds) return sql`true`;
    return r.cityIds.length ? sql`${col} IN ${inList(r.cityIds)}` : sql`false`;
  }
}

function inList(ids: string[]): SQL {
  return sql`(${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`;
}

/** RFC 4180 cell; also neutralises spreadsheet formulas (=, +, -, @). */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
