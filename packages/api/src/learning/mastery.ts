import { createEmptyCard, fsrs, generatorParameters, Rating, type Card, type Grade } from "ts-fsrs";

// Mastery and spaced review (milestone 4), as plain functions with no database
// or AI. Everything here is computed from two histories: the skill evidence
// rows (one per skill per solve step, the first time the step was checked)
// and the student's finished attempts. Nothing derived is stored, so deleting
// an attempt, or tuning a number below, changes the estimates consistently.

/**
 * Bayesian knowledge tracing (Corbett and Anderson 1995): the chance the
 * student knows a skill, updated after each piece of evidence. `guess` covers
 * a step that passes without the skill really being there (a lucky move, or a
 * lenient AI check); `slip` lets one careless mistake pass without wiping out a
 * mastered skill. With these, a new skill reaches mastery after 4 correct
 * steps in a row, more with mistakes mixed in. These are common textbook
 * starting values; they can be fitted to real data later.
 */
export const BKT = { prior: 0.1, learn: 0.1, slip: 0.1, guess: 0.25 };

/** The usual knowledge tracing threshold for "mastered". */
export const MASTERED = 0.95;

/**
 * A skill whose memory lasts this many days (FSRS stability) has moved from
 * Secure to Maintain. 21 days is the usual "mature" line in spaced repetition.
 */
const MAINTAIN_DAYS = 21;

// Whole days between reviews: a review is a full question, so same-day
// learning steps don't fit. No fuzz, so dates are predictable and testable.
const scheduler = fsrs(generatorParameters({ enable_fuzz: false, enable_short_term: false }));

export type Outcome = "correct" | "partly" | "incorrect";

export type Evidence = { skillId: string; attemptId: string; outcome: Outcome; at: Date };

export type FinishedAttempt = {
  id: string;
  finishedAt: Date;
  /** 1 (guessing) to 4 (certain). */
  confidence: number | null;
  outlineRevealed: boolean;
  hints: number;
};

/** Learn until mastered; Secure while the memory is young; Maintain once it lasts. */
export type Phase = "new" | "learn" | "secure" | "maintain";

export type SkillProgress = {
  skillId: string;
  /** Chance the student knows the skill, 0 to 1. */
  known: number;
  phase: Phase;
  evidence: number;
  correct: number;
  lastPracticedAt: Date | null;
  /** When the next spaced review is due. Null until the skill is first mastered. */
  due: Date | null;
  /** Days the memory is expected to last (FSRS stability). */
  stability: number | null;
  reviews: number;
  lapses: number;
  /** The last finished attempt with this skill had a wrong step the student felt sure about. */
  confidentMiss: boolean;
  /** When the skill last crossed into mastery: a crack repaired. Null if it never has. */
  masteredAt: Date | null;
  /** How many times it has crossed into mastery. More than 1 means it slipped and was repaired again. */
  timesMastered: number;
  /** When it was last reviewed (FSRS), for working out how well it's remembered on a given day. */
  lastReviewAt: Date | null;
};

/** One knowledge tracing update. "Partly" counts as half right. */
export function bktUpdate(known: number, outcome: Outcome) {
  const { slip, guess, learn } = BKT;
  const ifRight = (known * (1 - slip)) / (known * (1 - slip) + (1 - known) * guess);
  const ifWrong = (known * slip) / (known * slip + (1 - known) * (1 - guess));
  const posterior = outcome === "correct" ? ifRight : outcome === "incorrect" ? ifWrong : (ifRight + ifWrong) / 2;
  return posterior + (1 - posterior) * learn;
}

/**
 * How a finished attempt went for one skill, as a spaced-review grade.
 * A wrong step means it was forgotten (Again). Half-right work, a revealed
 * outline or low confidence mean it came back with effort (Hard): an unsure
 * right answer isn't secure yet. All right, certain, and no hints is Easy.
 */
export function reviewGrade(outcomes: Outcome[], attempt: FinishedAttempt): Grade {
  if (outcomes.includes("incorrect")) return Rating.Again;
  if (outcomes.includes("partly") || attempt.outlineRevealed || (attempt.confidence ?? 0) <= 2) return Rating.Hard;
  if (attempt.confidence === 4 && attempt.hints === 0) return Rating.Easy;
  return Rating.Good;
}

/**
 * Replays the history of each skill in time order. Mastery moves with every
 * piece of evidence. The first time a skill reaches mastery it gets a review
 * schedule, starting with a Good review then; after that, each finished
 * attempt that used the skill is one review, graded by `reviewGrade`.
 */
export function computeProgress(
  skillIds: string[],
  evidence: Evidence[],
  attempts: FinishedAttempt[],
): Map<string, SkillProgress> {
  const finished = new Map(attempts.map((a) => [a.id, a]));
  const bySkill = new Map<string, Evidence[]>();
  for (const e of evidence) {
    if (!bySkill.has(e.skillId)) bySkill.set(e.skillId, []);
    bySkill.get(e.skillId)!.push(e);
  }

  const result = new Map<string, SkillProgress>();
  for (const skillId of skillIds) {
    const rows = [...(bySkill.get(skillId) ?? [])].sort((a, b) => a.at.getTime() - b.at.getTime());
    // Each finished attempt that used the skill is a review, at the time it finished.
    const reviewAttempts = [...new Set(rows.map((r) => r.attemptId))]
      .map((id) => finished.get(id))
      .filter((a): a is FinishedAttempt => Boolean(a));
    type Event = { at: Date; evidence?: Evidence; review?: FinishedAttempt };
    const events: Event[] = [
      ...rows.map((r): Event => ({ at: r.at, evidence: r })),
      ...reviewAttempts.map((a): Event => ({ at: a.finishedAt, review: a })),
    ];
    events.sort((a, b) => a.at.getTime() - b.at.getTime() || (a.evidence ? -1 : 1));

    let known = BKT.prior;
    let correct = 0;
    let card: Card | null = null;
    let cardAttempt: string | null = null;
    let confidentMiss = false;
    let masteredAt: Date | null = null;
    let timesMastered = 0;
    for (const event of events) {
      if (event.evidence) {
        const was = known;
        known = bktUpdate(known, event.evidence.outcome);
        if (was < MASTERED && known >= MASTERED) {
          masteredAt = event.at;
          timesMastered++;
        }
        if (event.evidence.outcome === "correct") correct++;
        if (!card && known >= MASTERED) {
          card = scheduler.next(createEmptyCard(event.at), event.at, Rating.Good).card;
          cardAttempt = event.evidence.attemptId;
        }
      } else if (event.review) {
        const outcomes = rows.filter((r) => r.attemptId === event.review!.id).map((r) => r.outcome);
        confidentMiss = outcomes.includes("incorrect") && (event.review.confidence ?? 0) >= 3;
        // The attempt that first mastered the skill already counted as its first review.
        if (card && cardAttempt !== event.review.id) {
          card = scheduler.next(card, event.review.finishedAt, reviewGrade(outcomes, event.review)).card;
        }
      }
    }

    const phase: Phase = !rows.length
      ? "new"
      : known < MASTERED || !card
        ? "learn"
        : card.stability >= MAINTAIN_DAYS
          ? "maintain"
          : "secure";
    result.set(skillId, {
      skillId,
      known,
      phase,
      evidence: rows.length,
      correct,
      lastPracticedAt: rows.at(-1)?.at ?? null,
      due: card?.due ?? null,
      stability: card?.stability ?? null,
      reviews: card?.reps ?? 0,
      lapses: card?.lapses ?? 0,
      confidentMiss,
      masteredAt,
      timesMastered,
      lastReviewAt: card?.last_review ?? null,
    });
  }
  return result;
}

export const DAY_MS = 24 * 60 * 60 * 1000;

/** Secure or maintaining: past the mastery line, with a review schedule. */
export const isMastered = (phase: Phase) => phase === "secure" || phase === "maintain";

/**
 * When a mastered skill should next be reviewed. FSRS plans for the long run;
 * with an exam coming, a review that would land after it is pulled forward,
 * so the gap since the skill was last practiced is about 20% of the time from
 * then to the exam (the best gap found by Cepeda et al. 2008), and at least a day.
 */
export function reviewDate(p: SkillProgress, exam: Date | null = null): Date | null {
  if (!p.due) return null;
  if (!exam || !p.lastPracticedAt || p.due.getTime() <= exam.getTime()) return p.due;
  const last = p.lastPracticedAt.getTime();
  const gap = Math.max(DAY_MS, 0.2 * (exam.getTime() - last));
  return new Date(Math.min(p.due.getTime(), last + gap));
}

/**
 * The chance a mastered skill is still remembered on a given day, from the
 * FSRS forgetting curve: 1 right after a review, about 0.9 when the review
 * falls due, lower after that. Null for a skill that isn't mastered.
 */
export function recall(p: SkillProgress, at: Date): number | null {
  if (!isMastered(p.phase) || !p.stability || !p.lastReviewAt) return null;
  const days = Math.max(0, (at.getTime() - p.lastReviewAt.getTime()) / DAY_MS);
  return scheduler.model.forgettingCurve({ stability: p.stability, difficulty: 0 }, days);
}

/**
 * The chance the student gets a skill right on a given day: knowledge tracing's
 * estimate, discounted by forgetting once the skill is mastered.
 */
export const chanceRight = (p: SkillProgress, at: Date) => p.known * (recall(p, at) ?? 1);

/** A mastered skill whose review date (pulled forward for an exam, if one is given) has come. */
export const isDue = (p: SkillProgress, now = new Date(), exam: Date | null = null) =>
  isMastered(p.phase) && (reviewDate(p, exam)?.getTime() ?? Infinity) <= now.getTime();
