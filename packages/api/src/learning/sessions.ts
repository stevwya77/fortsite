import { DAY_MS } from "./mastery";
import { planNext, type Candidate, type NextItem, type PlanOptions } from "./recommendations";

// The Home page: a study session that fits the time the student has, and which
// one action to put in front of them. Plain functions, no database: history.ts
// loads the inputs and routes/home.ts puts them together.

/** The session lengths Home offers, in minutes. */
export const SESSION_MINUTES = [10, 25, 45] as const;

/** Minutes per solution step until the student has enough finished questions to use their own pace. */
export const DEFAULT_PACE = 2.5;
/** Steps to expect in a problem the AI hasn't written yet. */
const WRITTEN_STEPS = 3;
/** A question left open longer than this says nothing about pace: the student was away. */
const LONGEST_SITTING_MS = 90 * 60 * 1000;
/** Fewer timed questions than this isn't a pace yet. */
const PACE_SAMPLES = 3;
/** How far past the chosen time a session may run, so a question that nearly fits isn't dropped. */
const TOLERANCE = 1.2;
/** An unfinished question is Home's main action if it was worked on this recently. */
export const RESUME_MS = 3 * DAY_MS;

export type TimedAttempt = { startedAt: Date; finishedAt: Date; steps: number };

/** The student's usual minutes per step: the median of recent questions finished in one sitting. */
export function minutesPerStep(recent: TimedAttempt[]) {
  const paces = recent
    .map((a) => ({ ms: a.finishedAt.getTime() - a.startedAt.getTime(), steps: a.steps }))
    .filter((a) => a.steps > 0 && a.ms > 0 && a.ms <= LONGEST_SITTING_MS)
    .map((a) => a.ms / 60_000 / a.steps)
    .sort((a, b) => a - b);
  return paces.length < PACE_SAMPLES ? DEFAULT_PACE : paces[Math.floor(paces.length / 2)]!;
}

export type SessionItem = Pick<NextItem, "questionId" | "skillId"> & { kind: "review" | "learn" | "new" };

export type Session = {
  /** The length the student picks. */
  minutes: number;
  /** About how long these questions take at the student's pace. */
  estimate: number;
  items: SessionItem[];
  reviews: number;
  /** The weak skill the session drills first, if any. */
  focusSkillId: string | null;
};

/**
 * Picks questions for the time available: due reviews and weak skills take
 * turns, then questions not tried yet, each kind in planNext's order. Always
 * at least one question, the shortest, even when nothing fits. Null when
 * there's nothing to practice.
 */
export function buildSession(items: SessionItem[], minutes: number, minutesOf: (item: SessionItem) => number): Session | null {
  if (!items.length) return null;
  const reviews = items.filter((i) => i.kind === "review");
  const learn = items.filter((i) => i.kind === "learn");
  const ordered: SessionItem[] = [];
  for (let i = 0; i < Math.max(reviews.length, learn.length); i++) {
    if (reviews[i]) ordered.push(reviews[i]!);
    if (learn[i]) ordered.push(learn[i]!);
  }
  ordered.push(...items.filter((i) => i.kind === "new"));

  const chosen: SessionItem[] = [];
  let total = 0;
  for (const item of ordered) {
    if (total + minutesOf(item) > minutes * TOLERANCE) continue;
    chosen.push(item);
    total += minutesOf(item);
  }
  if (!chosen.length) {
    const shortest = ordered.reduce((a, b) => (minutesOf(b) < minutesOf(a) ? b : a));
    chosen.push(shortest);
    total = minutesOf(shortest);
  }
  return {
    minutes,
    estimate: Math.max(1, Math.round(total)),
    items: chosen,
    reviews: chosen.filter((i) => i.kind === "review").length,
    focusSkillId: chosen.find((i) => i.kind === "learn")?.skillId ?? null,
  };
}

/**
 * One session per length in SESSION_MINUTES, from the same picks as "next up".
 * A final review leaves out questions never tried, unless there's nothing else.
 */
export function planSessions(
  skills: Parameters<typeof planNext>[0],
  progress: Parameters<typeof planNext>[1],
  candidates: Candidate[],
  now: Date,
  options: Omit<PlanOptions, "limits">,
  { pace, finalReview, canWrite, resumeId }: {
    pace: number;
    finalReview: boolean;
    /** Whether the AI can write a problem when the bank has none for a skill. */
    canWrite: boolean;
    /** The unfinished question Home offers separately. */
    resumeId: string | null;
  },
): Session[] {
  // Enough of each kind to fill the longest session.
  const pick = (untried: number) =>
    planNext(skills, progress, candidates.filter((c) => c.id !== resumeId), now, {
      ...options,
      limits: { continue: 0, review: 6, learn: 6, new: untried },
    }).filter((i) => i.questionId || canWrite) as SessionItem[];
  let items = pick(finalReview ? 0 : 6);
  if (!items.length) items = pick(6);

  const steps = new Map(candidates.map((c) => [c.id, c.realSteps]));
  const minutesOf = (i: SessionItem) => pace * (i.questionId ? steps.get(i.questionId)! : WRITTEN_STEPS);
  return SESSION_MINUTES.map((m) => buildSession(items, m, minutesOf)).filter((s) => s !== null);
}

/** What Home puts in front of the student. */
export type HomeState =
  | "upload" // no exam uploaded yet
  | "split" // an exam is uploaded but not split into questions
  | "splitting" // the AI is working on it
  | "check_questions" // questions were found, and none is reviewed yet
  | "held_back" // the study mode leaves out everything in the bank
  | "resume" // an unfinished question
  | "final_review" // the exam is today or tomorrow
  | "session"
  | "caught_up";

/** The one main action that fits where the student is. */
export function homeState(s: {
  /** Questions the student can practice, in the course and in the current mode. */
  practicable: number;
  inMode: number;
  exams: { uploaded: number; splitting: number; drafts: number };
  /** When the unfinished question was last worked on, or null without one. */
  resumeAt: Date | null;
  /** Days until the next exam, or null without one. */
  daysLeft: number | null;
  sessions: Session[];
  /** A due review can be practiced now. */
  reviewsReady: boolean;
  finishedToday: boolean;
  now: Date;
}): HomeState {
  if (!s.practicable) {
    if (s.exams.drafts) return "check_questions";
    if (s.exams.splitting) return "splitting";
    return s.exams.uploaded ? "split" : "upload";
  }
  const ready = s.sessions.length > 0;
  if (ready && s.daysLeft !== null && s.daysLeft <= 1) return "final_review";
  if (s.resumeAt && (!ready || s.now.getTime() - s.resumeAt.getTime() < RESUME_MS)) return "resume";
  if (!ready) return s.inMode ? "caught_up" : "held_back";
  // Weak skills and new questions could fill any day, so a day's work is done
  // once its reviews are and a question was finished.
  if (s.finishedToday && !s.reviewsReady) return "caught_up";
  return "session";
}
