import { eq, inArray } from "drizzle-orm";
import { schema, type Db } from "../db";
import { highlights } from "../learning/engagement";
import { isMastered } from "../learning/mastery";
import { attemptRecords, loadProgress, readinessChange } from "../learning/history";
import type { Attempt, Detail } from "./attempts";

// Mastery evidence from an attempt, and what a finished attempt changed.

const { skills, skillEvidence } = schema;

/**
 * Evidence for mastery: how a solve step went, for each skill it uses. Only
 * the first result per step and attempt counts, so retrying after feedback
 * doesn't inflate mastery, and asking for help first counts as a miss.
 * Pass the transaction that saves what the evidence comes from, so mastery
 * never counts something missing from the student's history.
 */
export async function recordEvidence(
  tx: Db,
  attempt: Attempt,
  step: Detail["real"][number],
  stepPosition: number,
  outcome: schema.SkillEvidence["outcome"],
  source: "check" | "hint" | "smaller",
) {
  const skillIds = [...new Set(step.skills.map((s) => s.skillId))];
  if (!skillIds.length) return;
  await tx
    .insert(skillEvidence)
    .values(skillIds.map((skillId) => ({ ownerId: attempt.ownerId, attemptId: attempt.id, skillId, stepPosition, outcome, source })))
    .onConflictDoNothing();
}

/** For a finished attempt: each skill it used, and its mastery before and after. */
export async function skillResults(db: Db, attempt: Attempt) {
  const used = await db
    .selectDistinct({ skillId: skillEvidence.skillId, name: skills.name })
    .from(skillEvidence)
    .innerJoin(skills, eq(skills.id, skillEvidence.skillId))
    .where(eq(skillEvidence.attemptId, attempt.id));
  const ids = used.map((u) => u.skillId);
  const [before, after] = await Promise.all([
    loadProgress(db, attempt.ownerId, ids, { without: attempt.id }),
    loadProgress(db, attempt.ownerId, ids),
  ]);
  return used
    .map((u) => {
      const b = before.get(u.skillId)!;
      const a = after.get(u.skillId)!;
      return {
        skillId: u.skillId,
        name: u.name,
        before: b.evidence ? b.known : null,
        after: a.known,
        phase: a.phase,
        // Mastered now, and wasn't before this attempt.
        mastered: a.phase !== "learn" && !isMastered(b.phase),
        // A crack repaired: the skill was being learned (or had slipped) before this attempt.
        repaired: a.phase !== "learn" && b.phase === "learn",
        // It had been mastered before, slipped, and is back.
        again: a.timesMastered > 1,
        steps: a.evidence,
        due: a.due,
      };
    })
    .sort((x, y) => x.name.localeCompare(y.name));
}

/**
 * For a finished attempt: specific notes on how it went against the
 * student's own history, and how it moved the readiness estimate.
 */
export async function reflection(db: Db, attempt: Attempt, courseId: string | null) {
  const [records, change] = await Promise.all([
    attemptRecords(db, attempt.ownerId),
    courseId ? readinessChange(db, attempt.ownerId, courseId, attempt.id) : Promise.resolve(null),
  ]);
  const current = records.find((r) => r.id === attempt.id);
  if (!current) return { highlights: [], readiness: change };
  const skillIds = [...new Set(records.flatMap((r) => [...r.steps.flatMap((s) => s.skillIds), ...r.smallerSkillIds]))];
  const [names, progress] = await Promise.all([
    skillIds.length
      ? db.select({ id: skills.id, name: skills.name }).from(skills).where(inArray(skills.id, skillIds))
      : Promise.resolve([]),
    loadProgress(db, attempt.ownerId, [...new Set(current.steps.flatMap((s) => s.skillIds))]),
  ]);
  return {
    highlights: highlights(
      current,
      records,
      new Map(names.map((n) => [n.id, n.name])),
      (id) => progress.get(id)?.phase ?? "new",
    ),
    readiness: change,
  };
}
