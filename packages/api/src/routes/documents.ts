import { desc, eq, inArray } from "drizzle-orm";
import type { Hono } from "hono";
import { z } from "zod";
import { schema, type Db } from "../db";
import { readJson, type CurrentUser, type Env } from "../http";
import { deletePhotos, photoKeys } from "../practice/photos";
import { ownedCourse, ownedDocument, publicDocument } from "../queries";
import { userPrefix, type FileStorage } from "../storage";

// Uploaded files: exams, practice exams, syllabi and rubrics.

const { documents, documentKind, questions, steps, stepSkills } = schema;

/**
 * Upload limits. Lambda function URLs cap request bodies at 6 MB (less after
 * encoding), so files stay under 4 MB until uploads go straight to S3.
 */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const ALLOWED_TYPES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/heic",
]);

type Document = schema.Document;

type Deps = { db: Db; storage: FileStorage; currentUser: CurrentUser };

export function documentRoutes(app: Hono<Env>, { db, storage, currentUser }: Deps) {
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
    if (year !== null && !validYear(year)) {
      return c.json({ error: "Year must be a four-digit year" }, 400);
    }
    const seasonText = String(body["season"] ?? "").trim();
    if (seasonText && !isSeason(seasonText)) return c.json({ error: "Unknown term season" }, 400);
    const season = seasonText ? (seasonText as Season) : null;
    const title = String(body["title"] ?? "").trim().slice(0, 200) || "Untitled";

    const user = await currentUser(c.get("authUserId"));
    const courseIdText = String(body["courseId"] ?? "").trim();
    const course = courseIdText ? await ownedCourse(db, user.id, courseIdText) : null;
    if (courseIdText && !course) return c.json({ error: "Course not found" }, 404);
    const id = crypto.randomUUID();
    const fileKey = `${userPrefix(user.id)}documents/${id}`;

    await storage.put(fileKey, file);
    try {
      const [doc] = await db
        .insert(documents)
        .values({
          id,
          ownerId: user.id,
          courseId: course?.id ?? null,
          kind: kind as Document["kind"],
          title,
          season,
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

  app.get("/documents/:id", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const doc = await ownedDocument(db, user.id, c.req.param("id"));
    if (!doc) return c.json({ error: "Not found" }, 404);
    const fileUrl = await storage.signedUrl(doc.fileKey);
    return c.json({ document: { ...publicDocument(doc), fileUrl } });
  });

  app.delete("/documents/:id", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const doc = await ownedDocument(db, user.id, c.req.param("id"));
    if (!doc) return c.json({ error: "Not found" }, 404);
    const docQuestions = await db.select({ id: questions.id }).from(questions).where(eq(questions.documentId, doc.id));
    const photos = await photoKeys(db, { questionIds: docQuestions.map((q) => q.id) });
    await storage.delete(doc.fileKey);
    await db.delete(documents).where(eq(documents.id, doc.id));
    await deletePhotos(storage, photos);
    return c.json({ deleted: true });
  });

  app.patch("/documents/:id", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const doc = await ownedDocument(db, user.id, c.req.param("id"));
    if (!doc) return c.json({ error: "Not found" }, 404);
    const input = await readJson(c, DocumentPatch);
    if (!input.ok) return input.response;
    const changes: Partial<Document> = {};
    if (input.data.title !== undefined) changes.title = input.data.title.trim().slice(0, 200) || "Untitled";
    if (input.data.season !== undefined) changes.season = input.data.season;
    if (input.data.year !== undefined) changes.year = input.data.year;
    if (input.data.courseId !== undefined) {
      if (input.data.courseId === null) changes.courseId = null;
      else {
        const course = await ownedCourse(db, doc.ownerId, input.data.courseId);
        if (!course) return c.json({ error: "Course not found" }, 404);
        changes.courseId = course.id;
      }
    }
    const movedCourse = changes.courseId !== undefined && changes.courseId !== doc.courseId;
    const updated = await db.transaction(async (tx) => {
      // Skill tags belong to the old course, so they come off when a document moves.
      if (movedCourse) {
        await tx.delete(stepSkills).where(
          inArray(
            stepSkills.stepId,
            tx
              .select({ id: steps.id })
              .from(steps)
              .innerJoin(questions, eq(questions.id, steps.questionId))
              .where(eq(questions.documentId, doc.id)),
          ),
        );
      }
      const [row] = Object.keys(changes).length
        ? await tx.update(documents).set(changes).where(eq(documents.id, doc.id)).returning()
        : [doc];
      return row;
    });
    return c.json({ document: publicDocument(updated!) });
  });
}

type Season = (typeof schema.termSeason.enumValues)[number];
const isSeason = (value: string): value is Season => (schema.termSeason.enumValues as readonly string[]).includes(value);
const validYear = (year: number) => Number.isInteger(year) && year >= 1900 && year <= 2100;

// Text limits keep a single row from growing without bound.
const DocumentPatch = z.object({
  title: z.string().max(200).optional(),
  season: z.enum(schema.termSeason.enumValues).nullable().optional(),
  year: z.number().int().min(1900).max(2100).nullable().optional(),
  courseId: z.string().nullable().optional(),
});
