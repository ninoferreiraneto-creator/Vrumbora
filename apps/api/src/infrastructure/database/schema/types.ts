import { customType, timestamp, uuid } from 'drizzle-orm/pg-core';
import { uuidv7 } from 'uuidv7';

/** PostGIS geography columns. Values are written/read as EWKT/WKB via SQL helpers. */
export const geographyPoint = customType<{ data: string; driverData: string }>({
  dataType: () => 'geography(Point,4326)',
});

export const geographyMultiPolygon = customType<{ data: string; driverData: string }>({
  dataType: () => 'geography(MultiPolygon,4326)',
});

/** Primary key: time-ordered UUIDv7 generated in the application. */
export const pk = () =>
  uuid('id')
    .primaryKey()
    .$defaultFn(() => uuidv7());

export const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
export const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

export const geographyLineString = customType<{ data: string; driverData: string }>({
  dataType: () => 'geography(LineString,4326)',
});
