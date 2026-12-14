// Local API: embedded Postgres (PGlite) and files on disk, no AWS needed.
// Sign-in still goes through Clerk, so set CLERK_SECRET_KEY in packages/api/.env
// (a free Clerk development instance works).
import { join } from "node:path";
import { createApp } from "./app";
import { createClerkAuth } from "./auth";
import { createLocalDb } from "./db/local";
import { createExtractor } from "./extract";
import { createLocalStorage } from "./storage";
import { createTutor } from "./tutor";

const secretKey = process.env.CLERK_SECRET_KEY;
if (!secretKey) {
  console.error("Missing CLERK_SECRET_KEY. Copy packages/api/.env.example to packages/api/.env and fill it in.");
  process.exit(1);
}

// Optional: without an AI key, everything works except splitting exams into
// questions and the AI tutor (step checks, hints, smaller problems).
// Claude is used if ANTHROPIC_API_KEY is set, otherwise Gemini's free tier if GEMINI_API_KEY is.
const aiKeys = { anthropic: process.env.ANTHROPIC_API_KEY, gemini: process.env.GEMINI_API_KEY };
const extractor = createExtractor(aiKeys);
if (!extractor) console.warn("No ANTHROPIC_API_KEY or GEMINI_API_KEY in packages/api/.env, so splitting exams and the AI tutor are off.");
else console.log(`Splitting exams with ${process.env.ANTHROPIC_API_KEY?.trim() ? "Claude" : "Gemini (free tier)"}`);

const port = Number(process.env.PORT ?? 3000);
const localDir = join(import.meta.dir, "..", ".local");
const app = createApp({
  db: await createLocalDb(join(localDir, "db")),
  storage: createLocalStorage(join(localDir, "uploads")),
  auth: createClerkAuth({ secretKey }),
  extractor,
  tutor: createTutor(aiKeys),
});

console.log(`Local API running at http://localhost:${port}`);
console.log(`Data saved under ${localDir}`);

Bun.serve({
  port,
  // Splitting an exam keeps a request open for minutes. Bun closes idle
  // connections after 10 seconds by default; 255 is its maximum.
  idleTimeout: 255,
  // Logs each request (never the token) so local sign-in problems are easy to trace.
  fetch: async (req) => {
    const res = await app.fetch(req);
    const auth = req.headers.get("authorization") ? "with token" : "no token";
    console.log(`${req.method} ${new URL(req.url).pathname} (${auth}) -> ${res.status}`);
    return res;
  },
});
