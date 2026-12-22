import { and, asc, desc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { schema, type Db } from "../db";
import { UUID } from "../http";
import { groupBy } from "../queries";

// Attempts in the database: finding, starting and updating them, and loading
// the question an attempt works on.

const { attempts, questions, steps, stepSkills, skills, documents, courses } = schema;

export type Attempt = schema.Attempt;
export type Question = schema.Question;

/** The smaller-problem loop stops here so the student doesn't get lost. */
export const MAX_DEPTH = 2;

/** An attempt, only if this student owns it. A malformed ID is the same as a missing one. */
export async function ownedAttempt(db: Db, userId: string, id: string) {
  if (!UUID.test(id)) return null;
  const [attempt] = await db
    .select()
    .from(attempts)
    .where(and(eq(attempts.id, id), eq(attempts.ownerId, userId)));
  return attempt ?? null;
}

/** Saves changes to an attempt and returns the updated row. */
export async function updateAttempt(db: Db, id: string, changes: Partial<Attempt>) {
  const [row] = await db.update(attempts).set(changes).where(eq(attempts.id, id)).returning();
  return row!;
}

/** The student's most recently worked unfinished top-level attempt matching `where`, if any. */
export async function openAttempt(db: Db, userId: string, where: SQL) {
  const [open] = await db
    .select()
    .from(attempts)
    .where(and(eq(attempts.ownerId, userId), where, isNull(attempts.parentAttemptId), isNull(attempts.finishedAt)))
    .orderBy(desc(attempts.updatedAt))
    .limit(1);
  return open ?? null;
}

/** A question with its steps (in order), each step's skills, and its course. */
export async function questionDetail(db: Db, questionId: string) {
  const [row] = await db
    .select({ question: questions, courseId: documents.courseId, courseName: courses.name })
    .from(questions)
    .innerJoin(documents, eq(documents.id, questions.documentId))
    .leftJoin(courses, eq(courses.id, documents.courseId))
    .where(eq(questions.id, questionId));
  if (!row) return null;
  const stepRows = await db.select().from(steps).where(eq(steps.questionId, questionId)).orderBy(asc(steps.position));
  const tags = stepRows.length
    ? await db
        .select({ stepId: stepSkills.stepId, skillId: skills.id, name: skills.name, unit: skills.unit })
        .from(stepSkills)
        .innerJoin(skills, eq(skills.id, stepSkills.skillId))
        .where(inArray(stepSkills.stepId, stepRows.map((s) => s.id)))
    : [];
  const tagsByStep = groupBy(tags, (t) => t.stepId);
  const withSkills = stepRows.map((s) => ({ ...s, skills: tagsByStep.get(s.id) ?? [] }));
  return {
    question: row.question,
    courseId: row.courseId,
    courseName: row.courseName ?? "this course",
    real: withSkills.filter((s) => !s.isDecoy),
    decoys: withSkills.filter((s) => s.isDecoy),
  };
}

export type Detail = NonNullable<Awaited<ReturnType<typeof questionDetail>>>;

/** A question's detail as one attempt sees it: without decoys if the attempt leaves them out. */
export async function attemptDetail(db: Db, attempt: Attempt) {
  const detail = await questionDetail(db, attempt.questionId);
  return detail && !attempt.withDecoys ? { ...detail, decoys: [] } : detail;
}

/**
 * Decoys fade in: the first time a student orders a question's outline, the
 * bank holds only the real steps. Once they've seen the right order (put it
 * together or revealed it) on an earlier attempt, decoys are mixed in.
 */
async function decoysDue(db: Db, userId: string, questionId: string) {
  const [seen] = await db
    .select({ id: attempts.id })
    .from(attempts)
    .where(and(eq(attempts.ownerId, userId), eq(attempts.questionId, questionId), eq(attempts.outlineDone, true)))
    .limit(1);
  return Boolean(seen);
}

/**
 * The unit step: the course's units to pick from (foundations first) and the
 * units the question's real steps use. Null when there's nothing to ask: the
 * question's skills have no unit, the course has only one unit, or the
 * attempt is a smaller problem or a drill, where the skill is already named.
 */
export async function unitQuestion(db: Db, attempt: Pick<Attempt, "depth" | "focusSkillId">, detail: Detail) {
  if (attempt.depth > 0 || attempt.focusSkillId || !detail.courseId) return null;
  const used = new Set(detail.real.flatMap((s) => s.skills.map((t) => t.unit)).filter(Boolean));
  if (!used.size) return null;
  const rows = await db
    .select({ unit: skills.unit, first: sql<number>`min(${skills.layer})::int` })
    .from(skills)
    .where(and(eq(skills.courseId, detail.courseId), sql`${skills.unit} <> ''`))
    .groupBy(skills.unit)
    .orderBy(sql`min(${skills.layer})`, asc(skills.unit));
  const choices = rows.map((r) => r.unit);
  if (choices.length < 2) return null;
  return { choices, answer: choices.filter((u) => used.has(u)) };
}

/**
 * Starts a new attempt, deciding whether decoys are mixed in and whether it
 * opens with the unit step. `alongside` is saved in the same transaction.
 */
export async function startAttempt(
  db: Db,
  values: Omit<typeof attempts.$inferInsert, "withDecoys" | "stage" | "unitPending">,
  alongside?: (tx: Db) => Promise<void>,
) {
  const detail = await questionDetail(db, values.questionId);
  const unit = detail && (await unitQuestion(db, { depth: values.depth ?? 0, focusSkillId: values.focusSkillId ?? null }, detail));
  const withDecoys = await decoysDue(db, values.ownerId, values.questionId);
  return db.transaction(async (tx) => {
    await alongside?.(tx);
    const [row] = await tx
      .insert(attempts)
      .values({ ...values, withDecoys, ...(unit ? { stage: "unit" as const, unitPending: true } : {}) })
      .returning();
    return row!;
  });
}
