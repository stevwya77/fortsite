import { and, asc, desc, eq, inArray, lt, ne, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { AuthProvider } from "./auth";
import { schema, type Db } from "./db";
import { CourseDocError } from "./course-docs";
import { EXTRACTABLE_TYPES, ExtractionError, labelNumber, type ExtractedExam, type QuestionExtractor } from "./extract";
import { answerKeyError, type AnswerKind } from "./automata";
import { readJson, UUID, type Env } from "./http";
import { deletePhotos, photoKeys, practiceRoutes } from "./practice";
import { planRoutes, saveRubric, saveSyllabus } from "./plan";
import { progressRoutes } from "./progress";
import {
  courseSkills as loadCourseSkills,
  groupBy,
  insertSteps,
  ownedCourse as loadOwnedCourse,
  type StepLine,
} from "./queries";
import { STARTER_GRAPHS } from "./starter-skills";
import type { FileStorage } from "./storage";
import type { Tutor } from "./tutor";

const { users, documents, documentKind, courses, skills, skillPrerequisites, questions, steps, stepSkills } =
  schema;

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

/** An extraction still "running" after this long is treated as crashed and can be restarted. */
const EXTRACTION_STALE_MS = 12 * 60 * 1000;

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

  /**
   * Finds the signed-in student's row, creating it on first visit. Every
   * request needs it, so it looks first and writes only when the row is missing.
   */
  async function currentUser(authUserId: string) {
    const find = async () => (await db.select().from(users).where(eq(users.authUserId, authUserId)))[0];
    const existing = await find();
    if (existing) return existing;
    const [created] = await db
      .insert(users)
      .values({ authUserId })
      .onConflictDoNothing({ target: users.authUserId })
      .returning();
    // No row back means a request running at the same moment created it.
    const user = created ?? (await find());
    if (!user) throw new Error("User row missing after insert");
    return user;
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
    if (year !== null && !validYear(year)) {
      return c.json({ error: "Year must be a four-digit year" }, 400);
    }
    const seasonText = String(body["season"] ?? "").trim();
    if (seasonText && !isSeason(seasonText)) return c.json({ error: "Unknown term season" }, 400);
    const season = seasonText ? (seasonText as Season) : null;
    const title = String(body["title"] ?? "").trim().slice(0, 200) || "Untitled";

    const user = await currentUser(c.get("authUserId"));
    const courseIdText = String(body["courseId"] ?? "").trim();
    const course = courseIdText ? await ownedCourse(user.id, courseIdText) : null;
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
    const docQuestions = await db.select({ id: questions.id }).from(questions).where(eq(questions.documentId, doc.id));
    const photos = await photoKeys(db, { questionIds: docQuestions.map((q) => q.id) });
    await storage.delete(doc.fileKey);
    await db.delete(documents).where(eq(documents.id, doc.id));
    await deletePhotos(storage, photos);
    return c.json({ deleted: true });
  });

  app.patch("/documents/:id", async (c) => {
    const doc = await ownedDocument(c.get("authUserId"), c.req.param("id"));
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
        const course = await ownedCourse(doc.ownerId, input.data.courseId);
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

  // ---------------------------------------------------------------------------
  // Courses and skills. A course and its skill graph belong to one student.

  const ownedCourse = (userId: string, id: string) => loadOwnedCourse(db, userId, id);
  const courseSkills = (courseId: string) => loadCourseSkills(db, courseId);

  async function ownedSkill(userId: string, id: string) {
    if (!UUID.test(id)) return null;
    const [row] = await db
      .select({ skill: skills })
      .from(skills)
      .innerJoin(courses, eq(courses.id, skills.courseId))
      .where(and(eq(skills.id, id), eq(courses.ownerId, userId)));
    return row?.skill ?? null;
  }

  app.get("/courses", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const rows = await db
      .select()
      .from(courses)
      .where(eq(courses.ownerId, user.id))
      .orderBy(asc(courses.createdAt));
    return c.json({ courses: rows.map(publicCourse), starters: starterList() });
  });

  app.post("/courses", async (c) => {
    const input = await readJson(c, CourseInput);
    if (!input.ok) return input.response;
    const starter = input.data.starter ? STARTER_GRAPHS[input.data.starter] : undefined;
    if (input.data.starter && !starter) return c.json({ error: "Unknown starter skill graph" }, 400);
    const user = await currentUser(c.get("authUserId"));

    const course = await db.transaction(async (tx) => {
      const [course] = await tx
        .insert(courses)
        .values({ ownerId: user.id, name: input.data.name.trim() })
        .returning();
      if (starter) {
        const created = await tx
          .insert(skills)
          .values(
            starter.skills.map((s) => ({
              courseId: course!.id,
              name: s.name,
              description: s.description,
              layer: s.layer,
              unit: s.unit,
              source: "starter",
            })),
          )
          .returning();
        const idByName = new Map(created.map((s) => [s.name, s.id]));
        const pairs = starter.skills.flatMap((s) =>
          s.requires.map((r) => ({ skillId: idByName.get(s.name)!, requiresSkillId: idByName.get(r)! })),
        );
        if (pairs.length) await tx.insert(skillPrerequisites).values(pairs);
      }
      return course!;
    });
    return c.json({ course: publicCourse(course) }, 201);
  });

  app.get("/courses/:id", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const course = await ownedCourse(user.id, c.req.param("id"));
    if (!course) return c.json({ error: "Not found" }, 404);
    return c.json({ course: publicCourse(course), skills: await courseSkills(course.id) });
  });

  app.delete("/courses/:id", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const course = await ownedCourse(user.id, c.req.param("id"));
    if (!course) return c.json({ error: "Not found" }, 404);
    // Documents stay (moved out of the course); questions keep their text but
    // lose skill tags, since the skills belonged to the course.
    await db.delete(courses).where(eq(courses.id, course.id));
    return c.json({ deleted: true });
  });

  /** Checks that every required skill is in the course and not the skill itself. */
  async function validRequires(courseId: string, requires: string[], selfId?: string) {
    const unique = [...new Set(requires)];
    if (selfId && unique.includes(selfId)) return null;
    if (!unique.every((id) => UUID.test(id))) return null;
    if (!unique.length) return unique;
    const found = await db
      .select({ id: skills.id })
      .from(skills)
      .where(and(eq(skills.courseId, courseId), inArray(skills.id, unique)));
    return found.length === unique.length ? unique : null;
  }

  app.post("/courses/:id/skills", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const course = await ownedCourse(user.id, c.req.param("id"));
    if (!course) return c.json({ error: "Not found" }, 404);
    const input = await readJson(c, SkillInput);
    if (!input.ok) return input.response;
    const requires = await validRequires(course.id, input.data.requires ?? []);
    if (!requires) return c.json({ error: "Required skills must be other skills in this course" }, 400);

    const [skill] = await db
      .insert(skills)
      .values({
        courseId: course.id,
        name: input.data.name.trim(),
        description: input.data.description?.trim() ?? "",
        layer: input.data.layer ?? 1,
        unit: input.data.unit?.trim() ?? "",
        source: "student",
      })
      .onConflictDoNothing()
      .returning();
    if (!skill) return c.json({ error: "This course already has a skill with that name" }, 409);
    if (requires.length) {
      await db.insert(skillPrerequisites).values(requires.map((r) => ({ skillId: skill.id, requiresSkillId: r })));
    }
    return c.json({ skill: { ...publicSkill(skill), requires } }, 201);
  });

  app.patch("/skills/:id", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const skill = await ownedSkill(user.id, c.req.param("id"));
    if (!skill) return c.json({ error: "Not found" }, 404);
    const input = await readJson(c, SkillInput.partial());
    if (!input.ok) return input.response;
    const requires = input.data.requires
      ? await validRequires(skill.courseId, input.data.requires, skill.id)
      : undefined;
    if (requires === null) return c.json({ error: "Required skills must be other skills in this course" }, 400);

    const changes: Partial<schema.Skill> = {};
    if (input.data.name !== undefined) changes.name = input.data.name.trim();
    if (input.data.description !== undefined) changes.description = input.data.description.trim();
    if (input.data.layer !== undefined) changes.layer = input.data.layer;
    if (input.data.unit !== undefined) changes.unit = input.data.unit.trim();
    try {
      await db.transaction(async (tx) => {
        if (Object.keys(changes).length) await tx.update(skills).set(changes).where(eq(skills.id, skill.id));
        if (requires) {
          await tx.delete(skillPrerequisites).where(eq(skillPrerequisites.skillId, skill.id));
          if (requires.length) {
            await tx
              .insert(skillPrerequisites)
              .values(requires.map((r) => ({ skillId: skill.id, requiresSkillId: r })));
          }
        }
      });
    } catch (err) {
      if (isUniqueViolation(err)) return c.json({ error: "This course already has a skill with that name" }, 409);
      throw err;
    }
    const updated = (await courseSkills(skill.courseId)).find((s) => s.id === skill.id);
    return c.json({ skill: updated });
  });

  app.delete("/skills/:id", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const skill = await ownedSkill(user.id, c.req.param("id"));
    if (!skill) return c.json({ error: "Not found" }, 404);
    await db.delete(skills).where(eq(skills.id, skill.id));
    return c.json({ deleted: true });
  });

  // ---------------------------------------------------------------------------
  // Splitting a document into questions with the AI.

  app.post("/documents/:id/extract", async (c) => {
    const doc = await ownedDocument(c.get("authUserId"), c.req.param("id"));
    if (!doc) return c.json({ error: "Not found" }, 404);
    if (!extractor) return c.json({ error: "The AI isn't set up on this server (no AI key)" }, 503);
    if (!doc.courseId) return c.json({ error: "Choose a course for this document first" }, 400);
    if (!EXTRACTABLE_TYPES.has(doc.contentType)) {
      return c.json({ error: "This file type can't be read yet. Upload a PDF, PNG, JPEG or WebP." }, 415);
    }
    const course = await ownedCourse(doc.ownerId, doc.courseId);
    if (!course) return c.json({ error: "Course not found" }, 404);

    // Claim the document, unless an extraction is already running. One that
    // has been "running" for too long probably crashed, so it can be restarted.
    const staleBefore = new Date(Date.now() - EXTRACTION_STALE_MS);
    const [claimed] = await db
      .update(documents)
      .set({ extractionStatus: "running", extractionError: null, extractionStartedAt: new Date() })
      .where(
        and(
          eq(documents.id, doc.id),
          or(ne(documents.extractionStatus, "running"), lt(documents.extractionStartedAt, staleBefore)),
        ),
      )
      .returning();
    if (!claimed) return c.json({ error: "This document is already being split" }, 409);

    // An earlier run that stopped partway is picked up where it left off;
    // otherwise this run replaces the earlier drafts.
    const resume = doc.extractionStatus === "failed";
    const existingExam = await db
      .select({ label: questions.label })
      .from(questions)
      .where(and(eq(questions.documentId, doc.id), eq(questions.origin, "exam")));
    const skipNumbers = resume
      ? [...new Set(existingExam.map((q) => labelNumber(q.label)).filter((n): n is number => n != null))]
      : [];

    // The request waits for the AI (up to several minutes). The browser
    // doesn't need to: it polls GET /documents for the status, and sees
    // questions appear as each batch is saved.
    let saved = 0;
    try {
      const existingSkills = await courseSkills(course.id);
      const bytes = await storage.get(doc.fileKey);
      if (doc.kind === "syllabus" || doc.kind === "rubric") {
        // A syllabus or rubric isn't split into questions: the AI reads the
        // course's weeks and exams, or the exam's points per skill (plan.ts).
        const input = {
          file: { bytes, contentType: doc.contentType },
          courseName: course.name,
          existingSkills,
          term: [doc.season, doc.year].filter(Boolean).join(" ") || null,
        };
        if (doc.kind === "syllabus") await saveSyllabus(db, course.id, await extractor.readSyllabus(input));
        else await saveRubric(db, doc.id, course.id, await extractor.readRubric(input));
      } else await extractor.extract(
        { file: { bytes, contentType: doc.contentType }, kind: doc.kind, courseName: course.name, existingSkills, skipNumbers },
        async (part) => {
          const result = await saveExtraction(doc, course.id, part, { replaceDrafts: !resume && saved === 0 });
          if (!result) throw new DocumentGone();
          await deletePhotos(storage, result.photos);
          saved++;
        },
      );
      const [done] = await db
        .update(documents)
        .set({ extractionStatus: "done", extractionError: null })
        .where(eq(documents.id, doc.id))
        .returning();
      if (!done) return c.json({ error: "This document was deleted while it was being split" }, 404);
      return c.json({ document: publicDocument(done) });
    } catch (err) {
      if (err instanceof DocumentGone) return c.json({ error: "This document was deleted while it was being split" }, 404);
      const safe = err instanceof ExtractionError || err instanceof CourseDocError;
      let message = safe ? err.message : "Something went wrong while reading this document";
      if (!safe) console.error(`Extraction failed: ${describeError(err)}`);
      // A run that saved some batches is "failed" so the next run finishes the
      // rest. One that saved nothing leaves earlier finished drafts as they were.
      const status = saved === 0 && doc.extractionStatus === "done" ? "done" : "failed";
      if (saved > 0) message += " The questions split so far are saved. Use Split again to finish the rest.";
      const [failed] = await db
        .update(documents)
        .set({ extractionStatus: status, extractionError: message })
        .where(eq(documents.id, doc.id))
        .returning();
      if (!failed) return c.json({ error: "This document was deleted while it was being split" }, 404);
      return c.json({ document: publicDocument(failed), error: message }, 502);
    }
  });

  /**
   * Saves one batch of the AI's questions as drafts. With `replaceDrafts`
   * (the first batch of a fresh run) it first removes the document's earlier
   * drafts. It never touches reviewed questions, and skips any question whose
   * label is already there.
   */
  async function saveExtraction(
    doc: Document,
    courseId: string,
    result: ExtractedExam,
    { replaceDrafts }: { replaceDrafts: boolean },
  ) {
    return db.transaction(async (tx) => {
      // The student may have deleted the document while the AI was working.
      // Locking its row means it can't be deleted halfway through saving either.
      const [stillThere] = await tx
        .select({ id: documents.id })
        .from(documents)
        .where(eq(documents.id, doc.id))
        .for("update");
      if (!stillThere) return null;

      let photos: string[] = [];
      if (replaceDrafts) {
        // AI-written practice problems stay; they aren't from this file's text.
        const replaced = and(eq(questions.documentId, doc.id), eq(questions.status, "draft"), eq(questions.origin, "exam"));
        const drafts = await tx.select({ id: questions.id }).from(questions).where(replaced);
        photos = await photoKeys(tx, { questionIds: drafts.map((q) => q.id) });
        await tx.delete(questions).where(replaced);
      }
      const kept = await tx
        .select({ label: questions.label, position: questions.position, origin: questions.origin })
        .from(questions)
        .where(eq(questions.documentId, doc.id));
      const keptLabels = new Set(kept.filter((q) => q.origin === "exam").map((q) => normalize(q.label)));
      let position = kept.reduce((max, q) => Math.max(max, q.position), -1) + 1;
      // Skills by lowercase name, creating any the AI proposed.
      const existing = await tx.select().from(skills).where(eq(skills.courseId, courseId));
      const idByName = new Map(existing.map((s) => [normalize(s.name), s.id]));
      const skillId = async (name: string, layer = 1, description = "", unit = "") => {
        const key = normalize(name);
        if (!key) return null;
        const known = idByName.get(key);
        if (known) return known;
        const [created] = await tx
          .insert(skills)
          .values({
            courseId,
            name: name.trim().slice(0, 120),
            description,
            layer: clampLayer(layer),
            unit: unit.trim().slice(0, 80),
            source: "ai",
          })
          .onConflictDoNothing()
          .returning();
        if (!created) return null;
        idByName.set(key, created.id);
        return created.id;
      };

      const newSkillIds = new Map<string, string>();
      for (const s of result.newSkills) {
        const id = await skillId(s.name, s.layer, s.description.trim(), s.unit);
        if (id) newSkillIds.set(s.name, id);
      }
      for (const s of result.newSkills) {
        const id = newSkillIds.get(s.name);
        if (!id) continue;
        for (const r of s.requires) {
          const requiredId = idByName.get(normalize(r));
          if (requiredId && requiredId !== id) {
            await tx.insert(skillPrerequisites).values({ skillId: id, requiresSkillId: requiredId }).onConflictDoNothing();
          }
        }
      }

      // Builds every new question and its lines first, then saves them in
      // three queries (questions, steps, skill tags) instead of one per row.
      const newQuestions: (typeof questions.$inferInsert & { id: string })[] = [];
      const newSteps: { questionId: string; lines: StepLine[] }[] = [];
      for (const q of result.questions) {
        if (keptLabels.has(normalize(q.label))) continue;
        keptLabels.add(normalize(q.label));
        const id = crypto.randomUUID();
        const at = position++;
        newQuestions.push({
          id,
          ownerId: doc.ownerId,
          documentId: doc.id,
          position: at,
          label: q.label.trim().slice(0, 40) || String(at + 1),
          prompt: q.prompt,
          points: q.points,
          topic: q.topic?.trim() || null,
          ...exactAnswer(q.exactAnswer),
        });
        const lines: StepLine[] = [];
        for (const s of q.steps) {
          const ids = new Set<string>();
          for (const name of s.skills) {
            const skill = await skillId(name);
            if (skill) ids.add(skill);
          }
          lines.push({ outline: s.outline, work: s.work, isDecoy: false, skillIds: ids });
        }
        for (const d of q.decoys) lines.push({ outline: d, work: "", isDecoy: true, skillIds: [] });
        newSteps.push({ questionId: id, lines });
      }
      if (newQuestions.length) await tx.insert(questions).values(newQuestions);
      await insertSteps(tx, newSteps);
      return { photos };
    });
  }

  // ---------------------------------------------------------------------------
  // Questions. Each belongs to one student (ownerId) and one of their documents.

  async function ownedQuestion(userId: string, id: string) {
    if (!UUID.test(id)) return null;
    const [question] = await db
      .select()
      .from(questions)
      .where(and(eq(questions.id, id), eq(questions.ownerId, userId)));
    return question ?? null;
  }

  /** Questions with their steps and each step's skill IDs, in order. */
  async function withSteps(rows: schema.Question[]) {
    if (!rows.length) return [];
    const stepRows = await db
      .select()
      .from(steps)
      .where(inArray(steps.questionId, rows.map((q) => q.id)))
      .orderBy(asc(steps.position));
    const tags = stepRows.length
      ? await db
          .select()
          .from(stepSkills)
          .where(inArray(stepSkills.stepId, stepRows.map((s) => s.id)))
      : [];
    const stepsByQuestion = groupBy(stepRows, (s) => s.questionId);
    const tagsByStep = groupBy(tags, (t) => t.stepId);
    return rows.map((q) => ({
      ...publicQuestion(q),
      steps: (stepsByQuestion.get(q.id) ?? []).map((s) => ({
        id: s.id,
        isDecoy: s.isDecoy,
        outline: s.outline,
        work: s.work,
        skillIds: (tagsByStep.get(s.id) ?? []).map((t) => t.skillId),
      })),
    }));
  }

  app.get("/documents/:id/questions", async (c) => {
    const doc = await ownedDocument(c.get("authUserId"), c.req.param("id"));
    if (!doc) return c.json({ error: "Not found" }, 404);
    const rows = await db
      .select()
      .from(questions)
      .where(and(eq(questions.documentId, doc.id), eq(questions.ownerId, doc.ownerId)))
      .orderBy(asc(questions.position));
    return c.json({ document: publicDocument(doc), questions: await withSteps(rows) });
  });

  // The bank for one course, optionally only questions that use one skill.
  app.get("/courses/:id/questions", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const course = await ownedCourse(user.id, c.req.param("id"));
    if (!course) return c.json({ error: "Not found" }, 404);
    const skillFilter = c.req.query("skillId");
    if (skillFilter && !UUID.test(skillFilter)) return c.json({ questions: [] });

    const conditions = [eq(questions.ownerId, user.id), eq(documents.courseId, course.id)];
    if (skillFilter) {
      conditions.push(
        sql`exists (select 1 from ${steps} join ${stepSkills} on ${stepSkills.stepId} = ${steps.id}
                    where ${steps.questionId} = ${questions.id} and ${stepSkills.skillId} = ${skillFilter})`,
      );
    }
    const rows = await db
      .select({ question: questions })
      .from(questions)
      .innerJoin(documents, eq(documents.id, questions.documentId))
      .where(and(...conditions))
      .orderBy(
        sql`${documents.year} desc nulls last`,
        sql`${documents.season} desc nulls last`,
        asc(documents.createdAt),
        asc(questions.position),
      );
    return c.json({ questions: await withSteps(rows.map((r) => r.question)) });
  });

  app.get("/questions/:id", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const question = await ownedQuestion(user.id, c.req.param("id"));
    if (!question) return c.json({ error: "Not found" }, 404);
    const [full] = await withSteps([question]);
    return c.json({ question: full });
  });

  // Saves a reviewed or corrected question: its fields and all of its steps.
  app.put("/questions/:id", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const question = await ownedQuestion(user.id, c.req.param("id"));
    if (!question) return c.json({ error: "Not found" }, 404);
    const input = await readJson(c, QuestionInput);
    if (!input.ok) return input.response;

    // Skill tags must come from the course of the question's document.
    const [doc] = await db.select().from(documents).where(eq(documents.id, question.documentId));
    const tagIds = [...new Set(input.data.steps.flatMap((s) => s.skillIds))];
    if (tagIds.length) {
      if (!doc?.courseId || !tagIds.every((id) => UUID.test(id))) {
        return c.json({ error: "Skills must belong to this question's course" }, 400);
      }
      const found = await db
        .select({ id: skills.id })
        .from(skills)
        .where(and(eq(skills.courseId, doc.courseId), inArray(skills.id, tagIds)));
      if (found.length !== tagIds.length) return c.json({ error: "Skills must belong to this question's course" }, 400);
    }

    const kind = input.data.answerKind ?? question.answerKind;
    const key = input.data.answerKey ?? question.answerKey;
    if (kind !== "none") {
      const problem = answerKeyError(kind as AnswerKind, key);
      if (problem) return c.json({ error: `The exact answer key can't be read: ${problem}` }, 400);
    }

    await db.transaction(async (tx) => {
      await tx
        .update(questions)
        .set({
          answerKind: kind,
          answerKey: kind === "none" ? "" : key,
          label: input.data.label.trim(),
          prompt: input.data.prompt,
          points: input.data.points ?? null,
          topic: input.data.topic?.trim() || null,
          status: input.data.status,
          updatedAt: new Date(),
        })
        .where(eq(questions.id, question.id));
      await tx.delete(steps).where(eq(steps.questionId, question.id));
      await insertSteps(tx, [{ questionId: question.id, lines: input.data.steps }]);
    });
    const [updated] = await db.select().from(questions).where(eq(questions.id, question.id));
    const [full] = await withSteps([updated!]);
    return c.json({ question: full });
  });

  app.delete("/questions/:id", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const question = await ownedQuestion(user.id, c.req.param("id"));
    if (!question) return c.json({ error: "Not found" }, 404);
    const photos = await photoKeys(db, { questionIds: [question.id] });
    await db.delete(questions).where(eq(questions.id, question.id));
    await deletePhotos(storage, photos);
    return c.json({ deleted: true });
  });

  practiceRoutes(app, { db, storage, tutor, currentUser, userPrefix });
  progressRoutes(app, { db, currentUser });
  planRoutes(app, { db, currentUser });

  app.notFound((c) => c.json({ error: "Not found" }, 404));
  app.onError((err, c) => {
    console.error(`${c.req.method} ${c.req.path} failed: ${describeError(err)}`);
    return c.json({ error: "Something went wrong" }, 500);
  });

  return app;
}

type Document = schema.Document;

/** Thrown from a batch save when the student deleted the document mid-split. */
class DocumentGone extends Error {}

/** What the API sends back for a document: no storage key, no owner ID. */
function publicDocument(doc: Document) {
  return {
    id: doc.id,
    courseId: doc.courseId,
    extractionStatus: doc.extractionStatus,
    extractionError: doc.extractionError,
    kind: doc.kind,
    title: doc.title,
    season: doc.season,
    year: doc.year,
    contentType: doc.contentType,
    sizeBytes: doc.sizeBytes,
    createdAt: doc.createdAt,
  };
}

function publicCourse(course: schema.Course) {
  return { id: course.id, name: course.name, mode: course.mode, createdAt: course.createdAt };
}

function publicSkill(skill: schema.Skill) {
  return {
    id: skill.id,
    name: skill.name,
    description: skill.description,
    layer: skill.layer,
    unit: skill.unit,
    source: skill.source,
  };
}

function publicQuestion(q: schema.Question) {
  return {
    id: q.id,
    documentId: q.documentId,
    position: q.position,
    label: q.label,
    prompt: q.prompt,
    points: q.points,
    topic: q.topic,
    status: q.status,
    origin: q.origin,
    sourceQuestionId: q.sourceQuestionId,
    answerKind: q.answerKind,
    answerKey: q.answerKey,
    updatedAt: q.updatedAt,
  };
}

function starterList() {
  return Object.entries(STARTER_GRAPHS).map(([id, g]) => ({ id, label: g.label, skillCount: g.skills.length }));
}

/**
 * A log line for an error that never includes request data. Database errors
 * carry the query's values (which can be exam text), so only the database's
 * own reason and code are kept.
 */
export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return "unknown error";
  const cause = err.cause as { message?: string; code?: string } | undefined;
  const where = err.stack?.split("\n").find((line) => line.trim().startsWith("at "))?.trim() ?? "";
  if (err.message.startsWith("Failed query")) {
    return `database error ${cause?.code ?? ""}: ${cause?.message ?? "query failed"} ${where}`.trim();
  }
  return `${err.name}: ${err.message} ${where}`.trim();
}

/** The AI's exact answer, kept only if code can read it. */
function exactAnswer(answer: ExtractedExam["questions"][number]["exactAnswer"]) {
  if (!answer || answer.kind === "none" || !answer.key.trim()) return {};
  return answerKeyError(answer.kind, answer.key) ? {} : { answerKind: answer.kind, answerKey: answer.key.trim() };
}

const normalize = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");
const clampLayer = (layer: number) => Math.min(6, Math.max(1, Math.round(layer) || 1));

function isUniqueViolation(err: unknown) {
  const code = (err as { code?: string; cause?: { code?: string } })?.code ?? (err as any)?.cause?.code;
  return code === "23505";
}

// Request bodies. Text limits keep a single row from growing without bound.
const name = z.string().trim().min(1).max(120);

const CourseInput = z.object({
  name,
  starter: z.string().max(40).nullish(),
});

const SkillInput = z.object({
  name,
  description: z.string().max(1000).optional(),
  layer: z.number().int().min(1).max(6).optional(),
  unit: z.string().max(80).optional(),
  requires: z.array(z.string()).max(50).optional(),
});

type Season = (typeof schema.termSeason.enumValues)[number];
const isSeason = (value: string): value is Season => (schema.termSeason.enumValues as readonly string[]).includes(value);
const validYear = (year: number) => Number.isInteger(year) && year >= 1900 && year <= 2100;

const DocumentPatch = z.object({
  title: z.string().max(200).optional(),
  season: z.enum(schema.termSeason.enumValues).nullable().optional(),
  year: z.number().int().min(1900).max(2100).nullable().optional(),
  courseId: z.string().nullable().optional(),
});

const QuestionInput = z.object({
  label: z.string().trim().min(1).max(40),
  prompt: z.string().min(1).max(20000),
  points: z.number().min(0).max(1000).nullish(),
  topic: z.string().max(120).nullish(),
  status: z.enum(["draft", "reviewed"]),
  answerKind: z.enum(["none", "dfa", "nfa", "regex"]).optional(),
  answerKey: z.string().max(10000).optional(),
  steps: z
    .array(
      z.object({
        outline: z.string().trim().min(1).max(500),
        work: z.string().max(20000).default(""),
        isDecoy: z.boolean().default(false),
        skillIds: z.array(z.string()).max(10).default([]),
      }),
    )
    .max(40),
});
