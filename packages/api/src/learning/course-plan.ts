import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { ExtractedRubric, ExtractedSyllabus } from "../course-docs";
import { schema, type Db } from "../db";
import { groupBy, resolveSkills } from "../queries";
import {
  buildStudyPlan,
  isIsoDate,
  weightsFromExams,
  weightsFromRubric,
  type Exam,
  type ExamWeights,
  type StudyPlan,
  type Week,
} from "./scheduling";

// A course's plan in the database: syllabus weeks, upcoming exams and rubric
// weights. Saves what the AI read and loads it for scheduling.ts.

const { courseExams, documents, questions, rubricWeights, stepSkills, steps, syllabusWeeks, syllabusWeekSkills } = schema;

type NewWeek = { week: number; startsOn: string | null; title: string; topics: string; skillIds: Iterable<string> };

/** Replaces a course's syllabus weeks and the skills each one teaches, in two inserts. Pass a transaction. */
export async function replaceWeeks(tx: Db, courseId: string, weeks: NewWeek[]) {
  await tx.delete(syllabusWeeks).where(eq(syllabusWeeks.courseId, courseId));
  if (!weeks.length) return;
  const rows = weeks.map(({ skillIds: _, ...w }) => ({ id: crypto.randomUUID(), courseId, ...w }));
  await tx.insert(syllabusWeeks).values(rows);
  const tags = weeks.flatMap((w, i) => [...new Set(w.skillIds)].map((skillId) => ({ weekId: rows[i]!.id, skillId })));
  if (tags.length) await tx.insert(syllabusWeekSkills).values(tags);
}

/**
 * Replaces the course's syllabus weeks with the ones the AI read, and adds its
 * exams (an exam with the same name as one already there updates its date).
 */
export async function saveSyllabus(db: Db, courseId: string, result: ExtractedSyllabus) {
  await db.transaction(async (tx) => {
    const { idOf } = await resolveSkills(tx, courseId, result.newSkills);
    const seen = new Set<number>();
    await replaceWeeks(
      tx,
      courseId,
      result.weeks
        .filter((w) => w.week >= 1 && w.week <= 60 && !seen.has(w.week) && seen.add(w.week))
        .map((w) => ({
          week: w.week,
          startsOn: w.startsOn && isIsoDate(w.startsOn) ? w.startsOn : null,
          title: w.title.trim().slice(0, 120),
          topics: w.topics.trim().slice(0, 1000),
          skillIds: w.skills.map(idOf).filter((id): id is string => id !== null),
        })),
    );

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

/** The course's syllabus weeks, in order, each with the skills it teaches. */
export async function loadWeeks(db: Db, courseId: string): Promise<Week[]> {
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

export async function loadExams(db: Db, courseId: string) {
  const rows = await db.select().from(courseExams).where(eq(courseExams.courseId, courseId)).orderBy(asc(courseExams.date));
  return rows.map(publicExam);
}

/** What the API sends back for an exam. */
export const publicExam = (e: schema.CourseExam): Exam => ({ id: e.id, name: e.name, date: e.date, throughWeek: e.throughWeek });

/** The course's rubric documents, newest first, with their points per skill. */
export async function loadRubrics(db: Db, userId: string, courseId: string) {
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

/**
 * Each skill's share of the exam (shares add up to 1), from the best source
 * there is, as the concept doc orders them: the newest rubric with weights;
 * else the course's past real exams; else its practice exams. Only reviewed
 * questions count. Null when there's nothing to go on.
 */
export async function examWeights(
  db: Db,
  userId: string,
  courseId: string,
): Promise<ExamWeights | null> {
  const rubric = (await loadRubrics(db, userId, courseId)).find((r) => r.weights.length);
  if (rubric) return weightsFromRubric(rubric.title, rubric.weights);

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
  return weightsFromExams(rows, tags);
}

/** What a session may practice in the course's mode today, and how to rank it (buildStudyPlan). */
export async function studyPlan(
  db: Db,
  userId: string,
  course: schema.Course,
  skillList: { id: string; unit: string }[],
  today: string,
): Promise<StudyPlan> {
  const [weeks, exams, found] = await Promise.all([
    loadWeeks(db, course.id),
    loadExams(db, course.id),
    examWeights(db, userId, course.id),
  ]);
  return buildStudyPlan(course.mode, { weeks, exams, found }, skillList, today);
}
