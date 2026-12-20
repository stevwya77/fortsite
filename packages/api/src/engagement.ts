import { chanceRight, isDue, reviewDate, type Outcome, type Phase, type SkillProgress } from "./mastery";

// Engagement (milestone 6), as plain functions with no database or AI: the
// exam readiness estimate, specific feedback on a finished question, and the
// review reminder. Every number here comes from the student's own mastery and
// history, so the only way to move one is to learn. There are no points for
// activity, no streaks to lose and nothing ranked against other students (see
// docs/decisions.md).

const DAY_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Exam readiness.

export type ReadinessSkill = { id: string; name: string; unit: string };

export type ReadinessBasis = "weights" | "equal";

/**
 * Each skill's share of the exam. With weights (a rubric or past exams) those
 * are used as they are. Without them every skill the exam covers counts the
 * same, but only skills a question in the bank uses, since the others can't
 * be practiced and would hold the estimate down for nothing.
 */
export function examShares(
  skills: ReadinessSkill[],
  scope: Set<string> | null,
  weights: Map<string, number> | null,
  practicable: Set<string>,
): { shares: Map<string, number>; basis: ReadinessBasis } | null {
  if (weights?.size) return { shares: weights, basis: "weights" };
  const counted = skills.filter((s) => (!scope || scope.has(s.id)) && practicable.has(s.id));
  if (!counted.length) return null;
  return { shares: new Map(counted.map((s) => [s.id, 1 / counted.length])), basis: "equal" };
}

/**
 * The expected share of the exam's points the student would get on a given
 * day: each skill's share times the chance they get it right then (knowledge
 * tracing, discounted by forgetting for mastered skills). 0 to 1.
 */
export function readinessScore(shares: Map<string, number>, progress: Map<string, SkillProgress>, at: Date) {
  let score = 0;
  for (const [id, share] of shares) {
    const p = progress.get(id);
    if (p) score += share * chanceRight(p, at);
  }
  return Math.min(1, score);
}

export type Readiness = {
  score: number;
  basis: ReadinessBasis;
  /** Skills counted, and how many of them the student has practiced. */
  skillCount: number;
  practiced: number;
  /** Per unit: its share of the exam and how ready the student is on it (0 to 1). */
  units: { unit: string; share: number; score: number }[];
  /** The skills with the most points still to win: share times the chance of missing them. */
  gains: { skillId: string; name: string; share: number; chance: number }[];
  /** The score a week ago, or null when there was no practice yet then. */
  weekAgo: number | null;
};

export function readiness(
  skills: ReadinessSkill[],
  found: { shares: Map<string, number>; basis: ReadinessBasis },
  progress: Map<string, SkillProgress>,
  now: Date,
  weekAgo: Map<string, SkillProgress> | null,
): Readiness {
  const byId = new Map(skills.map((s) => [s.id, s]));
  const chance = (id: string) => {
    const p = progress.get(id);
    return p ? chanceRight(p, now) : 0;
  };
  const units = new Map<string, { share: number; got: number }>();
  for (const [id, share] of found.shares) {
    const unit = byId.get(id)?.unit || "Other";
    const u = units.get(unit) ?? { share: 0, got: 0 };
    u.share += share;
    u.got += share * chance(id);
    units.set(unit, u);
  }
  const ids = [...found.shares.keys()];
  const earlier = weekAgo && [...weekAgo.values()].some((p) => p.evidence > 0);
  return {
    score: readinessScore(found.shares, progress, now),
    basis: found.basis,
    skillCount: ids.length,
    practiced: ids.filter((id) => (progress.get(id)?.evidence ?? 0) > 0).length,
    units: [...units]
      .map(([unit, u]) => ({ unit, share: u.share, score: u.share > 0 ? u.got / u.share : 0 }))
      .sort((a, b) => b.share - a.share || a.unit.localeCompare(b.unit)),
    gains: ids
      .map((id) => ({ skillId: id, name: byId.get(id)?.name ?? "A skill", share: found.shares.get(id)!, chance: chance(id) }))
      .filter((g) => g.share * (1 - g.chance) >= 0.005)
      .sort((a, b) => b.share * (1 - b.chance) - a.share * (1 - a.chance) || a.name.localeCompare(b.name))
      .slice(0, 3),
    weekAgo: earlier ? readinessScore(found.shares, weekAgo!, new Date(now.getTime() - 7 * DAY_MS)) : null,
  };
}

// ---------------------------------------------------------------------------
// Specific feedback on a finished question.

/** What one finished attempt looked like, from the student's own records. */
export type AttemptRecord = {
  id: string;
  questionId: string;
  finishedAt: Date;
  confidence: number | null;
  hints: number;
  outlineRevealed: boolean;
  /** Whether the first outline order sent was right; null if there was no outline to order. */
  outlineFirstTry: boolean | null;
  /** The question's real steps. */
  stepCount: number;
  /** The first checked result for each solve step, with the step's skills. */
  steps: { position: number; outcome: Outcome; skillIds: string[] }[];
  /** Skills of the smaller problems the student finished inside this attempt. */
  smallerSkillIds: string[];
};

const firstRight = (a: AttemptRecord) => a.steps.filter((s) => s.outcome === "correct").length;
const allRight = (a: AttemptRecord) => a.stepCount > 0 && firstRight(a) === a.stepCount;
const clean = (a: AttemptRecord) => allRight(a) && a.hints === 0 && !a.outlineRevealed;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const hintsText = (n: number) => (n === 0 ? "no hints" : plural(n, "hint"));

function nameList(names: string[]) {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/**
 * A few specific, true sentences about how a finished question went, compared
 * only with the student's own earlier work. Informational feedback raises
 * motivation and generic praise doesn't (Deci, Koestner and Ryan 2001), so
 * every note names what happened, with numbers. A question with nothing
 * notable gets no notes rather than filler. Earlier attempts that were worse
 * are never brought up.
 */
export function highlights(
  current: AttemptRecord,
  history: AttemptRecord[],
  names: Map<string, string>,
  phaseNow: (skillId: string) => Phase,
): string[] {
  const name = (id: string) => names.get(id) ?? "a skill";
  const past = history
    .filter((a) => a.id !== current.id && a.finishedAt.getTime() < current.finishedAt.getTime())
    .sort((a, b) => b.finishedAt.getTime() - a.finishedAt.getTime());
  const notes: string[] = [];
  const summary = (a: AttemptRecord) =>
    `${a.stepCount ? `${firstRight(a)} of ${plural(a.stepCount, "step")} right on the first try` : "no steps"}, ${hintsText(a.hints)}`;

  // Better than last time on this same question.
  const previous = past.find((a) => a.questionId === current.questionId);
  if (previous) {
    const more = firstRight(current) - firstRight(previous);
    if (more > 0 || (more === 0 && current.hints < previous.hints)) {
      notes.push(`Last time on this question: ${summary(previous)}. This time: ${summary(current)}.`);
    }
  }

  // A personal best: the first, or the longest, clean solve.
  if (clean(current) && past.length) {
    const cleanBefore = past.filter(clean);
    if (!cleanBefore.length) {
      notes.push("Your first question with every step right on the first try and no hints.");
    } else if (current.stepCount > Math.max(...cleanBefore.map((a) => a.stepCount))) {
      notes.push(`Your longest clean solve yet: all ${current.stepCount} steps right on the first try, with no hints.`);
    }
  }

  // A run on one skill: every step using it right on the first try, several different questions in a row.
  const skillSteps = (a: AttemptRecord, id: string) => a.steps.filter((s) => s.skillIds.includes(id));
  const runs = [...new Set(current.steps.flatMap((s) => s.skillIds))]
    .filter((id) => skillSteps(current, id).every((s) => s.outcome === "correct"))
    .map((id) => {
      // Different questions only: redoing the same one says less.
      const seen = new Set([current.questionId]);
      for (const a of past) {
        const used = skillSteps(a, id);
        if (!used.length) continue;
        if (!used.every((s) => s.outcome === "correct")) break;
        seen.add(a.questionId);
      }
      return { id, run: seen.size };
    })
    .filter((r) => r.run >= 2)
    .sort((a, b) => b.run - a.run || name(a.id).localeCompare(name(b.id)));
  if (runs[0]) {
    notes.push(`${runs[0].run} questions in a row with every ${name(runs[0].id)} step right on the first try.`);
  }

  // A run of outlines put in order on the first try.
  if (current.outlineFirstTry) {
    let run = 1;
    for (const a of past) {
      if (a.outlineFirstTry === null) continue;
      if (!a.outlineFirstTry) break;
      run++;
    }
    if (run >= 3) notes.push(`${run} outlines in a row put in order on the first try.`);
  }

  // The smaller-problem loop: stepped down, then came back.
  if (current.smallerSkillIds.length) {
    const skills = [...new Set(current.smallerSkillIds)].map(name);
    notes.push(`You stepped down to a smaller problem on ${nameList(skills)}, then came back and finished this one.`);
  }

  // Confidence against results, then where it broke.
  const misses = current.steps.filter((s) => s.outcome === "incorrect").sort((a, b) => a.position - b.position);
  const confidence = current.confidence ?? 0;
  if (confidence > 0 && confidence <= 2 && allRight(current)) {
    const skills = [...new Set(current.steps.flatMap((s) => s.skillIds))].map(name);
    notes.push(
      `You felt unsure, but every step was right on the first try${
        skills.length ? `. ${nameList(skills)} may be stronger than ${skills.length === 1 ? "it feels" : "they feel"}` : ""
      }.`,
    );
  } else if (misses[0]) {
    const miss = misses[0];
    const cracked = miss.skillIds.filter((id) => phaseNow(id) === "learn").map(name);
    if (confidence >= 3) {
      notes.push(
        `You felt sure, but step ${miss.position + 1} was off on the first try. A confident miss usually points to a mix-up rather than a gap${
          cracked.length ? `, so ${nameList(cracked)} is worth a closer look` : ""
        }.`,
      );
    } else {
      notes.push(
        `Step ${miss.position + 1} is where it broke${
          cracked.length ? `. It uses ${nameList(cracked)}, still cracked on your skill map` : ""
        }.`,
      );
    }
  }
  return notes.slice(0, 4);
}

// ---------------------------------------------------------------------------
// Review reminders.

export type Reminder = {
  /** Skills with a review ready now. */
  due: number;
  /** Whole days the longest-waiting review has been ready. 0 if it came due today. */
  waitingDays: number;
  /** The next time reviews come due (after anything due now), and how many skills then. */
  next: { at: Date; count: number } | null;
};

/**
 * When the student's next reviews are, for a reminder they can choose to set.
 * Nothing here counts days missed against them: a late review is scheduled
 * from the day it's done, and FSRS gives a late success more credit, not less.
 */
export function reviewReminder(progress: SkillProgress[], now: Date, exam: Date | null): Reminder {
  const mastered = progress.filter((p) => p.phase === "secure" || p.phase === "maintain");
  const due = mastered.filter((p) => isDue(p, now, exam));
  const oldest = Math.min(...due.map((p) => reviewDate(p, exam)!.getTime()));
  const upcoming = mastered
    .map((p) => reviewDate(p, exam))
    .filter((d): d is Date => d !== null && d.getTime() > now.getTime())
    .sort((a, b) => a.getTime() - b.getTime());
  const first = upcoming[0];
  return {
    due: due.length,
    waitingDays: due.length ? Math.max(0, Math.floor((now.getTime() - oldest) / DAY_MS)) : 0,
    next: first ? { at: first, count: upcoming.filter((d) => d.getTime() - first.getTime() < DAY_MS).length } : null,
  };
}
