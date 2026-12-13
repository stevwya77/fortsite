import { and, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import type { AuthProvider } from "./auth";
import { schema, type Db } from "./db";
import type { FileStorage } from "./storage";

const { users, documents, documentKind } = schema;

/**
 * Upload limits. Lambda function URLs cap request bodies at 6 MB (less after
 * encoding), so files stay under 4 MB until uploads go straight to S3.
 */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
export const ALLOWED_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/heic",
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AppDeps = {
  db: Db;
  storage: FileStorage;
  auth: AuthProvider;
};

type Env = { Variables: { authUserId: string } };

export function createApp({ db, storage, auth }: AppDeps) {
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

  /** Finds the signed-in student's row, creating it on first visit. */
  async function currentUser(authUserId: string) {
    const [created] = await db
      .insert(users)
      .values({ authUserId })
      .onConflictDoNothing({ target: users.authUserId })
      .returning();
    if (created) return created;
    const [existing] = await db.select().from(users).where(eq(users.authUserId, authUserId));
    if (!existing) throw new Error("User row missing after insert");
    return existing;
  }

  const userPrefix = (userId: string) => `users/${userId}/`;

  app.get("/me", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    return c.json({ user: { id: user.id, createdAt: user.createdAt } });
  });

  // Deletes everything the app holds about the student: files, database rows,
  // and the sign-in account itself.
  app.delete("/me", async (c) => {
    const authUserId = c.get("authUserId");
    const user = await currentUser(authUserId);
    await storage.deletePrefix(userPrefix(user.id));
    await db.delete(users).where(eq(users.id, user.id));
    await auth.deleteAccount(authUserId);
    return c.json({ deleted: true });
  });

  app.get("/documents", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const rows = await db
      .select()
      .from(documents)
      .where(eq(documents.ownerId, user.id))
      .orderBy(desc(documents.createdAt));
    return c.json({ documents: rows.map(publicDocument) });
  });

  app.post("/documents", async (c) => {
    const contentType = c.req.header("content-type") ?? "";
    if (!contentType.includes("multipart/form-data")) {
      return c.json({ error: "Send the file as multipart/form-data" }, 415);
    }

    const body = await c.req.parseBody();
    const file = body["file"];
    if (!(file instanceof File)) return c.json({ error: "File missing" }, 400);
    if (!ALLOWED_TYPES.has(file.type)) {
      return c.json({ error: "Upload a PDF or an image (PNG, JPEG, WebP, HEIC)" }, 415);
    }
    if (file.size > MAX_UPLOAD_BYTES) return c.json({ error: "File is larger than 4 MB" }, 413);

    const kind = String(body["kind"] ?? "exam");
    if (!(documentKind.enumValues as readonly string[]).includes(kind)) {
      return c.json({ error: "Unknown document kind" }, 400);
    }
    const yearText = String(body["year"] ?? "").trim();
    const year = yearText ? Number(yearText) : null;
    if (year !== null && (!Number.isInteger(year) || year < 1900 || year > 2100)) {
      return c.json({ error: "Year must be a four-digit year" }, 400);
    }
    const title = String(body["title"] ?? "").trim().slice(0, 200) || "Untitled";

    const user = await currentUser(c.get("authUserId"));
    const id = crypto.randomUUID();
    const fileKey = `${userPrefix(user.id)}documents/${id}`;

    await storage.put(fileKey, file);
    try {
      const [doc] = await db
        .insert(documents)
        .values({
          id,
          ownerId: user.id,
          kind: kind as Document["kind"],
          title,
          year,
          fileKey,
          contentType: file.type,
          sizeBytes: file.size,
        })
        .returning();
      return c.json({ document: publicDocument(doc!) }, 201);
    } catch (err) {
      await storage.delete(fileKey).catch(() => {});
      throw err;
    }
  });

  // Looks up a document only if the signed-in student owns it. Someone else's
  // document gets the same 404 as a missing one, so IDs reveal nothing.
  async function ownedDocument(authUserId: string, id: string) {
    if (!UUID.test(id)) return null;
    const user = await currentUser(authUserId);
    const [doc] = await db
      .select()
      .from(documents)
      .where(and(eq(documents.id, id), eq(documents.ownerId, user.id)));
    return doc ?? null;
  }

  app.get("/documents/:id", async (c) => {
    const doc = await ownedDocument(c.get("authUserId"), c.req.param("id"));
    if (!doc) return c.json({ error: "Not found" }, 404);
    const fileUrl = await storage.signedUrl(doc.fileKey);
    return c.json({ document: { ...publicDocument(doc), fileUrl } });
  });

  app.delete("/documents/:id", async (c) => {
    const doc = await ownedDocument(c.get("authUserId"), c.req.param("id"));
    if (!doc) return c.json({ error: "Not found" }, 404);
    await storage.delete(doc.fileKey);
    await db.delete(documents).where(eq(documents.id, doc.id));
    return c.json({ deleted: true });
  });

  app.notFound((c) => c.json({ error: "Not found" }, 404));
  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: "Something went wrong" }, 500);
  });

  return app;
}

type Document = schema.Document;

/** What the API sends back for a document: no storage key, no owner ID. */
function publicDocument(doc: Document) {
  return {
    id: doc.id,
    kind: doc.kind,
    title: doc.title,
    year: doc.year,
    contentType: doc.contentType,
    sizeBytes: doc.sizeBytes,
    createdAt: doc.createdAt,
  };
}
