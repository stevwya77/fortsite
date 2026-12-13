import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export { schema };

/** Any Drizzle Postgres database with our schema (Neon in AWS, PGlite locally). */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * Connects to Postgres over a connection string, such as Neon's pooled URL.
 * One connection per Lambda instance; prepared statements are off because
 * Neon's pooler (PgBouncer) does not support them.
 */
export function createPostgresDb(url: string): Db {
  const client = postgres(url, { max: 1, prepare: false, ssl: "require" });
  return drizzle(client, { schema });
}
