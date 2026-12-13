import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { Db } from "./index";
import * as schema from "./schema";

export const migrationsFolder = join(import.meta.dir, "..", "..", "drizzle");

/**
 * An embedded Postgres (PGlite) for local dev and tests, so neither needs a
 * database server or AWS. Pass a directory to keep data between runs, or
 * nothing for an in-memory database.
 */
export async function createLocalDb(dataDir?: string): Promise<Db> {
  if (dataDir) mkdirSync(dataDir, { recursive: true });
  const client = new PGlite(dataDir);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder });
  return db as unknown as Db;
}
