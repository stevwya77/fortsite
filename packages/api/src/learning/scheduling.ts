import type { schema } from "../db";
import { groupBy } from "../queries";
import { DAY_MS } from "./mastery";

// Works out from a course's plan (syllabus weeks, exams and weights) what a
// session may practice and how to rank it. Plain functions, no database:
// course-plan.ts loads and saves the plan, and recommendations.ts builds the session.

export type StudyMode = (typeof schema.studyMode.enumValues)[number];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A moment's UTC date as YYYY-MM-DD. */
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** A real calendar date written YYYY-MM-DD. */
export function isIsoDate(value: string) {
  if (!ISO_DATE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && isoDay(d) === value;
}

/** Whole days from one YYYY-MM-DD date to another. */
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/**
 * Today's date for the student, from the browser's `today` (its local date),
 * accepted when it's within a day of the server's; else the server's date.
 */
export function studentToday(param: string | undefined, now = new Date()) {
  const server = isoDay(now);
  if (param && isIsoDate(param) && Math.abs(daysBetween(server, param)) <= 1) return param;
  return server;
}

/** One syllabus week and the skills it teaches. */
export type Week = {
  id: string;
  week: number;
  startsOn: string | null;
  title: string;
  topics: string;
  skillIds: string[];
};

export type Exam = { id: string; name: string; date: string; throughWeek: number | null };

export type WeightSource = { kind: "rubric" | "exam" | "practice_exam"; documents: number; title: string | null };

/** Each skill's share of the exam (shares add up to 1), and where the shares come from. */
export type ExamWeights = { weights: Map<string, number>; source: WeightSource };

/** Exam weights from a rubric's points per skill. */
export const weightsFromRubric = (title: string, points: { skillId: string; points: number }[]): ExamWeights => ({
  weights: normalize(new Map(points.map((w) => [w.skillId, w.points]))),
  source: { kind: "rubric", documents: 1, title },
});

export type ExamQuestion = { id: string; documentId: string; points: number | null; kind: schema.Document["kind"] };

/**
 * Exam weights from past real exams, or else from practice exams. Each
 * document counts equally, each question by its points (or equally when points
 * are missing), and a question's share is split between its skills. Null when
 * no question has a skill.
 */
export function weightsFromExams(
  rows: ExamQuestion[],
  tags: { questionId: string; skillId: string }[],
): ExamWeights | null {
  const skillsOf = groupBy(tags, (t) => t.questionId);
  for (const kind of ["exam", "practice_exam"] as const) {
    const byDoc = groupBy(
      rows.filter((r) => r.kind === kind && skillsOf.has(r.id)),
      (r) => r.documentId,
    );
    if (!byDoc.size) continue;
    const weights = new Map<string, number>();
    for (const qs of byDoc.values()) {
      const pointed = qs.every((q) => (q.points ?? 0) > 0);
      const total = pointed ? qs.reduce((sum, q) => sum + q.points!, 0) : qs.length;
      for (const q of qs) {
        const share = (pointed ? q.points! : 1) / total / byDoc.size;
        const ids = skillsOf.get(q.id)!;
        for (const { skillId } of ids) weights.set(skillId, (weights.get(skillId) ?? 0) + share / ids.length);
      }
    }
    return { weights: normalize(weights), source: { kind, documents: byDoc.size, title: null } };
  }
  return null;
}

function normalize(weights: Map<string, number>) {
  const total = [...weights.values()].reduce((a, b) => a + b, 0);
  return total > 0 ? new Map([...weights].map(([id, w]) => [id, w / total])) : weights;
}

/**
 * The week each skill is first taught. A skill the syllabus doesn't list
 * takes the first week of any skill in its unit; one that still has no week
 * gets none, and is never held back, since the app can't tell when it's taught.
 */
export function weekOfSkills(weeks: Week[], skillList: { id: string; unit: string }[]) {
  const weekOf = new Map<string, number>();
  for (const w of weeks) for (const id of w.skillIds) if (!weekOf.has(id) || weekOf.get(id)! > w.week) weekOf.set(id, w.week);
  const unitWeek = new Map<string, number>();
  for (const s of skillList) {
    const w = weekOf.get(s.id);
    if (w !== undefined && s.unit && (!unitWeek.has(s.unit) || unitWeek.get(s.unit)! > w)) unitWeek.set(s.unit, w);
  }
  for (const s of skillList) if (!weekOf.has(s.id) && s.unit && unitWeek.has(s.unit)) weekOf.set(s.id, unitWeek.get(s.unit)!);
  return weekOf;
}

/** The latest week that has started by `today`, or null before the first one (or with no dates). */
function currentWeek(weeks: Week[], today: string) {
  return weeks.filter((w) => w.startsOn && w.startsOn <= today).at(-1) ?? null;
}

export type StudyPlan = {
  mode: StudyMode;
  today: string;
  /** The next exam, today or later. */
  exam: (Exam & { daysLeft: number }) | null;
  hasSyllabus: boolean;
  currentWeek: Week | null;
  weekCount: number;
  /** The first week each skill is taught. */
  weekOf: Map<string, number>;
  /** Skills this session may practice, or null for all of them. */
  allowed: Set<string> | null;
  /** Cram only: each skill's share of the exam. */
  weights: Map<string, number> | null;
  weightSource: WeightSource | null;
  /** The skills the next exam covers (by its last week), or null for all of them. Any mode. */
  examScope: Set<string> | null;
  /** Each covered skill's share of the next exam, in any mode, for the readiness estimate. Null without a source. */
  examWeights: Map<string, number> | null;
  examWeightSource: WeightSource | null;
};

/**
 * What a session may practice in the course's mode, and how to rank it.
 * Study-along: only skills from weeks that have started (once there's a
 * syllabus with dates). Cram: everything the next exam covers, ranked by
 * exam weight. In both, the next exam's date pulls reviews forward.
 */
export function buildStudyPlan(
  mode: StudyMode,
  { weeks, exams, found }: { weeks: Week[]; exams: Exam[]; found: ExamWeights | null },
  skillList: { id: string; unit: string }[],
  today: string,
): StudyPlan {
  const next = exams.find((e) => e.date >= today) ?? null;
  const exam = next ? { ...next, daysLeft: daysBetween(today, next.date) } : null;
  const weekOf = weekOfSkills(weeks, skillList);
  const now = currentWeek(weeks, today);
  const dated = weeks.some((w) => w.startsOn);

  const examScope = exam?.throughWeek
    ? new Set(skillList.filter((s) => (weekOf.get(s.id) ?? 0) <= exam.throughWeek!).map((s) => s.id))
    : null;
  // Shares are renormalized over what this exam covers.
  const scopedWeights = found
    ? normalize(new Map([...found.weights].filter(([id]) => !examScope || examScope.has(id))))
    : null;

  let allowed: Set<string> | null = null;
  if (mode === "study_along") {
    if (dated) {
      const reached = now?.week ?? 0;
      allowed = new Set(skillList.filter((s) => (weekOf.get(s.id) ?? 0) <= reached).map((s) => s.id));
    }
  } else {
    allowed = examScope;
  }
  const cram = mode === "cram";
  return {
    mode,
    today,
    exam,
    hasSyllabus: weeks.length > 0,
    currentWeek: now,
    weekCount: weeks.length,
    weekOf,
    allowed,
    weights: cram ? scopedWeights : null,
    weightSource: cram ? (found?.source ?? null) : null,
    examScope,
    examWeights: scopedWeights?.size ? scopedWeights : null,
    examWeightSource: scopedWeights?.size ? found!.source : null,
  };
}
