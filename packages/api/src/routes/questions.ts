import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Hono } from "hono";
import { z } from "zod";
import { answerKeyError, type AnswerKind } from "../automata";
import { schema, type Db } from "../db";
import { readJson, UUID, type CurrentUser, type Env } from "../http";
import { deletePhotos, photoKeys } from "../practice/photos";
import {
  groupBy,
  insertSteps,
  ownedCourse,
  ownedDocument,
  ownedQuestion,
  publicDocument,
  skillsInCourse,
} from "../queries";
import type { FileStorage } from "../storage";

// The question bank. Each question belongs to one student (ownerId) and one of their documents.

const { documents, questions, steps, stepSkills } = schema;

type Deps = { db: Db; storage: FileStorage; currentUser: CurrentUser };

export function questionRoutes(app: Hono<Env>, { db, storage, currentUser }: Deps) {
  app.get("/documents/:id/questions", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const doc = await ownedDocument(db, user.id, c.req.param("id"));
    if (!doc) return c.json({ error: "Not found" }, 404);
    const rows = await db
      .select()
      .from(questions)
      .where(and(eq(questions.documentId, doc.id), eq(questions.ownerId, doc.ownerId)))
      .orderBy(asc(questions.position));
    return c.json({ document: publicDocument(doc), questions: await withSteps(db, rows) });
  });

  // The bank for one course, optionally only questions that use one skill.
  app.get("/courses/:id/questions", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const course = await ownedCourse(db, user.id, c.req.param("id"));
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
    return c.json({ questions: await withSteps(db, rows.map((r) => r.question)) });
  });

  app.get("/questions/:id", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const question = await ownedQuestion(db, user.id, c.req.param("id"));
    if (!question) return c.json({ error: "Not found" }, 404);
    const [full] = await withSteps(db, [question]);
    return c.json({ question: full });
  });

  // Saves a reviewed or corrected question: its fields and all of its steps.
  app.put("/questions/:id", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const question = await ownedQuestion(db, user.id, c.req.param("id"));
    if (!question) return c.json({ error: "Not found" }, 404);
    const input = await readJson(c, QuestionInput);
    if (!input.ok) return input.response;

    // Skill tags must come from the course of the question's document.
    const [doc] = await db.select().from(documents).where(eq(documents.id, question.documentId));
    const tagIds = input.data.steps.flatMap((s) => s.skillIds);
    if (tagIds.length && !(doc?.courseId && (await skillsInCourse(db, doc.courseId, tagIds)))) {
      return c.json({ error: "Skills must belong to this question's course" }, 400);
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
    const [full] = await withSteps(db, [updated!]);
    return c.json({ question: full });
  });

  app.delete("/questions/:id", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const question = await ownedQuestion(db, user.id, c.req.param("id"));
    if (!question) return c.json({ error: "Not found" }, 404);
    const photos = await photoKeys(db, { questionIds: [question.id] });
    await db.delete(questions).where(eq(questions.id, question.id));
    await deletePhotos(storage, photos);
    return c.json({ deleted: true });
  });
}

/** Questions with their steps and each step's skill IDs, in order. */
async function withSteps(db: Db, rows: schema.Question[]) {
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

// Text limits keep a single row from growing without bound.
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
