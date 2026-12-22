// Local API: embedded Postgres (PGlite) and files on disk, no AWS needed.
// Sign-in goes through Clerk (set CLERK_SECRET_KEY in packages/api/.env; a free
// Clerk development instance works), or, offline, through the local dev
// sign-in with FORTSITE_DEV_AUTH=1 (src/dev-auth.ts).
import { join } from "node:path";
import { createKeyVault } from "./ai/key-vault";
import { checkKey, serverConnection } from "./ai/resolve";
import { studentAi } from "./ai/student-keys";
import { createApp } from "./app";
import { type AuthProvider, createClerkAuth } from "./auth";
import { createDevAuth, isLocalHost } from "./dev-auth";
import { createLocalDb } from "./db/local";
import { createLocalStorage } from "./storage";

// Offline sign-in: no Clerk, no network. Only ever here, never in the Lambda handler.
const devAuth = process.env.FORTSITE_DEV_AUTH === "1";
let auth: AuthProvider;
if (devAuth) {
  auth = createDevAuth();
  console.warn("Dev sign-in is on (FORTSITE_DEV_AUTH=1): no Clerk, local machine only.");
} else {
  const secretKey = process.env.CLERK_SECRET_KEY;
  if (!secretKey) {
    console.error(
      "Missing CLERK_SECRET_KEY. Copy packages/api/.env.example to packages/api/.env and fill it in, " +
        "or set FORTSITE_DEV_AUTH=1 to sign in locally without Clerk.",
    );
    process.exit(1);
  }
  auth = createClerkAuth({ secretKey });
}

// Optional: without an AI key, everything works except splitting exams into
// questions and the AI tutor (step checks, hints, smaller problems).
// Claude is used if ANTHROPIC_API_KEY is set, otherwise Gemini's free tier if GEMINI_API_KEY is.
const serverAi = serverConnection({ anthropic: process.env.ANTHROPIC_API_KEY, gemini: process.env.GEMINI_API_KEY });
if (!serverAi) console.warn("No ANTHROPIC_API_KEY or GEMINI_API_KEY in packages/api/.env, so splitting exams and the AI tutor are off.");
else console.log(`Splitting exams with ${serverAi.provider === "claude" ? "Claude" : "Gemini (free tier)"}`);

// Optional: without it, students can't add their own AI key in Settings.
const vault = createKeyVault(process.env.AI_KEY_SECRET);

const port = Number(process.env.PORT ?? 3000);
const localDir = join(import.meta.dir, "..", ".local");
const db = await createLocalDb(join(localDir, "db"));
const app = createApp({
  db,
  storage: createLocalStorage(join(localDir, "uploads")),
  auth,
  resolveAi: studentAi({ db, vault, server: serverAi }),
  aiKeys: { vault, checkKey, serverProvider: serverAi?.provider ?? null },
});

console.log(`Local API running at http://localhost:${port}`);
console.log(`Data saved under ${localDir}`);

Bun.serve({
  port,
  // With dev sign-in, anyone who can reach the API is signed in, so it listens
  // on this machine only and turns away requests addressed to any other host.
  hostname: devAuth ? "127.0.0.1" : undefined,
  // Splitting an exam keeps a request open for minutes. Bun closes idle
  // connections after 10 seconds by default; 255 is its maximum.
  idleTimeout: 255,
  // Logs each request (never the token) so local sign-in problems are easy to trace.
  fetch: async (req) => {
    if (devAuth && !isLocalHost(req.headers.get("host"))) {
      return Response.json({ error: "Dev sign-in only answers on localhost" }, { status: 403 });
    }
    const res = await app.fetch(req);
    const token = req.headers.get("authorization") ? "with token" : "no token";
    console.log(`${req.method} ${new URL(req.url).pathname} (${token}) -> ${res.status}`);
    return res;
  },
});
