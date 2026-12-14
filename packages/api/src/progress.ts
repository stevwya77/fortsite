import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { Hono } from "hono";
import { schema, type Db } from "./db";
import { UUID, type Env } from "./http";
import { computeProgress, isDue, MASTERED, type SkillProgress } from "./mastery";

// Progress (milestone 4): per-skill mastery for the pyramid, and the "next up"
// list that chooses what to practice. Both are computed from the student's
// skill evidence and finished attempts by src/mastery.ts.

const { attempts, courses, documents, questions, skills, skillEvidence, skillPrerequisites, stageResponses, stepSkills, steps } =
  schema;

/** A question practiced within this long isn't offered again for drilling or review. */
export const RECENT_MS = 24 * 60 * 60 * 1000;

/** Mastery for some of a student's skills, optionally ignoring one attempt's evidence. */
export async function loadProgress(db: Db, userId: string, skillIds: string[], options: { without?: string } = {}) {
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
  const evidence = options.without ? rows.filter((r) => r.attemptId !== options.without) : rows;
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
    finished.map((a) => ({ ...a, finishedAt: a.finishedAt! })),
  );
}

export type Candidate = {
  id: string;
  label: string;
  topic: string | null;
  origin: "exam" | "practice";
  realSteps: number;
  skillIds: string[];
  /** When the student last started this question (any attempt, including smaller problems). */
  lastAttemptAt: Date | null;
  /** An unfinished top-level attempt to pick up, if any. */
  openAttemptId: string | null;
};

/** Every question in the course the student can practice, with its skills and history. */
export async function practiceCandidates(db: Db, userId: string, courseId: string): Promise<Candidate[]> {
  const realSteps = sql<number>`(select count(*)::int from ${steps} where ${steps.questionId} = ${questions.id} and not ${steps.isDecoy})`;
  const rows = await db
    .select({
      id: questions.id,
      label: questions.label,
      topic: questions.topic,
      origin: questions.origin,
      realSteps,
    })
    .from(questions)
    .innerJoin(documents, eq(documents.id, questions.documentId))
    .where(
      and(
        eq(questions.ownerId, userId),
        eq(documents.courseId, courseId),
        sql`(${questions.status} = 'reviewed' or ${questions.origin} = 'practice')`,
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
    })
    .from(attempts)
    .where(and(eq(attempts.ownerId, userId), inArray(attempts.questionId, ids)));
  return usable.map((r) => {
    const mine = tried.filter((t) => t.questionId === r.id);
    const open = mine
      .filter((t) => !t.finishedAt && !t.parentAttemptId)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())[0];
    const last = mine.reduce<Date | null>((m, t) => (!m || t.createdAt > m ? t.createdAt : m), null);
    return {
      ...r,
      skillIds: tags.filter((t) => t.questionId === r.id).map((t) => t.skillId),
      lastAttemptAt: last,
      openAttemptId: open?.id ?? null,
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

export type SkillInfo = { id: string; name: string; layer: number; requires: string[] };

export type NextItem = {
  kind: "continue" | "review" | "learn" | "new";
  /** The question to practice, or null for a learn item the AI will write a problem for. */
  questionId: string | null;
  /** For a learn item: the skill to drill. Start it with POST /skills/:id/practice. */
  skillId: string | null;
  label: string | null;
  topic: string | null;
  skillIds: string[];
  reason: string;
  attemptId: string | null;
};

/**
 * What to practice next, in the order the concept doc's session builder uses:
 * anything left unfinished, then reviews that are due, then weak skills
 * (traced down to the lowest weak prerequisite), then questions not tried yet.
 */
export function planNext(
  skillList: SkillInfo[],
  progress: Map<string, SkillProgress>,
  candidates: Candidate[],
  now = new Date(),
  limits = { continue: 1, review: 3, learn: 3, new: 3 },
): NextItem[] {
  const byId = new Map(skillList.map((s) => [s.id, s]));
  const name = (id: string) => byId.get(id)?.name ?? "a skill";
  const list = (ids: string[]) =>
    ids.length <= 2 ? ids.map(name).join(" and ") : `${ids.slice(0, 2).map(name).join(", ")} and ${ids.length - 2} more`;
  const items: NextItem[] = [];
  const used = new Set<string>();
  const item = (c: Candidate, kind: NextItem["kind"], reason: string): NextItem => {
    used.add(c.id);
    return {
      kind,
      questionId: c.id,
      skillId: null,
      label: c.label,
      topic: c.topic,
      skillIds: c.skillIds,
      reason,
      attemptId: c.openAttemptId,
    };
  };

  // 1. Unfinished questions, most recent first.
  for (const c of candidates
    .filter((c) => c.openAttemptId)
    .sort((a, b) => lastTime(b) - lastTime(a))
    .slice(0, limits.continue)) {
    items.push(item(c, "continue", "You started this and haven't finished it."));
  }

  // 2. Due reviews. Each pick is the question covering the most due skills, so
  // one question reviews several; ties go to the one practiced longest ago.
  const due = skillList
    .filter((s) => isDue(progress.get(s.id)!, now))
    .sort((a, b) => progress.get(a.id)!.due!.getTime() - progress.get(b.id)!.due!.getTime())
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
    items.push(item(best.c, "review", `Review due: ${list(best.covers)}.`));
    reviews++;
  }

  // 3. Weak skills. A weak skill that builds on another weak skill sends the
  // student down to that one first; a prerequisite never practiced gets a quick check.
  const known = (id: string) => progress.get(id)?.known ?? 0;
  const phase = (id: string) => progress.get(id)?.phase ?? "new";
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
  const weakSkills = skillList
    .filter((s) => phase(s.id) === "learn")
    .sort((a, b) => a.layer - b.layer || known(a.id) - known(b.id));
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
    const reason = check
      ? `Quick check: ${name(via!)} builds on ${name(skillId)}, which you haven't practiced yet.`
      : via
        ? `${name(via)} builds on ${name(skillId)} (${pct}% sure you know it), so start there.`
        : `Weak skill: ${name(skillId)} (${pct}% sure you know it, ${Math.round(MASTERED * 100)}% is mastered).`;
    items.push({
      kind: "learn",
      questionId: pick?.id ?? null,
      skillId,
      label: pick?.label ?? null,
      topic: pick?.topic ?? null,
      skillIds: pick?.skillIds ?? [skillId],
      reason,
      attemptId: null,
    });
    learn++;
  }

  // 4. Questions never tried: try first, then drill. Foundations first, then
  // the fewest steps. AI-written practice problems are for drilling, so they're left out.
  const layerOf = (c: Candidate) => Math.max(0, ...c.skillIds.map((id) => byId.get(id)?.layer ?? 0));
  for (const c of candidates
    .filter((c) => !used.has(c.id) && !c.lastAttemptAt && c.origin === "exam")
    .sort((a, b) => layerOf(a) - layerOf(b) || a.realSteps - b.realSteps)
    .slice(0, limits.new)) {
    items.push(item(c, "new", c.skillIds.length ? `New question using ${list(c.skillIds)}.` : "New question."));
  }
  return items;
}

/** Skills of one course, with prerequisites. */
export async function courseSkillInfo(db: Db, courseId: string): Promise<SkillInfo[]> {
  const rows = await db
    .select({ id: skills.id, name: skills.name, layer: skills.layer })
    .from(skills)
    .where(eq(skills.courseId, courseId));
  const ids = rows.map((r) => r.id);
  const prereqs = ids.length
    ? await db.select().from(skillPrerequisites).where(inArray(skillPrerequisites.skillId, ids))
    : [];
  return rows.map((r) => ({ ...r, requires: prereqs.filter((p) => p.skillId === r.id).map((p) => p.requiresSkillId) }));
}

type Deps = { db: Db; currentUser: (authUserId: string) => Promise<schema.User> };

export function progressRoutes(app: Hono<Env>, { db, currentUser }: Deps) {
  async function ownedCourse(authUserId: string, id: string) {
    if (!UUID.test(id)) return null;
    const user = await currentUser(authUserId);
    const [course] = await db
      .select()
      .from(courses)
      .where(and(eq(courses.id, id), eq(courses.ownerId, user.id)));
    return course ? { user, course } : null;
  }

  // Mastery for every skill in a course: the progress pyramid.
  app.get("/courses/:id/progress", async (c) => {
    const found = await ownedCourse(c.get("authUserId"), c.req.param("id"));
    if (!found) return c.json({ error: "Not found" }, 404);
    const skillList = await courseSkillInfo(db, found.course.id);
    const progress = await loadProgress(db, found.user.id, skillList.map((s) => s.id));
    const candidates = await practiceCandidates(db, found.user.id, found.course.id);
    const now = new Date();
    return c.json({
      mastered: MASTERED,
      skills: skillList.map((s) => {
        const p = progress.get(s.id)!;
        return {
          skillId: s.id,
          known: p.known,
          phase: p.phase,
          evidence: p.evidence,
          correct: p.correct,
          lastPracticedAt: p.lastPracticedAt,
          due: p.due,
          overdue: isDue(p, now),
          stability: p.stability,
          reviews: p.reviews,
          lapses: p.lapses,
          confidentMiss: p.confidentMiss,
          questionCount: candidates.filter((q) => q.skillIds.includes(s.id)).length,
        };
      }),
    });
  });

  // What to practice next, with the reason for each pick.
  app.get("/courses/:id/next", async (c) => {
    const found = await ownedCourse(c.get("authUserId"), c.req.param("id"));
    if (!found) return c.json({ error: "Not found" }, 404);
    const skillList = await courseSkillInfo(db, found.course.id);
    const progress = await loadProgress(db, found.user.id, skillList.map((s) => s.id));
    const candidates = await practiceCandidates(db, found.user.id, found.course.id);
    const now = new Date();
    const items = planNext(skillList, progress, candidates, now);
    const all = [...progress.values()];
    return c.json({
      items,
      counts: {
        due: all.filter((p) => isDue(p, now)).length,
        weak: all.filter((p) => p.phase === "learn").length,
        untried: candidates.filter((q) => !q.lastAttemptAt && q.origin === "exam").length,
        practicable: candidates.length,
      },
    });
  });
}
