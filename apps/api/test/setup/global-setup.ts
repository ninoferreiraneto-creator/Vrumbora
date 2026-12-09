import { Redis } from 'ioredis';
import postgres from 'postgres';
import { runMigrations } from '../../src/infrastructure/database/migrate.js';
import { createDatabase } from '../../src/infrastructure/database/database.module.js';
import { seedReferenceData } from '../../src/infrastructure/database/seed.js';
import { TEST_DATABASE_URL, TEST_REDIS_URL } from './test-env.js';

/** Rebuilds the test database from migrations, exactly as production would be built. */
export default async function setup(): Promise<void> {
  const admin = postgres(TEST_DATABASE_URL, { max: 1, onnotice: () => undefined });
  await admin.unsafe('DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;');
  await admin.end();

  await runMigrations(TEST_DATABASE_URL);
  const { client, db } = createDatabase(TEST_DATABASE_URL, 1);
  await seedReferenceData(db);
  await client.end();

  const redis = new Redis(TEST_REDIS_URL);
  await redis.flushdb();
  await redis.quit();
}
