import { Hono } from "hono";
import type { AuthProvider } from "./auth";
import type { Db } from "./db";
import type { QuestionExtractor } from "./extract";
import { describeError, type Env } from "./http";
import { planRoutes } from "./routes/plan";
import { practiceRoutes } from "./practice/routes";
import { progressRoutes } from "./routes/progress";
import { findOrCreateUser } from "./queries";
import { courseRoutes } from "./routes/courses";
import { documentRoutes } from "./routes/documents";
import { extractionRoutes } from "./routes/extraction";
import { homeRoutes } from "./routes/home";
import { questionRoutes } from "./routes/questions";
import { skillRoutes } from "./routes/skills";
import { userRoutes } from "./routes/users";
import type { FileStorage } from "./storage";
import { TutorError, type Tutor } from "./tutor";

export type AppDeps = {
  db: Db;
  storage: FileStorage;
  auth: AuthProvider;
  /** The AI that splits exams into questions. Null when no API key is set. */
  extractor?: QuestionExtractor | null;
  /** The AI that checks practice work and gives hints. Null when no API key is set. */
  tutor?: Tutor | null;
};

export function createApp({ db, storage, auth, extractor = null, tutor = null }: AppDeps) {
  const app = new Hono<Env>();

  // The only route that works without signing in.
  app.get("/health", (c) => c.json({ status: "ok" }));

  // Every other route requires a valid sign-in token. Registered after
  // /health, so this runs for everything else, including unknown paths.
  app.use("*", async (c, next) => {
    const header = c.req.header("authorization") ?? "";
    const match = /^Bearer (.+)$/i.exec(header);
    const authUserId = match?.[1]
      ? await auth.verify(match[1]).catch((err) => {
          console.warn("Sign-in check failed:", err instanceof Error ? err.message : err);
          return null;
        })
      : null;
    if (!authUserId) {
      if (!match?.[1]) console.warn(`Sign-in missing: ${c.req.method} ${c.req.path} had no Bearer token`);
      return c.json({ error: "Sign in required" }, 401);
    }
    c.set("authUserId", authUserId);
    await next();
  });

  const currentUser = (authUserId: string) => findOrCreateUser(db, authUserId);

  userRoutes(app, { db, storage, auth, currentUser });
  documentRoutes(app, { db, storage, currentUser });
  extractionRoutes(app, { db, storage, extractor, currentUser });
  courseRoutes(app, { db, currentUser });
  skillRoutes(app, { db, currentUser });
  questionRoutes(app, { db, storage, currentUser });
  practiceRoutes(app, { db, storage, tutor, currentUser });
  progressRoutes(app, { db, currentUser });
  homeRoutes(app, { db, tutor, currentUser });
  planRoutes(app, { db, currentUser });

  app.notFound((c) => c.json({ error: "Not found" }, 404));
  app.onError((err, c) => {
    // The AI tutor's failures carry a message meant for the student.
    if (err instanceof TutorError) return c.json({ error: err.message }, 502);
    console.error(`${c.req.method} ${c.req.path} failed: ${describeError(err)}`);
    return c.json({ error: "Something went wrong" }, 500);
  });

  return app;
}
