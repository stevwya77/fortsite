// Applies migrations in ./drizzle to the database in DATABASE_URL.
// Against a deployed stage: bun run db:migrate:sst (reads the DatabaseUrl secret).
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { migrationsFolder } from "./local";

const url = process.env.DATABASE_URL ?? (await sstDatabaseUrl());
if (!url) {
  console.error("Set DATABASE_URL, or run through `sst shell` so the DatabaseUrl secret is available.");
  process.exit(1);
}

const client = postgres(url, { max: 1, ssl: "require" });
await migrate(drizzle(client), { migrationsFolder });
await client.end();
console.log("Migrations applied.");

async function sstDatabaseUrl() {
  try {
    const { Resource } = await import("sst");
    return (Resource as any).DatabaseUrl?.value as string | undefined;
  } catch {
    return undefined;
  }
}
