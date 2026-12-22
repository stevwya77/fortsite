import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { schema, type Db } from "../db";
import { courseSkills, groupBy, ownedCourse, practicable, realStepCount } from "../queries";
import { studyPlan } from "./course-plan";
import { examShares, readiness, readinessScore, type AttemptRecord, type ReadinessSkill } from "./engagement";
import { computeProgress, DAY_MS, type SkillProgress } from "./mastery";
import type { Candidate } from "./recommendations";
import { studentToday, type StudyPlan } from "./scheduling";
import type { TimedAttempt } from "./sessions";

// Loads a student's history from the database for the plain functions in this
// folder: mastery, questions they can practice, finished attempts, readiness.

const { attempts, documents, questions, skillEvidence, stageResponses, stepSkills, steps } = schema;

/**
 * Mastery for some of a student's skills, optionally ignoring one attempt's
 * evidence, or as it stood at an earlier time (`asOf`).
 */
export async function loadProgress(
  db: Db,
  userId: string,
  skillIds: string[],
  options: { without?: string; asOf?: Date } = {},
) {
  if (!skillIds.length) return new Map<string, SkillProgress>();
  const rows = await db
    .select({
      skillId: skillEvidence.skillId,
      attemptId: skillEvidence.attemptId,
      outcome: skillEvidence.outcome,
      at: skillEvidence.createdAt,
    })
    .from(skillEvidence)
    .where(and(eq(skillEvidence.ownerId, userId), inArray(skillEvidence.skillId, skillIds)));
  const asOf = options.asOf?.getTime() ?? Infinity;
  const evidence = rows.filter((r) => r.attemptId !== options.without && r.at.getTime() <= asOf);
  const attemptIds = [...new Set(evidence.map((e) => e.attemptId))];
  const hints = sql<number>`(select count(*)::int from ${stageResponses}
    where ${stageResponses.attemptId} = ${attempts.id} and ${stageResponses.kind} = 'hint')`;
  const finished = attemptIds.length
    ? await db
        .select({
          id: attempts.id,
          finishedAt: attempts.finishedAt,
          confidence: attempts.confidence,
          outlineRevealed: attempts.outlineRevealed,
          hints,
        })
        .from(attempts)
        .where(and(eq(attempts.ownerId, userId), inArray(attempts.id, attemptIds), isNotNull(attempts.finishedAt)))
    : [];
  return computeProgress(
    skillIds,
    evidence,
    finished.filter((a) => a.finishedAt!.getTime() <= asOf).map((a) => ({ ...a, finishedAt: a.finishedAt! })),
  );
}

/** What the Home and Progress pages both start from: a course's skills, bank, plan and the student's mastery. */
export async function loadCourseStudy(db: Db, userId: string, course: schema.Course, today: string | undefined, now: Date) {
  const [skillList, candidates] = await Promise.all([
    courseSkills(db, course.id),
    practiceCandidates(db, userId, course.id),
  ]);
  const [progress, plan] = await Promise.all([
    loadProgress(db, userId, skillList.map((s) => s.id)),
    studyPlan(db, userId, course, skillList, studentToday(today, now)),
  ]);
  const inPlan = (id: string) => !plan.allowed || plan.allowed.has(id);
  return {
    skillList,
    candidates,
    progress,
    plan,
    /** The next exam's day, for pulling reviews forward. */
    exam: plan.exam ? new Date(`${plan.exam.date}T00:00:00Z`) : null,
    /** Whether the course's mode lets a session use this skill. */
    inPlan,
    scoped: [...progress.values()].filter((p) => inPlan(p.skillId)),
    sessionCandidates: candidates.filter((q) => q.skillIds.every(inPlan)),
  };
}

/** The student's last finished questions with how long each took, to estimate their pace. */
export async function recentTimes(db: Db, userId: string): Promise<TimedAttempt[]> {
  const rows = await db
    .select({ startedAt: attempts.createdAt, finishedAt: attempts.finishedAt, steps: realStepCount })
    .from(attempts)
    .innerJoin(questions, eq(questions.id, attempts.questionId))
    .where(and(eq(attempts.ownerId, userId), isNull(attempts.parentAttemptId), isNotNull(attempts.finishedAt)))
    .orderBy(desc(attempts.finishedAt))
    .limit(15);
  return rows.map((r) => ({ ...r, finishedAt: r.finishedAt! }));
}

/**
 * Each skill's share of the next exam (or the course) for the readiness
 * estimate. Only skills a question in the bank uses count, since only they can be practiced.
 */
const readinessShares = (skillList: ReadinessSkill[], candidates: Candidate[], plan: StudyPlan) =>
  examShares(skillList, plan.examScope, plan.examWeights, new Set(candidates.flatMap((c) => c.skillIds)));

/**
 * The exam readiness estimate for the Study tab (engagement.ts), with the
 * score a week ago to compare against. Null when no skill can count yet.
 */
export async function courseReadiness(
  db: Db,
  userId: string,
  skillList: ReadinessSkill[],
  candidates: Candidate[],
  plan: StudyPlan,
  progress: Map<string, SkillProgress>,
  now: Date,
) {
  const found = readinessShares(skillList, candidates, plan);
  if (!found) return null;
  const weekAgo = await loadProgress(db, userId, [...found.shares.keys()], { asOf: new Date(now.getTime() - 7 * DAY_MS) });
  return readiness(skillList, found, progress, now, weekAgo);
}

/**
 * How one finished attempt moved the readiness estimate for its course: the
 * score without the attempt's evidence, and with it. Null if nothing counts yet.
 */
export async function readinessChange(db: Db, userId: string, courseId: string, attemptId: string, now = new Date()) {
  const course = await ownedCourse(db, userId, courseId);
  if (!course) return null;
  const [skillList, candidates] = await Promise.all([courseSkills(db, course.id), practiceCandidates(db, userId, course.id)]);
  const plan = await studyPlan(db, userId, course, skillList, studentToday(undefined, now));
  const found = readinessShares(skillList, candidates, plan);
  if (!found) return null;
  const ids = [...found.shares.keys()];
  const [before, after] = await Promise.all([
    loadProgress(db, userId, ids, { without: attemptId }),
    loadProgress(db, userId, ids),
  ]);
  return {
    before: readinessScore(found.shares, before, now),
    after: readinessScore(found.shares, after, now),
    exam: plan.exam?.name ?? null,
    basis: found.basis,
  };
}

/**
 * Every finished attempt of a student's, as the feedback notes need them:
 * first checked result per step (from skill evidence), hints, the first
 * outline order, and smaller problems finished inside each.
 */
export async function attemptRecords(db: Db, userId: string): Promise<AttemptRecord[]> {
  const rows = await db
    .select({
      id: attempts.id,
      questionId: attempts.questionId,
      parentAttemptId: attempts.parentAttemptId,
      focusSkillId: attempts.focusSkillId,
      finishedAt: attempts.finishedAt,
      confidence: attempts.confidence,
      outlineRevealed: attempts.outlineRevealed,
    })
    .from(attempts)
    .where(and(eq(attempts.ownerId, userId), isNotNull(attempts.finishedAt)));
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const [evidence, responses, stepCounts] = await Promise.all([
    db
      .select({
        attemptId: skillEvidence.attemptId,
        position: skillEvidence.stepPosition,
        outcome: skillEvidence.outcome,
        skillId: skillEvidence.skillId,
      })
      .from(skillEvidence)
      .where(and(eq(skillEvidence.ownerId, userId), inArray(skillEvidence.attemptId, ids))),
    db
      .select({
        attemptId: stageResponses.attemptId,
        stage: stageResponses.stage,
        kind: stageResponses.kind,
        verdict: stageResponses.verdict,
        createdAt: stageResponses.createdAt,
      })
      .from(stageResponses)
      .where(and(inArray(stageResponses.attemptId, ids), sql`${stageResponses.kind} in ('hint', 'submit')`)),
    db
      .select({ questionId: steps.questionId, count: sql<number>`count(*)::int` })
      .from(steps)
      .where(and(inArray(steps.questionId, [...new Set(rows.map((r) => r.questionId))]), eq(steps.isDecoy, false)))
      .groupBy(steps.questionId),
  ]);
  const evidenceBy = groupBy(evidence, (e) => e.attemptId);
  const responsesBy = groupBy(responses, (r) => r.attemptId);
  const children = groupBy(
    rows.filter((r) => r.parentAttemptId),
    (r) => r.parentAttemptId!,
  );
  const stepsOf = new Map(stepCounts.map((q) => [q.questionId, q.count]));
  return rows.map((r) => {
    const mine = responsesBy.get(r.id) ?? [];
    const firstOutline = mine
      .filter((x) => x.stage === "outline" && x.kind === "submit")
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())[0];
    const bySteps = groupBy(evidenceBy.get(r.id) ?? [], (e) => String(e.position));
    return {
      id: r.id,
      questionId: r.questionId,
      finishedAt: r.finishedAt!,
      confidence: r.confidence,
      hints: mine.filter((x) => x.kind === "hint").length,
      outlineRevealed: r.outlineRevealed,
      outlineFirstTry: firstOutline ? firstOutline.verdict === "correct" : null,
      stepCount: stepsOf.get(r.questionId) ?? 0,
      steps: [...bySteps.values()].map((list) => ({
        position: list[0]!.position,
        outcome: list[0]!.outcome,
        skillIds: list.map((e) => e.skillId).sort(),
      })).sort((a, b) => a.position - b.position),
      smallerSkillIds: (children.get(r.id) ?? []).flatMap((c) => (c.focusSkillId ? [c.focusSkillId] : [])),
    };
  });
}

/** Every question in the course the student can practice, with its skills and history. */
export async function practiceCandidates(db: Db, userId: string, courseId: string): Promise<Candidate[]> {
  const rows = await db
    .select({
      id: questions.id,
      label: questions.label,
      origin: questions.origin,
      realSteps: realStepCount,
    })
    .from(questions)
    .innerJoin(documents, eq(documents.id, questions.documentId))
    .where(
      and(
        eq(questions.ownerId, userId),
        eq(documents.courseId, courseId),
        practicable,
      ),
    );
  const usable = rows.filter((r) => r.realSteps > 0);
  if (!usable.length) return [];
  const ids = usable.map((r) => r.id);
  const tags = await db
    .selectDistinct({ questionId: steps.questionId, skillId: stepSkills.skillId })
    .from(steps)
    .innerJoin(stepSkills, eq(stepSkills.stepId, steps.id))
    .where(and(inArray(steps.questionId, ids), eq(steps.isDecoy, false)));
  const tried = await db
    .select({
      questionId: attempts.questionId,
      createdAt: attempts.createdAt,
      finishedAt: attempts.finishedAt,
      parentAttemptId: attempts.parentAttemptId,
      id: attempts.id,
      updatedAt: attempts.updatedAt,
      unitPending: attempts.unitPending,
    })
    .from(attempts)
    .where(and(eq(attempts.ownerId, userId), inArray(attempts.questionId, ids)));
  const tagsByQuestion = groupBy(tags, (t) => t.questionId);
  const triedByQuestion = groupBy(tried, (t) => t.questionId);
  return usable.map((r) => {
    const mine = triedByQuestion.get(r.id) ?? [];
    const open = mine
      .filter((t) => !t.finishedAt && !t.parentAttemptId)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0];
    const last = mine.reduce<Date | null>((m, t) => (!m || t.createdAt > m ? t.createdAt : m), null);
    return {
      ...r,
      skillIds: (tagsByQuestion.get(r.id) ?? []).map((t) => t.skillId),
      lastAttemptAt: last,
      openAttemptId: open?.id ?? null,
      openUnitPending: open?.unitPending ?? false,
      openUpdatedAt: open?.updatedAt ?? null,
      lastFinishedAt: mine
        .filter((t) => t.finishedAt && !t.parentAttemptId)
        .reduce<Date | null>((m, t) => (!m || t.finishedAt! > m ? t.finishedAt : m), null),
    };
  });
}
