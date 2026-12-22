import { DAY_MS, isDue, MASTERED, reviewDate, type SkillProgress } from "./mastery";

// What to practice next. Plain functions, no database: history.ts loads the
// candidates and mastery, and scheduling.ts turns the course's study mode into
// the options that narrow and reorder the list.

/** A question practiced within this long isn't offered again for drilling or review. */
export const RECENT_MS = DAY_MS;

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
  /** When that attempt was last worked on. */
  openUpdatedAt?: Date | null;
  /** When the student last finished this question (not counting smaller problems). */
  lastFinishedAt?: Date | null;
};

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
 * The study mode (scheduling.ts) narrows and reorders it through `options`.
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
