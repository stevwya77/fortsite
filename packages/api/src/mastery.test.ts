import { describe, expect, test } from "bun:test";
import { Rating } from "ts-fsrs";
import { bktUpdate, BKT, computeProgress, isDue, MASTERED, reviewGrade, type Evidence, type FinishedAttempt } from "./learning/mastery";
import { planNext, RECENT_MS, type Candidate, type SkillInfo } from "./learning/recommendations";

const DAY = 24 * 60 * 60 * 1000;
const t0 = new Date("2027-01-04T12:00:00Z");
const at = (days: number, minutes = 0) => new Date(t0.getTime() + days * DAY + minutes * 60_000);

function attempt(id: string, finishedAt: Date, extra: Partial<FinishedAttempt> = {}): FinishedAttempt {
  return { id, finishedAt, confidence: 3, outlineRevealed: false, hints: 0, ...extra };
}

describe("knowledge tracing", () => {
  test("a new skill is mastered after about four right steps in a row", () => {
    let known = BKT.prior;
    const path: number[] = [];
    for (let i = 0; i < 5; i++) path.push((known = bktUpdate(known, "correct")));
    expect(path[2]!).toBeLessThan(MASTERED);
    expect(path[3]!).toBeGreaterThanOrEqual(MASTERED);
  });

  test("one slip doesn't wipe out a mastered skill, and half-right sits between", () => {
    const wrong = bktUpdate(0.97, "incorrect");
    expect(wrong).toBeGreaterThan(0.7);
    expect(wrong).toBeLessThan(MASTERED);
    const partly = bktUpdate(0.5, "partly");
    expect(partly).toBeGreaterThan(bktUpdate(0.5, "incorrect"));
    expect(partly).toBeLessThan(bktUpdate(0.5, "correct"));
  });
});

describe("review grades", () => {
  const a = (extra: Partial<FinishedAttempt> = {}) => attempt("a", t0, extra);
  test("wrong is Again, shaky is Hard, sure and unaided is Easy", () => {
    expect(reviewGrade(["correct", "incorrect"], a())).toBe(Rating.Again);
    expect(reviewGrade(["correct", "partly"], a())).toBe(Rating.Hard);
    expect(reviewGrade(["correct"], a({ outlineRevealed: true }))).toBe(Rating.Hard);
    expect(reviewGrade(["correct"], a({ confidence: 2 }))).toBe(Rating.Hard);
    expect(reviewGrade(["correct"], a({ confidence: 3 }))).toBe(Rating.Good);
    expect(reviewGrade(["correct"], a({ confidence: 4 }))).toBe(Rating.Easy);
    expect(reviewGrade(["correct"], a({ confidence: 4, hints: 1 }))).toBe(Rating.Good);
  });
});

describe("progress from history", () => {
  const right = (attemptId: string, when: Date): Evidence => ({ skillId: "s", attemptId, outcome: "correct", at: when });

  test("a skill with no evidence is new, and weak until mastered", () => {
    const p = computeProgress(["s", "t"], [right("a1", at(0))], [attempt("a1", at(0, 30))]);
    expect(p.get("t")!.phase).toBe("new");
    expect(p.get("s")!.phase).toBe("learn");
    expect(p.get("s")!.due).toBeNull();
  });

  test("mastery starts a review schedule; reviews space out, and a miss brings it back sooner", () => {
    // Day 0: four right steps across two attempts. Mastered during a2.
    const evidence = [right("a1", at(0, 1)), right("a1", at(0, 2)), right("a2", at(0, 40)), right("a2", at(0, 41))];
    const attempts = [attempt("a1", at(0, 10)), attempt("a2", at(0, 50))];
    const mastered = computeProgress(["s"], evidence, attempts).get("s")!;
    expect(mastered.phase).toBe("secure");
    expect(mastered.reviews).toBe(1);
    const firstGap = (mastered.due!.getTime() - at(0, 41).getTime()) / DAY;
    expect(firstGap).toBeGreaterThanOrEqual(1);
    expect(isDue(mastered, at(0, 60))).toBe(false);
    expect(isDue(mastered, mastered.due!)).toBe(true);

    // A good review when due pushes the next one further out.
    const reviewDay = Math.ceil(firstGap) + 1;
    const good = computeProgress(
      ["s"],
      [...evidence, right("a3", at(reviewDay))],
      [...attempts, attempt("a3", at(reviewDay, 10))],
    ).get("s")!;
    expect(good.reviews).toBe(2);
    const secondGap = (good.due!.getTime() - at(reviewDay, 10).getTime()) / DAY;
    expect(secondGap).toBeGreaterThan(firstGap);

    // A miss instead: a lapse, and the next review comes sooner.
    const miss = computeProgress(
      ["s"],
      [...evidence, { skillId: "s", attemptId: "a3", outcome: "incorrect", at: at(reviewDay) }],
      [...attempts, attempt("a3", at(reviewDay, 10), { confidence: 4 })],
    ).get("s")!;
    expect(miss.lapses).toBe(1);
    expect(miss.due!.getTime()).toBeLessThan(good.due!.getTime());
    expect(miss.confidentMiss).toBe(true);
  });

  test("unfinished attempts move mastery but aren't reviews", () => {
    const evidence = [1, 2, 3, 4].map((m) => right("open", at(0, m)));
    const p = computeProgress(["s"], evidence, []).get("s")!;
    expect(p.known).toBeGreaterThanOrEqual(MASTERED);
    expect(p.reviews).toBe(1);
  });
});

describe("choosing what's next", () => {
  const skills: SkillInfo[] = [
    { id: "logic", name: "Logic", layer: 1, requires: [] },
    { id: "sets", name: "Sets", layer: 1, requires: [] },
    { id: "induction", name: "Induction", layer: 2, requires: ["logic"] },
    { id: "dfa", name: "DFAs", layer: 3, requires: ["sets"] },
  ];
  const q = (id: string, skillIds: string[], extra: Partial<Candidate> = {}): Candidate => ({
    id,
    label: id,
    origin: "exam",
    realSteps: 3,
    skillIds,
    lastAttemptAt: null,
    openAttemptId: null,
    ...extra,
  });
  const now = at(30);
  const long = at(0);

  function progress(spec: Record<string, { known?: number; phase: "new" | "learn" | "secure" | "maintain"; due?: Date }>) {
    return new Map(
      skills.map((s) => {
        const p = spec[s.id] ?? { phase: "new" as const };
        return [
          s.id,
          {
            skillId: s.id,
            known: p.known ?? (p.phase === "learn" ? 0.5 : p.phase === "new" ? 0.2 : 0.97),
            phase: p.phase,
            evidence: p.phase === "new" ? 0 : 3,
            correct: 0,
            lastPracticedAt: null,
            due: p.due ?? null,
            stability: null,
            reviews: 0,
            lapses: 0,
            confidentMiss: false,
            masteredAt: null,
            timesMastered: 0,
            lastReviewAt: null,
          },
        ];
      }),
    );
  }

  test("unfinished first, then a review covering the most due skills, then new questions", () => {
    const items = planNext(
      skills,
      progress({ logic: { phase: "secure", due: at(29) }, sets: { phase: "maintain", due: at(28) } }),
      [
        q("open", ["dfa"], { openAttemptId: "att", lastAttemptAt: at(29) }),
        q("logicOnly", ["logic"], { lastAttemptAt: long }),
        q("both", ["logic", "sets"], { lastAttemptAt: long }),
        q("fresh", ["induction"]),
        q("aiPractice", ["induction"], { origin: "practice" }),
      ],
      now,
    );
    expect(items.map((i) => [i.kind, i.questionId])).toEqual([
      ["continue", "open"],
      ["review", "both"],
      ["new", "fresh"],
    ]);
    expect(items[1]!.reason).toContain("Logic");
    expect(items[1]!.reason).toContain("Sets");
  });

  test("a weak skill sends the student to its weak prerequisite first", () => {
    const items = planNext(
      skills,
      progress({ induction: { phase: "learn", known: 0.4 }, logic: { phase: "learn", known: 0.3 } }),
      [q("big", ["logic", "induction"], { lastAttemptAt: long, realSteps: 5 }), q("small", ["logic"], { lastAttemptAt: long, realSteps: 2 })],
      now,
    );
    const learn = items.filter((i) => i.kind === "learn");
    expect(learn).toHaveLength(1);
    expect(learn[0]!.skillId).toBe("logic");
    expect(learn[0]!.questionId).toBe("small");
    // Induction isn't drilled until Logic, which it builds on, is solid.
    expect(learn[0]!.reason).toContain("Logic");
  });

  test("a prerequisite the student knows better than the skill isn't the gap", () => {
    const items = planNext(
      skills,
      progress({ induction: { phase: "learn", known: 0.2 }, logic: { phase: "learn", known: 0.9 } }),
      [q("i", ["induction"], { lastAttemptAt: long }), q("l", ["logic"], { lastAttemptAt: long })],
      now,
    );
    expect(items.filter((i) => i.kind === "learn").map((i) => i.skillId)).toEqual(["logic", "induction"]);
  });

  test("a prerequisite never practiced gets a quick check, if the bank has a question for it", () => {
    const weakDfa = progress({ dfa: { phase: "learn", known: 0.3 } });
    const withSets = planNext(skills, weakDfa, [q("d", ["dfa"], { lastAttemptAt: long }), q("s", ["sets"])], now);
    expect(withSets.find((i) => i.kind === "learn")).toMatchObject({ skillId: "sets", questionId: "s" });
    expect(withSets.find((i) => i.kind === "learn")!.reason).toContain("Quick check");

    // No question uses Sets, so it can't be checked: drill the DFA skill itself.
    const without = planNext(skills, weakDfa, [q("d", ["dfa"], { lastAttemptAt: long })], now);
    expect(without.find((i) => i.kind === "learn")).toMatchObject({ skillId: "dfa", questionId: "d" });
  });

  test("questions practiced in the last day aren't offered to drill; the AI writes one instead", () => {
    const items = planNext(
      skills,
      progress({ logic: { phase: "learn" } }),
      [q("justDone", ["logic"], { lastAttemptAt: new Date(now.getTime() - RECENT_MS / 2) })],
      now,
    );
    expect(items).toEqual([expect.objectContaining({ kind: "learn", skillId: "logic", questionId: null })]);
  });
});
