import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { ENV, type Env } from '../../env/env.js';
import * as schema from './schema/index.js';

export type Database = PostgresJsDatabase<typeof schema>;
/** A transaction handle has the same query API as the database. */
export type DbOrTx = Database | Parameters<Parameters<Database['transaction']>[0]>[0];

export const DB = Symbol('DB');
const SQL_CLIENT = Symbol('SQL_CLIENT');

export function createDatabase(url: string, max = 10) {
  const client = postgres(url, { max, onnotice: () => undefined });
  return { client, db: drizzle(client, { schema, casing: 'snake_case' }) };
}

@Global()
@Module({
  providers: [
    {
      provide: SQL_CLIENT,
      inject: [ENV],
      useFactory: (env: Env) => createDatabase(env.DATABASE_URL),
    },
    {
      provide: DB,
      inject: [SQL_CLIENT],
      useFactory: (c: ReturnType<typeof createDatabase>) => c.db,
    },
  ],
  exports: [DB],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(SQL_CLIENT) private readonly conn: ReturnType<typeof createDatabase>) {}

  async onApplicationShutdown(): Promise<void> {
    await this.conn.client.end({ timeout: 5 });
  }
}
