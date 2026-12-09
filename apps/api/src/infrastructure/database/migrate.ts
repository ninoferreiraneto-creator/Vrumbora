import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDatabase } from './database.module.js';

/** Works from both src/ (tsx) and dist/src/ (compiled): walks up to apps/api/db/migrations. */
function migrationsFolder(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  while (dir !== dirname(dir)) {
    const candidate = resolve(dir, 'db/migrations');
    if (existsSync(candidate)) return candidate;
    dir = dirname(dir);
  }
  throw new Error('db/migrations folder not found');
}

export async function runMigrations(url: string): Promise<void> {
  const { client, db } = createDatabase(url, 1);
  try {
    await migrate(db, { migrationsFolder: migrationsFolder() });
  } finally {
    await client.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  await runMigrations(url);
  console.log('Migrations applied.');
}
