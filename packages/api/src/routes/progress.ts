import type { Hono } from "hono";
import type { Db } from "../db";
import type { CurrentUser, Env } from "../http";
import { reviewReminder } from "../learning/engagement";
import { courseReadiness, loadCourseStudy } from "../learning/history";
import { DAY_MS, isDue, MASTERED, reviewDate } from "../learning/mastery";
import { planNext } from "../learning/recommendations";
import { ownedCourse } from "../queries";

// The Progress page: per-skill mastery for the skill map, and the "next up" list.

type Deps = { db: Db; currentUser: CurrentUser };

export function progressRoutes(app: Hono<Env>, { db, currentUser }: Deps) {
  // Everything the Progress page shows, in one request: mastery for every skill in
  // the course (the skill map), the course's study mode and plan, and what to
  // practice next with the reason for each. `today` is the browser's local date.
  app.get("/courses/:id/progress", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const course = await ownedCourse(db, user.id, c.req.param("id"));
    if (!course) return c.json({ error: "Not found" }, 404);
    const now = new Date();
    const { skillList, candidates, progress, plan, exam, inPlan, scoped, sessionCandidates } = await loadCourseStudy(
      db,
      user.id,
      course,
      c.req.query("today"),
      now,
    );
    const readinessEstimate = await courseReadiness(db, user.id, skillList, candidates, plan, progress, now);
    const weekAgo = now.getTime() - 7 * DAY_MS;

    const questionCount = new Map<string, number>();
    for (const q of candidates) for (const id of q.skillIds) questionCount.set(id, (questionCount.get(id) ?? 0) + 1);
    return c.json({
      mastered: MASTERED,
      plan: {
        mode: plan.mode,
        today: plan.today,
        exam: plan.exam,
        hasSyllabus: plan.hasSyllabus,
        weekCount: plan.weekCount,
        currentWeek: plan.currentWeek,
        weightSource: plan.weightSource,
        /** Skills held back: not taught yet (study-along), or not on the next exam (cram). */
        heldBack: skillList.filter((s) => !inPlan(s.id)).length,
      },
      skills: skillList.map((s) => {
        const p = progress.get(s.id)!;
        return {
          skillId: s.id,
          known: p.known,
          phase: p.phase,
          evidence: p.evidence,
          correct: p.correct,
          lastPracticedAt: p.lastPracticedAt,
          due: reviewDate(p, exam),
          overdue: isDue(p, now, exam),
          stability: p.stability,
          reviews: p.reviews,
          lapses: p.lapses,
          confidentMiss: p.confidentMiss,
          questionCount: questionCount.get(s.id) ?? 0,
          week: plan.weekOf.get(s.id) ?? null,
          inPlan: inPlan(s.id),
          examShare: plan.weights?.get(s.id) ?? null,
          masteredAt: p.masteredAt,
          /** Crossed into mastery in the last 7 days and still there: a crack repaired this week. */
          repairedThisWeek: p.phase !== "learn" && p.masteredAt !== null && p.masteredAt.getTime() >= weekAgo,
        };
      }),
      /** The exam readiness estimate (next exam, or the whole course without one). */
      readiness: readinessEstimate,
      /** When reviews are ready, for a reminder the student can choose to set. Only skills in this mode. */
      reminder: reviewReminder(scoped, now, exam),
      next: {
        items: planNext(skillList, progress, candidates, now, {
          allowed: plan.allowed,
          weights: plan.weights,
          exam,
          weekOf: plan.mode === "study_along" ? plan.weekOf : null,
        }),
        counts: {
          due: scoped.filter((p) => isDue(p, now, exam)).length,
          weak: scoped.filter((p) => p.phase === "learn").length,
          untried: sessionCandidates.filter((q) => !q.lastAttemptAt && q.origin === "exam").length,
          practicable: sessionCandidates.length,
        },
      },
    });
  });
}
