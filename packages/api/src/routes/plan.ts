import { and, eq, sql } from "drizzle-orm";
import type { Hono } from "hono";
import { z } from "zod";
import { schema, type Db } from "../db";
import { readJson, UUID, type CurrentUser, type Env } from "../http";
import { examWeights, loadExams, loadRubrics, loadWeeks, publicExam, replaceWeeks } from "../learning/course-plan";
import { isIsoDate } from "../learning/scheduling";
import { ownedCourse, ownedDocument, publicCourse, skillsInCourse } from "../queries";

// The course's study mode and the Plan tab: syllabus weeks, exams and rubric weights.

const { courses, courseExams, rubricWeights } = schema;

type Deps = { db: Db; currentUser: CurrentUser };

export function planRoutes(app: Hono<Env>, { db, currentUser }: Deps) {
  async function courseFor(c: { get: (k: "authUserId") => string }, id: string) {
    const user = await currentUser(c.get("authUserId"));
    return { user, course: await ownedCourse(db, user.id, id) };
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
    return c.json({ course: publicCourse(updated!) });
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
    const ids = await skillsInCourse(db, course.id, input.data.weeks.flatMap((w) => w.skillIds));
    if (!ids) return c.json({ error: "Skills must belong to this course" }, 400);
    await db.transaction(async (tx) => {
      await replaceWeeks(
        tx,
        course.id,
        input.data.weeks.map((w) => ({ ...w, startsOn: w.startsOn ?? null, title: w.title.trim(), topics: w.topics.trim() })),
      );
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
    const doc = await ownedDocument(db, user.id, c.req.param("id"));
    if (!doc) return c.json({ error: "Not found" }, 404);
    if (doc.kind !== "rubric" || !doc.courseId) return c.json({ error: "Only a rubric in a course has weights" }, 400);
    const input = await readJson(c, WeightsInput);
    if (!input.ok) return input.response;
    const ids = await skillsInCourse(db, doc.courseId, input.data.weights.map((w) => w.skillId));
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
