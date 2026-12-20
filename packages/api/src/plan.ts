import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Hono } from "hono";
import { z } from "zod";
import type { ExtractedRubric, ExtractedSyllabus } from "./course-docs";
import { schema, type Db } from "./db";
import { readJson, UUID, type Env } from "./http";
import { groupBy, ownedCourse, resolveSkills } from "./queries";

// Study modes (milestone 5). A course is studied along with the class
// (practice follows the syllabus week by week) or crammed for an exam
// (practice is ranked by what the exam is worth). This file holds the
// course's plan: syllabus weeks, upcoming exams and rubric weights, and
// works out from them what a session may practice and how to rank it.
// The session itself is built by planNext in src/progress.ts.

const { courses, courseExams, documents, questions, rubricWeights, skills, stepSkills, steps, syllabusWeeks, syllabusWeekSkills } =
  schema;

export type StudyMode = (typeof schema.studyMode.enumValues)[number];

const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar date written YYYY-MM-DD. */
export function isIsoDate(value: string) {
  if (!ISO_DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Whole days from one YYYY-MM-DD date to another. */
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

// ---------------------------------------------------------------------------
// Saving what the AI read.

/**
 * Replaces the course's syllabus weeks with the ones the AI read, and adds its
 * exams (an exam with the same name as one already there updates its date).
 */
export async function saveSyllabus(db: Db, courseId: string, result: ExtractedSyllabus) {
  await db.transaction(async (tx) => {
    const { idOf } = await resolveSkills(tx, courseId, result.newSkills);
    await tx.delete(syllabusWeeks).where(eq(syllabusWeeks.courseId, courseId));
    const seen = new Set<number>();
    const weeks = result.weeks
      .filter((w) => w.week >= 1 && w.week <= 60 && !seen.has(w.week) && seen.add(w.week))
      .map((w) => ({
        id: crypto.randomUUID(),
        courseId,
        week: w.week,
        startsOn: w.startsOn && isIsoDate(w.startsOn) ? w.startsOn : null,
        title: w.title.trim().slice(0, 120),
        topics: w.topics.trim().slice(0, 1000),
        skillIds: new Set(w.skills.map(idOf).filter((id): id is string => id !== null)),
      }));
    if (weeks.length) {
      await tx.insert(syllabusWeeks).values(weeks.map(({ skillIds: _, ...w }) => w));
      const tags = weeks.flatMap((w) => [...w.skillIds].map((skillId) => ({ weekId: w.id, skillId })));
      if (tags.length) await tx.insert(syllabusWeekSkills).values(tags);
    }

    const existing = await tx.select().from(courseExams).where(eq(courseExams.courseId, courseId));
    const byName = new Map(existing.map((e) => [e.name.trim().toLowerCase(), e]));
    for (const exam of result.exams) {
      const name = exam.name.trim().slice(0, 120);
      if (!name || !exam.date || !isIsoDate(exam.date)) continue;
      const throughWeek = exam.throughWeek && seen.has(exam.throughWeek) ? exam.throughWeek : null;
      const known = byName.get(name.toLowerCase());
      if (known) {
        await tx.update(courseExams).set({ date: exam.date, throughWeek }).where(eq(courseExams.id, known.id));
      } else {
        const [row] = await tx.insert(courseExams).values({ courseId, name, date: exam.date, throughWeek }).returning();
        byName.set(name.toLowerCase(), row!);
      }
    }
  });
}

/** Replaces a rubric document's points per skill. A part's points are shared by the skills it tests. */
export async function saveRubric(db: Db, documentId: string, courseId: string, result: ExtractedRubric) {
  await db.transaction(async (tx) => {
    const { idOf } = await resolveSkills(tx, courseId, []);
    const points = new Map<string, number>();
    for (const item of result.items) {
      const ids = [...new Set(item.skills.map(idOf).filter((id): id is string => id !== null))];
      if (!ids.length || !(item.points > 0)) continue;
      for (const id of ids) points.set(id, (points.get(id) ?? 0) + item.points / ids.length);
    }
    await tx.delete(rubricWeights).where(eq(rubricWeights.documentId, documentId));
    if (points.size) {
      await tx
        .insert(rubricWeights)
        .values([...points].map(([skillId, p]) => ({ documentId, skillId, points: Math.round(p * 100) / 100 })));
    }
  });
}

// ---------------------------------------------------------------------------
// Reading the plan.

/** The course's syllabus weeks, in order, each with the skills it teaches. */
export async function loadWeeks(db: Db, courseId: string) {
  const rows = await db.select().from(syllabusWeeks).where(eq(syllabusWeeks.courseId, courseId)).orderBy(asc(syllabusWeeks.week));
  const tags = rows.length
    ? await db.select().from(syllabusWeekSkills).where(inArray(syllabusWeekSkills.weekId, rows.map((w) => w.id)))
    : [];
  const byWeek = groupBy(tags, (t) => t.weekId);
  return rows.map((w) => ({
    id: w.id,
    week: w.week,
    startsOn: w.startsOn,
    title: w.title,
    topics: w.topics,
    skillIds: (byWeek.get(w.id) ?? []).map((t) => t.skillId),
  }));
}

export type Week = Awaited<ReturnType<typeof loadWeeks>>[number];

export async function loadExams(db: Db, courseId: string) {
  const rows = await db.select().from(courseExams).where(eq(courseExams.courseId, courseId)).orderBy(asc(courseExams.date));
  return rows.map(publicExam);
}

const publicExam = (e: schema.CourseExam) => ({ id: e.id, name: e.name, date: e.date, throughWeek: e.throughWeek });

export type Exam = ReturnType<typeof publicExam>;

/** The course's rubric documents, newest first, with their points per skill. */
async function loadRubrics(db: Db, userId: string, courseId: string) {
  const docs = await db
    .select({ id: documents.id, title: documents.title, season: documents.season, year: documents.year, status: documents.extractionStatus })
    .from(documents)
    .where(and(eq(documents.ownerId, userId), eq(documents.courseId, courseId), eq(documents.kind, "rubric")))
    .orderBy(desc(documents.createdAt));
  const rows = docs.length
    ? await db.select().from(rubricWeights).where(inArray(rubricWeights.documentId, docs.map((d) => d.id)))
    : [];
  const byDoc = groupBy(rows, (r) => r.documentId);
  return docs.map((d) => ({
    documentId: d.id,
    title: d.title,
    read: d.status === "done",
    weights: (byDoc.get(d.id) ?? []).map((r) => ({ skillId: r.skillId, points: r.points })),
  }));
}

export type WeightSource = { kind: "rubric" | "exam" | "practice_exam"; documents: number; title: string | null };

/**
 * Each skill's share of the exam (shares add up to 1), from the best source
 * there is, as the concept doc orders them: the newest rubric with weights;
 * else the course's past real exams; else its practice exams. From exams,
 * each document counts equally, each question by its points (or equally when
 * points are missing), and a question's share is split between its skills.
 * Only reviewed questions count. Null when there's nothing to go on.
 */
export async function examWeights(
  db: Db,
  userId: string,
  courseId: string,
): Promise<{ weights: Map<string, number>; source: WeightSource } | null> {
  const rubric = (await loadRubrics(db, userId, courseId)).find((r) => r.weights.length);
  if (rubric) {
    return {
      weights: normalize(new Map(rubric.weights.map((w) => [w.skillId, w.points]))),
      source: { kind: "rubric", documents: 1, title: rubric.title },
    };
  }

  const rows = await db
    .select({ id: questions.id, documentId: questions.documentId, points: questions.points, kind: documents.kind })
    .from(questions)
    .innerJoin(documents, eq(documents.id, questions.documentId))
    .where(
      and(
        eq(questions.ownerId, userId),
        eq(documents.courseId, courseId),
        eq(questions.status, "reviewed"),
        eq(questions.origin, "exam"),
        inArray(documents.kind, ["exam", "practice_exam"]),
      ),
    );
  if (!rows.length) return null;
  const tags = await db
    .selectDistinct({ questionId: steps.questionId, skillId: stepSkills.skillId })
    .from(steps)
    .innerJoin(stepSkills, eq(stepSkills.stepId, steps.id))
    .where(and(inArray(steps.questionId, rows.map((r) => r.id)), eq(steps.isDecoy, false)));
  const skillsOf = groupBy(tags, (t) => t.questionId);

  for (const kind of ["exam", "practice_exam"] as const) {
    const byDoc = groupBy(
      rows.filter((r) => r.kind === kind && skillsOf.has(r.id)),
      (r) => r.documentId,
    );
    if (!byDoc.size) continue;
    const weights = new Map<string, number>();
    for (const qs of byDoc.values()) {
      const pointed = qs.every((q) => (q.points ?? 0) > 0);
      const total = pointed ? qs.reduce((sum, q) => sum + q.points!, 0) : qs.length;
      for (const q of qs) {
        const share = (pointed ? q.points! : 1) / total / byDoc.size;
        const ids = skillsOf.get(q.id)!;
        for (const { skillId } of ids) weights.set(skillId, (weights.get(skillId) ?? 0) + share / ids.length);
      }
    }
    return { weights: normalize(weights), source: { kind, documents: byDoc.size, title: null } };
  }
  return null;
}

function normalize(weights: Map<string, number>) {
  const total = [...weights.values()].reduce((a, b) => a + b, 0);
  return total > 0 ? new Map([...weights].map(([id, w]) => [id, w / total])) : weights;
}

/**
 * The week each skill is first taught. A skill the syllabus doesn't list
 * takes the first week of any skill in its unit; one that still has no week
 * gets none, and is never held back, since the app can't tell when it's taught.
 */
export function weekOfSkills(weeks: Week[], skillList: { id: string; unit: string }[]) {
  const weekOf = new Map<string, number>();
  for (const w of weeks) for (const id of w.skillIds) if (!weekOf.has(id) || weekOf.get(id)! > w.week) weekOf.set(id, w.week);
  const unitWeek = new Map<string, number>();
  for (const s of skillList) {
    const w = weekOf.get(s.id);
    if (w !== undefined && s.unit && (!unitWeek.has(s.unit) || unitWeek.get(s.unit)! > w)) unitWeek.set(s.unit, w);
  }
  for (const s of skillList) if (!weekOf.has(s.id) && s.unit && unitWeek.has(s.unit)) weekOf.set(s.id, unitWeek.get(s.unit)!);
  return weekOf;
}

/** The latest week that has started by `today`, or null before the first one (or with no dates). */
export function currentWeek(weeks: Week[], today: string) {
  return weeks.filter((w) => w.startsOn && w.startsOn <= today).at(-1) ?? null;
}

export type StudyPlan = {
  mode: StudyMode;
  today: string;
  /** The next exam, today or later. */
  exam: (Exam & { daysLeft: number }) | null;
  hasSyllabus: boolean;
  currentWeek: Week | null;
  weekCount: number;
  /** The first week each skill is taught. */
  weekOf: Map<string, number>;
  /** Skills this session may practice, or null for all of them. */
  allowed: Set<string> | null;
  /** Cram only: each skill's share of the exam. */
  weights: Map<string, number> | null;
  weightSource: WeightSource | null;
};

/**
 * What a session may practice in the course's mode, and how to rank it.
 * Study-along: only skills from weeks that have started (once there's a
 * syllabus with dates). Cram: everything the next exam covers, ranked by
 * exam weight. In both, the next exam's date pulls reviews forward.
 */
export async function studyPlan(
  db: Db,
  userId: string,
  course: schema.Course,
  skillList: { id: string; unit: string }[],
  today: string,
): Promise<StudyPlan> {
  const [weeks, exams] = await Promise.all([loadWeeks(db, course.id), loadExams(db, course.id)]);
  const next = exams.find((e) => e.date >= today) ?? null;
  const exam = next ? { ...next, daysLeft: daysBetween(today, next.date) } : null;
  const weekOf = weekOfSkills(weeks, skillList);
  const now = currentWeek(weeks, today);
  const dated = weeks.some((w) => w.startsOn);

  let allowed: Set<string> | null = null;
  let weights: Map<string, number> | null = null;
  let weightSource: WeightSource | null = null;
  if (course.mode === "study_along") {
    if (dated) {
      const reached = now?.week ?? 0;
      allowed = new Set(skillList.filter((s) => (weekOf.get(s.id) ?? 0) <= reached).map((s) => s.id));
    }
  } else {
    if (exam?.throughWeek) {
      allowed = new Set(skillList.filter((s) => (weekOf.get(s.id) ?? 0) <= exam.throughWeek!).map((s) => s.id));
    }
    const found = await examWeights(db, userId, course.id);
    if (found) {
      weightSource = found.source;
      // Shares are renormalized over what this exam covers.
      weights = normalize(new Map([...found.weights].filter(([id]) => !allowed || allowed.has(id))));
    }
  }
  return {
    mode: course.mode,
    today,
    exam,
    hasSyllabus: weeks.length > 0,
    currentWeek: now,
    weekCount: weeks.length,
    weekOf,
    allowed,
    weights,
    weightSource,
  };
}

/**
 * Today's date for the student, from the browser's `today` (its local date),
 * accepted when it's within a day of the server's; else the server's date.
 */
export function studentToday(param: string | undefined, now = new Date()) {
  const server = now.toISOString().slice(0, 10);
  if (param && isIsoDate(param) && Math.abs(daysBetween(server, param)) <= 1) return param;
  return server;
}

// ---------------------------------------------------------------------------
// Routes.

type Deps = { db: Db; currentUser: (authUserId: string) => Promise<schema.User> };

export function planRoutes(app: Hono<Env>, { db, currentUser }: Deps) {
  async function courseFor(c: { get: (k: "authUserId") => string }, id: string) {
    const user = await currentUser(c.get("authUserId"));
    return { user, course: await ownedCourse(db, user.id, id) };
  }

  /** Checks that every skill ID belongs to the course. */
  async function courseSkillIds(courseId: string, ids: string[]) {
    const unique = [...new Set(ids)];
    if (!unique.every((id) => UUID.test(id))) return null;
    if (!unique.length) return unique;
    const found = await db
      .select({ id: skills.id })
      .from(skills)
      .where(and(eq(skills.courseId, courseId), inArray(skills.id, unique)));
    return found.length === unique.length ? unique : null;
  }

  // Changes the course's study mode (or its name).
  app.patch("/courses/:id", async (c) => {
    const { course } = await courseFor(c, c.req.param("id"));
    if (!course) return c.json({ error: "Not found" }, 404);
    const input = await readJson(c, CoursePatch);
    if (!input.ok) return input.response;
    const changes: Partial<schema.Course> = {};
    if (input.data.mode) changes.mode = input.data.mode;
    if (input.data.name) changes.name = input.data.name.trim();
    const [updated] = Object.keys(changes).length
      ? await db.update(courses).set(changes).where(eq(courses.id, course.id)).returning()
      : [course];
    return c.json({ course: { id: updated!.id, name: updated!.name, mode: updated!.mode, createdAt: updated!.createdAt } });
  });

  // Everything the Plan tab edits: syllabus weeks, exams and rubric weights.
  app.get("/courses/:id/plan", async (c) => {
    const { user, course } = await courseFor(c, c.req.param("id"));
    if (!course) return c.json({ error: "Not found" }, 404);
    const [weeks, exams, rubrics, found] = await Promise.all([
      loadWeeks(db, course.id),
      loadExams(db, course.id),
      loadRubrics(db, user.id, course.id),
      examWeights(db, user.id, course.id),
    ]);
    return c.json({
      mode: course.mode,
      weeks,
      exams,
      rubrics,
      weights: found
        ? { source: found.source, shares: [...found.weights].map(([skillId, share]) => ({ skillId, share })) }
        : null,
    });
  });

  // Saves the whole syllabus at once, as the student corrected it.
  app.put("/courses/:id/weeks", async (c) => {
    const { course } = await courseFor(c, c.req.param("id"));
    if (!course) return c.json({ error: "Not found" }, 404);
    const input = await readJson(c, WeeksInput);
    if (!input.ok) return input.response;
    const numbers = input.data.weeks.map((w) => w.week);
    if (new Set(numbers).size !== numbers.length) return c.json({ error: "Each week number can appear only once" }, 400);
    const ids = await courseSkillIds(course.id, input.data.weeks.flatMap((w) => w.skillIds));
    if (!ids) return c.json({ error: "Skills must belong to this course" }, 400);
    await db.transaction(async (tx) => {
      await tx.delete(syllabusWeeks).where(eq(syllabusWeeks.courseId, course.id));
      const rows = input.data.weeks.map((w) => ({
        id: crypto.randomUUID(),
        courseId: course.id,
        week: w.week,
        startsOn: w.startsOn ?? null,
        title: w.title.trim(),
        topics: w.topics.trim(),
      }));
      if (rows.length) await tx.insert(syllabusWeeks).values(rows);
      const tags = input.data.weeks.flatMap((w, i) => [...new Set(w.skillIds)].map((skillId) => ({ weekId: rows[i]!.id, skillId })));
      if (tags.length) await tx.insert(syllabusWeekSkills).values(tags);
      // An exam can't cover a week that no longer exists.
      await tx
        .update(courseExams)
        .set({ throughWeek: null })
        .where(
          and(
            eq(courseExams.courseId, course.id),
            numbers.length
              ? sql`${courseExams.throughWeek} not in (${sql.join(numbers.map((n) => sql`${n}`), sql`, `)})`
              : sql`true`,
          ),
        );
    });
    return c.json({ weeks: await loadWeeks(db, course.id) });
  });

  app.post("/courses/:id/exams", async (c) => {
    const { course } = await courseFor(c, c.req.param("id"));
    if (!course) return c.json({ error: "Not found" }, 404);
    const input = await readJson(c, ExamInput);
    if (!input.ok) return input.response;
    const [exam] = await db
      .insert(courseExams)
      .values({ courseId: course.id, name: input.data.name.trim(), date: input.data.date, throughWeek: input.data.throughWeek ?? null })
      .returning();
    return c.json({ exam: publicExam(exam!) }, 201);
  });

  async function ownedExam(userId: string, id: string) {
    if (!UUID.test(id)) return null;
    const [row] = await db
      .select({ exam: courseExams })
      .from(courseExams)
      .innerJoin(courses, eq(courses.id, courseExams.courseId))
      .where(and(eq(courseExams.id, id), eq(courses.ownerId, userId)));
    return row?.exam ?? null;
  }

  app.patch("/exams/:id", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const exam = await ownedExam(user.id, c.req.param("id"));
    if (!exam) return c.json({ error: "Not found" }, 404);
    const input = await readJson(c, ExamInput.partial());
    if (!input.ok) return input.response;
    const changes: Partial<schema.CourseExam> = {};
    if (input.data.name !== undefined) changes.name = input.data.name.trim();
    if (input.data.date !== undefined) changes.date = input.data.date;
    if (input.data.throughWeek !== undefined) changes.throughWeek = input.data.throughWeek;
    const [updated] = Object.keys(changes).length
      ? await db.update(courseExams).set(changes).where(eq(courseExams.id, exam.id)).returning()
      : [exam];
    return c.json({ exam: publicExam(updated!) });
  });

  app.delete("/exams/:id", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const exam = await ownedExam(user.id, c.req.param("id"));
    if (!exam) return c.json({ error: "Not found" }, 404);
    await db.delete(courseExams).where(eq(courseExams.id, exam.id));
    return c.json({ deleted: true });
  });

  // Saves a rubric's points per skill, as the student corrected them.
  app.put("/documents/:id/weights", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const id = c.req.param("id");
    if (!UUID.test(id)) return c.json({ error: "Not found" }, 404);
    const [doc] = await db
      .select()
      .from(documents)
      .where(and(eq(documents.id, id), eq(documents.ownerId, user.id)));
    if (!doc) return c.json({ error: "Not found" }, 404);
    if (doc.kind !== "rubric" || !doc.courseId) return c.json({ error: "Only a rubric in a course has weights" }, 400);
    const input = await readJson(c, WeightsInput);
    if (!input.ok) return input.response;
    const ids = await courseSkillIds(doc.courseId, input.data.weights.map((w) => w.skillId));
    if (!ids || ids.length !== input.data.weights.length) {
      return c.json({ error: "Each skill must belong to this course and appear once" }, 400);
    }
    await db.transaction(async (tx) => {
      await tx.delete(rubricWeights).where(eq(rubricWeights.documentId, doc.id));
      const rows = input.data.weights.filter((w) => w.points > 0).map((w) => ({ documentId: doc.id, ...w }));
      if (rows.length) await tx.insert(rubricWeights).values(rows);
    });
    const rows = await db.select().from(rubricWeights).where(eq(rubricWeights.documentId, doc.id));
    return c.json({ weights: rows.map((r) => ({ skillId: r.skillId, points: r.points })) });
  });
}

const isoDate = z.string().refine(isIsoDate, "Use a date like 2027-01-15");

const CoursePatch = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  mode: z.enum(schema.studyMode.enumValues).optional(),
});

const WeeksInput = z.object({
  weeks: z
    .array(
      z.object({
        week: z.number().int().min(1).max(60),
        startsOn: isoDate.nullish(),
        title: z.string().max(120).default(""),
        topics: z.string().max(1000).default(""),
        skillIds: z.array(z.string()).max(60).default([]),
      }),
    )
    .max(60),
});

const ExamInput = z.object({
  name: z.string().trim().min(1).max(120),
  date: isoDate,
  throughWeek: z.number().int().min(1).max(60).nullish(),
});

const WeightsInput = z.object({
  weights: z.array(z.object({ skillId: z.string(), points: z.number().min(0).max(10000) })).max(200),
});
