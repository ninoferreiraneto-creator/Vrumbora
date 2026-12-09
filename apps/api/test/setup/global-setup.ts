import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Redis } from 'ioredis';
import S3rver from 's3rver';
import type { TestProject } from 'vitest/node';
import postgres from 'postgres';
import { runMigrations } from '../../src/infrastructure/database/migrate.js';
import { createDatabase } from '../../src/infrastructure/database/database.module.js';
import { seedDevPricing, seedLaunchMarketKyc, seedReferenceData } from '../../src/infrastructure/database/seed.js';
import { TEST_DATABASE_URL, TEST_REDIS_URL } from './test-env.js';

/** Rebuilds the test database from migrations, exactly as production would be built. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const admin = postgres(TEST_DATABASE_URL, { max: 1, onnotice: () => undefined });
  await admin.unsafe('DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;');
  await admin.end();

  await runMigrations(TEST_DATABASE_URL);
  const { client, db } = createDatabase(TEST_DATABASE_URL, 1);
  await seedReferenceData(db);
  await seedLaunchMarketKyc(db);
  await seedDevPricing(db);
  await client.end();

  const redis = new Redis(TEST_REDIS_URL);
  await redis.flushdb();
  await redis.quit();

  // Local S3-compatible server for KYC uploads (in-process; no Docker image needed).
  const directory = mkdtempSync(join(tmpdir(), 'vrumbora-s3-'));
  const s3 = new S3rver({ port: 0, address: '127.0.0.1', silent: true, directory });
  const { port } = (await s3.run()) as { port: number };
  const endpoint = `http://127.0.0.1:${port}`;
  const client2 = new S3Client({
    endpoint,
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: { accessKeyId: 'S3RVER', secretAccessKey: 'S3RVER' },
  });
  await client2.send(new CreateBucketCommand({ Bucket: TEST_KYC_BUCKET }));
  client2.destroy();
  project.provide('s3Endpoint', endpoint);

  return async () => {
    await s3.close();
    rmSync(directory, { recursive: true, force: true });
  };
}

export const TEST_KYC_BUCKET = 'vrumbora-kyc-test';

declare module 'vitest' {
  export interface ProvidedContext {
    s3Endpoint: string;
  }
}
