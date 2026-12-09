#!/usr/bin/env node
// Creates apps/api/.env from .env.example with freshly generated local secrets.
// Refuses to overwrite an existing file.
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const target = resolve(root, 'apps/api/.env');
if (existsSync(target)) {
  console.error(`${target} already exists; delete it first if you want new secrets.`);
  process.exit(1);
}
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const b64 = (s) => Buffer.from(s).toString('base64');
const values = {
  JWT_PRIVATE_KEY_B64: b64(privateKey.export({ type: 'pkcs8', format: 'pem' })),
  JWT_PUBLIC_KEY_B64: b64(publicKey.export({ type: 'spki', format: 'pem' })),
  OTP_HMAC_SECRET: randomBytes(32).toString('base64url'),
  DATA_ENCRYPTION_KEY_B64: randomBytes(32).toString('base64'),
};
let env = readFileSync(resolve(root, '.env.example'), 'utf8');
for (const [k, v] of Object.entries(values)) env = env.replace(new RegExp(`^${k}=.*$`, 'm'), `${k}=${v}`);
writeFileSync(target, env, { mode: 0o600 });
console.log(`Wrote ${target}. Set ADMIN_SEED_EMAIL / ADMIN_SEED_PASSWORD before running db:seed.`);
