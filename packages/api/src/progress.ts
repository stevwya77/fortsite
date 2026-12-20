import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { Hono } from "hono";
import { schema, type Db } from "./db";
import type { CurrentUser, Env } from "./http";
import {
  examShares,
  readiness,
  readinessScore,
  reviewReminder,
  type AttemptRecord,
  type ReadinessSkill,
} from "./engagement";
import { computeProgress, DAY_MS, isDue, MASTERED, reviewDate, type SkillProgress } from "./mastery";
import { studentToday, studyPlan, type StudyPlan } from "./plan";
import { courseSkills, groupBy, ownedCourse, practicable, realStepCount } from "./queries";

// Progress (milestone 4): per-skill mastery for the skill map, and the "next up"
// list that chooses what to practice. Both are computed from the student's
// skill evidence and finished attempts by src/mastery.ts. Since milestone 5 the
// course's study mode (src/plan.ts) narrows and reorders "next up".

const { attempts, documents, questions, skillEvidence, stageResponses, stepSkills, steps } = schema;

/** A question practiced within this long isn't offered again for drilling or review. */
export const RECENT_MS = DAY_MS;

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

/**
 * Each skill's share of the next exam (or the course) for the readiness
 * estimate. Only skills a question in the bank uses count, since only they can be practiced.
 */
const readinessShares = (skillList: ReadinessSkill[], candidates: Candidate[], plan: StudyPlan) =>
  examShares(skillList, plan.examScope, plan.examWeights, new Set(candidates.flatMap((c) => c.skillIds)));

/**
 * The exam readiness estimate for the Study tab (src/engagement.ts), with the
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

export type Candidate = {
  id: string;
  label: string;
  origin: "exam" | "practice";
  realSteps: number;
  skillIds: string[];
  /** When the student last started this question (any attempt, including smaller problems). */
  lastAttemptAt: Date | null;
  /** An unfinished top-level attempt to pick up, if any. */
  openAttemptId: string | null;
  /** Whether that attempt still has its unit step to answer. */
  openUnitPending?: boolean;
};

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
    };
  });
}

const recent = (c: Candidate, now: Date) => c.lastAttemptAt !== null && now.getTime() - c.lastAttemptAt.getTime() < RECENT_MS;
const lastTime = (c: Candidate) => c.lastAttemptAt?.getTime() ?? 0;

/**
 * The question to drill one skill with: one that uses it and wasn't practiced
 * in the last day, the fewest steps first (closest to the skill on its own),
 * then the one practiced longest ago. Null when the bank has none, and the AI
 * can write one.
 */
export function pickForSkill(candidates: Candidate[], skillId: string, now = new Date(), exclude: string[] = []) {
  return (
    candidates
      .filter((c) => c.skillIds.includes(skillId) && !recent(c, now) && !exclude.includes(c.id))
      .sort((a, b) => a.realSteps - b.realSteps || lastTime(a) - lastTime(b))[0] ?? null
  );
}

export type SkillInfo = { id: string; name: string; layer: number; requires: string[]; unit?: string };

export type NextItem = {
  kind: "continue" | "review" | "learn" | "new";
  /** The question to practice, or null for a learn item the AI will write a problem for. */
  questionId: string | null;
  /** For a learn item: the skill to drill. Start it with POST /skills/:id/practice. */
  skillId: string | null;
  label: string | null;
  skillIds: string[];
  /**
   * For a question being picked up: the units it uses, foundations first, once
   * its unit step is answered. Empty otherwise, since they'd give that step away.
   */
  units: string[];
  reason: string;
  attemptId: string | null;
};

export type PlanOptions = {
  limits?: { continue: number; review: number; learn: number; new: number };
  /** Skills the session may practice. Questions that use any other skill are left out. Null for all. */
  allowed?: Set<string> | null;
  /** Cram mode: each skill's share of the exam, to rank by share times what's left to learn. */
  weights?: Map<string, number> | null;
  /** The next exam's date. Reviews that would land after it come sooner (see reviewDate). */
  exam?: Date | null;
  /** Study-along mode: the week each skill is first taught, so the newest material is tried first. */
  weekOf?: Map<string, number> | null;
};

const LIMITS = { continue: 1, review: 3, learn: 3, new: 3 };

/** Rounds a share of the exam to a whole percent for reasons, never showing 0. */
const percent = (share: number) => `${Math.max(1, Math.round(share * 100))}%`;

/**
 * What to practice next, in the order the concept doc's session builder uses:
 * anything left unfinished, then reviews that are due, then weak skills
 * (traced down to the lowest weak prerequisite), then questions not tried yet.
 * The study mode (src/plan.ts) narrows and reorders it through `options`.
 */
export function planNext(
  allSkills: SkillInfo[],
  progress: Map<string, SkillProgress>,
  allCandidates: Candidate[],
  now = new Date(),
  options: PlanOptions = {},
): NextItem[] {
  const limits = options.limits ?? LIMITS;
  const allowed = options.allowed ?? null;
  const exam = options.exam ?? null;
  const skillList = allowed ? allSkills.filter((s) => allowed.has(s.id)) : allSkills;
  const candidates = allowed ? allCandidates.filter((c) => c.skillIds.every((id) => allowed.has(id))) : allCandidates;
  const byId = new Map(skillList.map((s) => [s.id, s]));
  const name = (id: string) => byId.get(id)?.name ?? "a skill";
  const list = (ids: string[]) =>
    ids.length <= 2 ? ids.map(name).join(" and ") : `${ids.slice(0, 2).map(name).join(", ")} and ${ids.length - 2} more`;
  const known = (id: string) => progress.get(id)?.known ?? 0;
  const phase = (id: string) => progress.get(id)?.phase ?? "new";
  const weights = options.weights?.size ? options.weights : null;
  const weight = (id: string) => weights?.get(id) ?? 0;
  /** How much of the exam is still to be won on a skill. */
  const gain = (id: string) => weight(id) * (1 - known(id));
  const items: NextItem[] = [];
  const used = new Set<string>();
  // Units in course order: by their earliest skill's layer, then name.
  const unitOrder = new Map<string, number>();
  for (const s of allSkills) if (s.unit) unitOrder.set(s.unit, Math.min(unitOrder.get(s.unit) ?? Infinity, s.layer));
  const unitOf = new Map(allSkills.map((s) => [s.id, s.unit ?? ""]));
  const unitsOf = (c: Candidate) =>
    [...new Set(c.skillIds.map((id) => unitOf.get(id) ?? "").filter(Boolean))].sort(
      (a, b) => unitOrder.get(a)! - unitOrder.get(b)! || a.localeCompare(b),
    );
  const item = (c: Candidate, kind: NextItem["kind"], reason: string): NextItem => {
    used.add(c.id);
    return {
      kind,
      questionId: c.id,
      skillId: null,
      label: c.label,
      skillIds: c.skillIds,
      units: kind === "continue" && !c.openUnitPending ? unitsOf(c) : [],
      reason,
      attemptId: c.openAttemptId,
    };
  };

  // 1. Unfinished questions, most recent first, whatever the mode.
  for (const c of allCandidates
    .filter((c) => c.openAttemptId)
    .sort((a, b) => lastTime(b) - lastTime(a))
    .slice(0, limits.continue)) {
    items.push(item(c, "continue", "You started this and haven't finished it."));
  }

  // 2. Due reviews. Each pick is the question covering the most due skills, so
  // one question reviews several; ties go to the one practiced longest ago.
  const dueAt = (id: string) => reviewDate(progress.get(id)!, exam)!.getTime();
  const due = skillList
    .filter((s) => isDue(progress.get(s.id)!, now, exam))
    .sort((a, b) => dueAt(a.id) - dueAt(b.id))
    .map((s) => s.id);
  const left = new Set(due);
  let reviews = 0;
  while (left.size && reviews < limits.review) {
    const best = candidates
      .filter((c) => !used.has(c.id) && !recent(c, now))
      .map((c) => ({ c, covers: c.skillIds.filter((id) => left.has(id)) }))
      .filter((x) => x.covers.length)
      .sort((a, b) => b.covers.length - a.covers.length || lastTime(a.c) - lastTime(b.c) || a.c.realSteps - b.c.realSteps)[0];
    if (!best) break;
    for (const id of best.covers) left.delete(id);
    const early = exam && best.covers.some((id) => progress.get(id)!.due!.getTime() > now.getTime());
    items.push(item(best.c, "review", `Review due${early ? " before your exam" : ""}: ${list(best.covers)}.`));
    reviews++;
  }

  // 3. Weak skills. A weak skill that builds on another weak skill sends the
  // student down to that one first; a prerequisite never practiced gets a quick check.
  function root(id: string, seen = new Set<string>()): { id: string; via: string | null; check: boolean } {
    seen.add(id);
    // Only prerequisites the bank can practice: a skill no question uses can't be checked.
    const prereqs = (byId.get(id)?.requires ?? []).filter(
      (p) => !seen.has(p) && byId.has(p) && candidates.some((c) => c.skillIds.includes(p)),
    );
    // A prerequisite still being learned, and weaker than this skill, is the likelier gap.
    const weak = prereqs
      .filter((p) => phase(p) === "learn" && known(p) < known(id))
      .sort((a, b) => known(a) - known(b))[0];
    if (weak) {
      const deeper = root(weak, seen);
      return { ...deeper, via: deeper.via ?? id };
    }
    // A struggling skill whose prerequisite was never practiced: check that first.
    const unseen = known(id) < 0.5 ? prereqs.find((p) => phase(p) === "new") : undefined;
    if (unseen) return { id: unseen, via: id, check: true };
    return { id, via: null, check: false };
  }
  // Foundations first; in cram mode, the most exam points still to win first.
  const weakSkills = skillList
    .filter((s) => phase(s.id) === "learn")
    .sort((a, b) => (weights ? gain(b.id) - gain(a.id) : 0) || a.layer - b.layer || known(a.id) - known(b.id));
  const targets = new Map<string, { via: string | null; check: boolean }>();
  for (const s of weakSkills) {
    const r = root(s.id);
    if (!targets.has(r.id)) targets.set(r.id, { via: r.via, check: r.check });
  }
  let learn = 0;
  for (const [skillId, { via, check }] of targets) {
    if (learn >= limits.learn) break;
    const pick = pickForSkill(candidates.filter((c) => !used.has(c.id)), skillId, now);
    if (pick) used.add(pick.id);
    const pct = Math.round(known(skillId) * 100);
    let reason = check
      ? `Quick check: ${name(via!)} builds on ${name(skillId)}, which you haven't practiced yet.`
      : via
        ? `${name(via)} builds on ${name(skillId)} (${pct}% sure you know it), so start there.`
        : `Weak skill: ${name(skillId)} (${pct}% sure you know it, ${Math.round(MASTERED * 100)}% is mastered).`;
    const share = weight(via ?? skillId);
    if (share > 0) reason += ` ${name(via ?? skillId)} is worth about ${percent(share)} of the exam.`;
    items.push({
      kind: "learn",
      questionId: pick?.id ?? null,
      skillId,
      label: pick?.label ?? null,
      skillIds: pick?.skillIds ?? [skillId],
      units: [],
      reason,
      attemptId: null,
    });
    learn++;
  }

  // 4. Questions never tried: try first, then drill. Foundations first, then
  // the fewest steps; in cram mode, the most exam points to win first; in
  // study-along mode, the newest week's material first. AI-written practice
  // problems are for drilling, so they're left out.
  const layerOf = (c: Candidate) => Math.max(0, ...c.skillIds.map((id) => byId.get(id)?.layer ?? 0));
  const weekOf = options.weekOf?.size ? options.weekOf : null;
  const latestWeek = (c: Candidate) => Math.max(0, ...c.skillIds.map((id) => weekOf?.get(id) ?? 0));
  const gainOf = (c: Candidate) => c.skillIds.reduce((sum, id) => sum + gain(id), 0);
  const shareOf = (c: Candidate) => c.skillIds.reduce((sum, id) => sum + weight(id), 0);
  for (const c of candidates
    .filter((c) => !used.has(c.id) && !c.lastAttemptAt && c.origin === "exam")
    .sort(
      (a, b) =>
        (weights ? gainOf(b) - gainOf(a) : 0) ||
        (weekOf ? latestWeek(b) - latestWeek(a) : 0) ||
        layerOf(a) - layerOf(b) ||
        a.realSteps - b.realSteps,
    )
    .slice(0, limits.new)) {
    // No topic or skill names: they'd give away the question's unit step.
    let reason = "New question, not tried yet.";
    if (weights && shareOf(c) > 0) reason += ` Its skills are worth about ${percent(shareOf(c))} of the exam.`;
    else if (weekOf && latestWeek(c) > 0) reason += ` From week ${latestWeek(c)}.`;
    items.push(item(c, "new", reason));
  }
  return items;
}

type Deps = { db: Db; currentUser: CurrentUser };

export function progressRoutes(app: Hono<Env>, { db, currentUser }: Deps) {
  // Everything the Study tab shows, in one request: mastery for every skill in
  // the course (the skill map), the course's study mode and plan, and what to
  // practice next with the reason for each. `today` is the browser's local date.
  app.get("/courses/:id/progress", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const course = await ownedCourse(db, user.id, c.req.param("id"));
    if (!course) return c.json({ error: "Not found" }, 404);
    const [skillList, candidates] = await Promise.all([
      courseSkills(db, course.id),
      practiceCandidates(db, user.id, course.id),
    ]);
    const now = new Date();
    const [progress, plan] = await Promise.all([
      loadProgress(db, user.id, skillList.map((s) => s.id)),
      studyPlan(db, user.id, course, skillList, studentToday(c.req.query("today"), now)),
    ]);
    const exam = plan.exam ? new Date(`${plan.exam.date}T00:00:00Z`) : null;
    const inPlan = (id: string) => !plan.allowed || plan.allowed.has(id);
    const sessionCandidates = candidates.filter((q) => q.skillIds.every(inPlan));

    const scoped = [...progress.values()].filter((p) => inPlan(p.skillId));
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
