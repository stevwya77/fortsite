// Local API: embedded Postgres (PGlite) and files on disk, no AWS needed.
// Sign-in still goes through Clerk, so set CLERK_SECRET_KEY in packages/api/.env
// (a free Clerk development instance works).
import { join } from "node:path";
import { createApp } from "./app";
import { createClerkAuth } from "./auth";
import { createLocalDb } from "./db/local";
import { createClaudeExtractor } from "./extract";
import { createLocalStorage } from "./storage";

const secretKey = process.env.CLERK_SECRET_KEY;
if (!secretKey) {
  console.error("Missing CLERK_SECRET_KEY. Copy packages/api/.env.example to packages/api/.env and fill it in.");
  process.exit(1);
}

// Optional: without it, everything works except splitting exams into questions.
const anthropicKey = process.env.ANTHROPIC_API_KEY?.trim();
if (!anthropicKey) console.warn("No ANTHROPIC_API_KEY in packages/api/.env, so splitting exams is turned off.");

const port = Number(process.env.PORT ?? 3000);
const localDir = join(import.meta.dir, "..", ".local");
const app = createApp({
  db: await createLocalDb(join(localDir, "db")),
  storage: createLocalStorage(join(localDir, "uploads")),
  auth: createClerkAuth({ secretKey }),
  extractor: anthropicKey ? createClaudeExtractor(anthropicKey) : null,
});

console.log(`Local API running at http://localhost:${port}`);
console.log(`Data saved under ${localDir}`);

Bun.serve({
  port,
  // Logs each request (never the token) so local sign-in problems are easy to trace.
  fetch: async (req) => {
    const res = await app.fetch(req);
    const auth = req.headers.get("authorization") ? "with token" : "no token";
    console.log(`${req.method} ${new URL(req.url).pathname} (${auth}) -> ${res.status}`);
    return res;
  },
});
