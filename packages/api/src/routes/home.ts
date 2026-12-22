import { and, desc, eq, notInArray, sql } from "drizzle-orm";
import type { Hono } from "hono";
import { schema, type Db } from "../db";
import type { CurrentUser, Env } from "../http";
import { reviewReminder } from "../learning/engagement";
import { courseReadiness, loadCourseStudy, recentTimes } from "../learning/history";
import { DAY_MS, isDue, isMastered } from "../learning/mastery";
import { homeState, minutesPerStep, planSessions } from "../learning/sessions";
import { ownedCourse } from "../queries";
import type { Tutor } from "../tutor";

// The Home page: one main action for where the student is, a session for the
// time they have, and a few numbers. Details live on the Progress page.

const { attempts, documents, questions } = schema;

type Deps = { db: Db; tutor: Tutor | null; currentUser: CurrentUser };

/** When the student's day started, from the browser, if it's plausible; else the start of the UTC day. */
function startOfDay(param: string | undefined, now: Date) {
  const given = param ? new Date(param) : null;
  const age = given ? now.getTime() - given.getTime() : NaN;
  if (given && age >= 0 && age <= 1.1 * DAY_MS) return given;
  return new Date(Math.floor(now.getTime() / DAY_MS) * DAY_MS);
}

export function homeRoutes(app: Hono<Env>, { db, tutor, currentUser }: Deps) {
  // `today` is the browser's local date, and `dayStart` its local midnight as a timestamp.
  app.get("/courses/:id/home", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const course = await ownedCourse(db, user.id, c.req.param("id"));
    if (!course) return c.json({ error: "Not found" }, 404);
    const now = new Date();
    const [study, times, exams] = await Promise.all([
      loadCourseStudy(db, user.id, course, c.req.query("today"), now),
      recentTimes(db, user.id),
      examFiles(db, user.id, course.id),
    ]);
    const { skillList, candidates, progress, plan, exam, scoped, sessionCandidates } = study;

    const open = candidates
      .filter((q) => q.openAttemptId)
      .sort((a, b) => b.openUpdatedAt!.getTime() - a.openUpdatedAt!.getTime())[0];
    const daysLeft = plan.exam?.daysLeft ?? null;
    const finalReview = daysLeft !== null && daysLeft <= 1;
    // The last review is about this exam only, ranked by what it's worth, in either mode.
    const allowed =
      finalReview && plan.examScope
        ? new Set([...plan.examScope].filter((id) => !plan.allowed || plan.allowed.has(id)))
        : plan.allowed;
    const sessions = planSessions(
      skillList,
      progress,
      candidates,
      now,
      {
        allowed,
        weights: finalReview ? plan.examWeights : plan.weights,
        exam,
        weekOf: plan.mode === "study_along" ? plan.weekOf : null,
      },
      { pace: minutesPerStep(times), finalReview, canWrite: tutor !== null, resumeId: open?.id ?? null },
    );
    const dayStart = startOfDay(c.req.query("dayStart"), now);
    const drafts = exams.reduce((sum, e) => sum + e.drafts, 0);
    const state = homeState({
      practicable: candidates.length,
      inMode: sessionCandidates.length,
      exams: { uploaded: exams.length, splitting: exams.filter((e) => e.status === "running").length, drafts },
      resumeAt: open?.openUpdatedAt ?? null,
      daysLeft,
      sessions,
      reviewsReady: sessions.some((s) => s.reviews > 0),
      finishedToday: candidates.some((q) => q.lastFinishedAt && q.lastFinishedAt >= dayStart),
      now,
    });

    const [resume, readiness] = await Promise.all([
      open ? resumeInfo(db, user.id, open.openAttemptId!) : null,
      courseReadiness(db, user.id, skillList, candidates, plan, progress, now),
    ]);
    const nameOf = new Map(skillList.map((s) => [s.id, s.name]));
    const toCheck = exams.find((e) => e.drafts > 0);
    return c.json({
      state,
      exam: plan.exam && { name: plan.exam.name, daysLeft: plan.exam.daysLeft },
      sessions: sessions.map(({ focusSkillId, ...s }) => {
        const p = focusSkillId ? progress.get(focusSkillId)! : null;
        return { ...s, focus: p && { name: nameOf.get(p.skillId)!, evidence: p.evidence, correct: p.correct } };
      }),
      resume,
      /** The newest exam with questions still to check, and how many. */
      toCheck: toCheck ? { documentId: toCheck.id, title: toCheck.title, questions: toCheck.drafts } : null,
      progress: {
        readiness: readiness?.score ?? null,
        mastered: [...progress.values()].filter((p) => isMastered(p.phase)).length,
        skills: skillList.length,
        due: scoped.filter((p) => isDue(p, now, exam)).length,
      },
      nextReviewAt: reviewReminder(scoped, now, exam).next?.at ?? null,
    });
  });
}

/** The course's uploads that hold questions, newest first, with how many of their questions aren't reviewed yet. */
async function examFiles(db: Db, userId: string, courseId: string) {
  return db
    .select({
      id: documents.id,
      title: documents.title,
      status: documents.extractionStatus,
      drafts: sql<number>`count(${questions.id})::int`,
    })
    .from(documents)
    .leftJoin(
      questions,
      and(eq(questions.documentId, documents.id), eq(questions.status, "draft"), eq(questions.origin, "exam")),
    )
    .where(
      and(
        eq(documents.ownerId, userId),
        eq(documents.courseId, courseId),
        notInArray(documents.kind, ["syllabus", "rubric"]),
      ),
    )
    .groupBy(documents.id)
    .orderBy(desc(documents.createdAt));
}

/** Where an unfinished attempt is from: the exam's name and the question's number, never its topic. */
async function resumeInfo(db: Db, userId: string, attemptId: string) {
  const [row] = await db
    .select({
      attemptId: attempts.id,
      label: questions.label,
      document: documents.title,
      stage: attempts.stage,
    })
    .from(attempts)
    .innerJoin(questions, eq(questions.id, attempts.questionId))
    .innerJoin(documents, eq(documents.id, questions.documentId))
    .where(and(eq(attempts.id, attemptId), eq(attempts.ownerId, userId)));
  return row ?? null;
}
