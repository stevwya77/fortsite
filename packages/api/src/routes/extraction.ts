import { and, eq, lt, ne, or } from "drizzle-orm";
import type { Hono } from "hono";
import { answerKeyError } from "../automata";
import { CourseDocError } from "../course-docs";
import { schema, type Db } from "../db";
import { EXTRACTABLE_TYPES, ExtractionError, labelNumber, type ExtractedExam, type QuestionExtractor } from "../extract";
import { describeError, type CurrentUser, type Env } from "../http";
import { saveRubric, saveSyllabus } from "../learning/course-plan";
import { deletePhotos, photoKeys } from "../practice/photos";
import {
  courseSkills,
  insertSteps,
  labelKey,
  normalizeName,
  ownedCourse,
  ownedDocument,
  publicDocument,
  resolveSkills,
  type StepLine,
} from "../queries";
import type { FileStorage } from "../storage";

// Splitting a document into questions with the AI, and saving what it found.

const { documents, questions } = schema;

/** An extraction still "running" after this long is treated as crashed and can be restarted. */
const EXTRACTION_STALE_MS = 12 * 60 * 1000;

type Deps = {
  db: Db;
  storage: FileStorage;
  /** The AI that splits exams into questions. Null when no API key is set. */
  extractor: QuestionExtractor | null;
  currentUser: CurrentUser;
};

export function extractionRoutes(app: Hono<Env>, { db, storage, extractor, currentUser }: Deps) {
  app.post("/documents/:id/extract", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const doc = await ownedDocument(db, user.id, c.req.param("id"));
    if (!doc) return c.json({ error: "Not found" }, 404);
    if (!extractor) return c.json({ error: "The AI isn't set up on this server (no AI key)" }, 503);
    if (!doc.courseId) return c.json({ error: "Choose a course for this document first" }, 400);
    if (!EXTRACTABLE_TYPES.has(doc.contentType)) {
      return c.json({ error: "This file type can't be read yet. Upload a PDF, PNG, JPEG or WebP." }, 415);
    }
    const course = await ownedCourse(db, doc.ownerId, doc.courseId);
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
      const existingSkills = await courseSkills(db, course.id);
      const bytes = await storage.get(doc.fileKey);
      if (doc.kind === "syllabus" || doc.kind === "rubric") {
        // A syllabus or rubric isn't split into questions: the AI reads the
        // course's weeks and exams, or the exam's points per skill (learning/course-plan.ts).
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
          const result = await saveExtraction(db, doc, course.id, part, { replaceDrafts: !resume && saved === 0 });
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
}

/** Thrown from a batch save when the student deleted the document mid-split. */
class DocumentGone extends Error {}

/**
 * Saves one batch of the AI's questions as drafts. With `replaceDrafts`
 * (the first batch of a fresh run) it first removes the document's earlier
 * drafts. It never touches reviewed questions, and skips any question whose
 * label is already there.
 */
async function saveExtraction(
  db: Db,
  doc: schema.Document,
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
    const keptLabels = new Set(kept.filter((q) => q.origin === "exam").map((q) => labelKey(q.label)));
    let position = kept.reduce((max, q) => Math.max(max, q.position), -1) + 1;
    // Skills by name, creating any the AI proposed, and any a step names
    // that the course doesn't have yet.
    const proposed = new Set(result.newSkills.map((s) => normalizeName(s.name)));
    const named = result.questions
      .flatMap((q) => q.steps.flatMap((s) => s.skills))
      .filter((name) => !proposed.has(normalizeName(name)))
      .map((name) => ({ name, description: "", layer: 1, unit: "", requires: [] }));
    const { idOf } = await resolveSkills(tx, courseId, [...result.newSkills, ...named]);

    // Builds every new question and its lines first, then saves them in
    // three queries (questions, steps, skill tags) instead of one per row.
    const newQuestions: (typeof questions.$inferInsert & { id: string })[] = [];
    const newSteps: { questionId: string; lines: StepLine[] }[] = [];
    for (const q of result.questions) {
      if (keptLabels.has(labelKey(q.label))) continue;
      keptLabels.add(labelKey(q.label));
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
      const lines: StepLine[] = [
        ...q.steps.map((s) => ({
          outline: s.outline,
          work: s.work,
          isDecoy: false,
          skillIds: s.skills.map(idOf).filter((id): id is string => id !== null),
        })),
        ...q.decoys.map((d) => ({ outline: d, work: "", isDecoy: true, skillIds: [] })),
      ];
      newSteps.push({ questionId: id, lines });
    }
    if (newQuestions.length) await tx.insert(questions).values(newQuestions);
    await insertSteps(tx, newSteps);
    return { photos };
  });
}

/** The AI's exact answer, kept only if code can read it. */
function exactAnswer(answer: ExtractedExam["questions"][number]["exactAnswer"]) {
  if (!answer || answer.kind === "none" || !answer.key.trim()) return {};
  return answerKeyError(answer.kind, answer.key) ? {} : { answerKind: answer.kind, answerKey: answer.key.trim() };
}
