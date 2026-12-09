/**
 * Local S3-compatible server for development (KYC uploads), so no cloud account or Docker
 * image is needed. Files persist in apps/api/.s3-data (gitignored).
 * Uses s3rver's fixed local credentials S3RVER / S3RVER (see .env.example).
 *
 *   pnpm --filter @vrumbora/api dev:s3
 */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import S3rver from 's3rver';

const port = Number(process.env.S3_DEV_PORT ?? 9000);
const bucket = process.env.S3_BUCKET_KYC ?? 'vrumbora-kyc';
const directory = resolve(import.meta.dirname, '..', '.s3-data');
mkdirSync(directory, { recursive: true });

const server = new S3rver({
  port,
  address: '0.0.0.0', // reachable from a phone on the same Wi-Fi (set S3_PUBLIC_ENDPOINT)
  silent: false,
  directory,
  configureBuckets: [{ name: bucket }],
});
await server.run();
console.log(`Local S3 listening on http://localhost:${port} (bucket "${bucket}")`);
