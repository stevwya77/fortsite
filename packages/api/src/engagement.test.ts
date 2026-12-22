import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import type { Db } from "./db";
import { createLocalDb } from "./db/local";
import { examShares, highlights, readiness, reviewReminder, type AttemptRecord } from "./learning/engagement";
import type { ExtractedExam } from "./extract";
import { chanceRight, computeProgress, recall, type Evidence, type SkillProgress } from "./learning/mastery";
import { body, fakeExtractor, fakeTutor, pdf, setup } from "./test-helpers";

// Milestone 6: exam readiness, "crack repaired" moments, specific feedback and
// review reminders.

const DAY = 24 * 60 * 60 * 1000;
const t0 = new Date("2027-01-04T12:00:00Z");
const at = (days: number, minutes = 0) => new Date(t0.getTime() + days * DAY + minutes * 60_000);

function progress(skillId: string, extra: Partial<SkillProgress> = {}): SkillProgress {
  return {
    skillId,
    known: 0.1,
    phase: "new",
    evidence: 0,
    correct: 0,
    lastPracticedAt: null,
    due: null,
    stability: null,
    reviews: 0,
    lapses: 0,
    confidentMiss: false,
    masteredAt: null,
    timesMastered: 0,
    lastReviewAt: null,
    ...extra,
  };
}

describe("mastery over time", () => {
  const ev = (attemptId: string, outcome: Evidence["outcome"], when: Date): Evidence => ({ skillId: "s", attemptId, outcome, at: when });
  const done = (id: string, finishedAt: Date) => ({ id, finishedAt, confidence: 3, outlineRevealed: false, hints: 0 });

  test("records when a skill crosses into mastery, and counts a repair after a slip", () => {
    const evidence = [1, 2, 3, 4].map((m) => ev("a1", "correct", at(0, m)));
    const first = computeProgress(["s"], evidence, [done("a1", at(0, 10))]).get("s")!;
    expect(first.timesMastered).toBe(1);
    expect(first.masteredAt).toEqual(at(0, 4));

    // A wrong step a week later drops it back to learning; a right one repairs it.
    const slipped = [...evidence, ev("a2", "incorrect", at(7)), ev("a3", "correct", at(8))];
    const attempts = [done("a1", at(0, 10)), done("a2", at(7, 5)), done("a3", at(8, 5))];
    const again = computeProgress(["s"], slipped, attempts).get("s")!;
    expect(again.phase).not.toBe("learn");
    expect(again.timesMastered).toBe(2);
    expect(again.masteredAt).toEqual(at(8));
  });

  test("recall fades from 1 after a review to about 0.9 when it falls due", () => {
    const evidence = [1, 2, 3, 4].map((m) => ev("a1", "correct", at(0, m)));
    const p = computeProgress(["s"], evidence, [done("a1", at(0, 10))]).get("s")!;
    expect(recall(p, p.lastReviewAt!)).toBeCloseTo(1, 5);
    const atDue = recall(p, p.due!)!;
    expect(atDue).toBeGreaterThan(0.85);
    expect(atDue).toBeLessThan(0.95);
    expect(recall(p, at(60))!).toBeLessThan(atDue);
    // Unmastered skills don't fade: knowledge tracing already covers them.
    expect(recall(progress("t", { phase: "learn", known: 0.5 }), at(60))).toBeNull();
    expect(chanceRight(progress("t", { phase: "learn", known: 0.5 }), at(60))).toBe(0.5);
  });
});

describe("exam readiness", () => {
  const skills = [
    { id: "a", name: "Induction", unit: "Proofs" },
    { id: "b", name: "Contradiction", unit: "Proofs" },
    { id: "c", name: "DFAs", unit: "Automata" },
    { id: "d", name: "Regexes", unit: "Automata" },
  ];

  test("without weights, every skill the bank can practice counts the same", () => {
    const found = examShares(skills, null, null, new Set(["a", "b", "c"]))!;
    expect(found.basis).toBe("equal");
    expect([...found.shares.values()]).toEqual([1 / 3, 1 / 3, 1 / 3]);
    // The exam's scope narrows it; nothing practicable means no estimate.
    expect([...examShares(skills, new Set(["a"]), null, new Set(["a", "c"]))!.shares.keys()]).toEqual(["a"]);
    expect(examShares(skills, null, null, new Set())).toBeNull();
    // Weights win when there are any.
    const weights = new Map([["c", 1]]);
    expect(examShares(skills, null, weights, new Set(["a"]))).toEqual({ shares: weights, basis: "weights" });
  });

  test("is each skill's share times the chance of getting it right, with units and gains", () => {
    const shares = new Map([
      ["a", 0.5],
      ["b", 0.2],
      ["c", 0.3],
    ]);
    const map = new Map([
      ["a", progress("a", { phase: "learn", known: 0.4, evidence: 3 })],
      ["b", progress("b", { phase: "learn", known: 0.9, evidence: 5 })],
      ["c", progress("c")],
    ]);
    const r = readiness(skills, { shares, basis: "weights" }, map, at(0), null);
    expect(r.score).toBeCloseTo(0.5 * 0.4 + 0.2 * 0.9 + 0.3 * 0.1, 5);
    expect(r).toMatchObject({ basis: "weights", skillCount: 3, practiced: 2, weekAgo: null });
    expect(r.units.map((u) => u.unit)).toEqual(["Proofs", "Automata"]);
    expect(r.units[0]!.share).toBeCloseTo(0.7, 5);
    expect(r.units[0]!.score).toBeCloseTo((0.5 * 0.4 + 0.2 * 0.9) / 0.7, 5);
    // Most to win: Induction (0.5 x 0.6), then DFAs (0.3 x 0.9), then Contradiction (0.2 x 0.1).
    expect(r.gains.map((g) => g.name)).toEqual(["Induction", "DFAs", "Contradiction"]);

    // A week ago it was lower.
    const before = new Map([["a", progress("a", { phase: "learn", known: 0.2, evidence: 1 })]]);
    expect(r.weekAgo).toBeNull();
    const withHistory = readiness(skills, { shares, basis: "weights" }, map, at(0), before);
    expect(withHistory.weekAgo!).toBeLessThan(withHistory.score);
  });
});

describe("specific feedback", () => {
  const names = new Map([
    ["s", "Induction"],
    ["t", "Sets"],
  ]);
  let n = 0;
  function record(extra: Partial<AttemptRecord> = {}): AttemptRecord {
    n++;
    return {
      id: `a${n}`,
      questionId: "q1",
      finishedAt: at(n),
      confidence: 3,
      hints: 0,
      outlineRevealed: false,
      outlineFirstTry: true,
      stepCount: 2,
      steps: [
        { position: 0, outcome: "correct", skillIds: ["s"] },
        { position: 1, outcome: "correct", skillIds: ["t"] },
      ],
      smallerSkillIds: [],
      ...extra,
    };
  }
  const learning = () => "learn" as const;

  test("says nothing when there's nothing specific to say", () => {
    const only = record();
    expect(highlights(only, [only], names, learning)).toEqual([]);
  });

  test("compares with the last try at the same question, only when it went better", () => {
    const first = record({ hints: 2, steps: [{ position: 0, outcome: "incorrect", skillIds: ["s"] }, { position: 1, outcome: "correct", skillIds: ["t"] }] });
    const second = record();
    const notes = highlights(second, [first, second], names, learning);
    expect(notes[0]).toBe(
      "Last time on this question: 1 of 2 steps right on the first try, 2 hints. This time: 2 of 2 steps right on the first try, no hints.",
    );
    expect(notes).toContain("Your first question with every step right on the first try and no hints.");
    // The other way round, nothing about last time.
    const worse = highlights({ ...first, id: "x", finishedAt: at(99) }, [second], names, learning);
    expect(worse.some((note) => note.startsWith("Last time"))).toBe(false);
  });

  test("names runs on a skill and on outlines", () => {
    const history = [record({ questionId: "q2" }), record({ questionId: "q3" }), record({ questionId: "q4", steps: [{ position: 0, outcome: "correct", skillIds: ["s"] }], stepCount: 1 })];
    const notes = highlights(history.at(-1)!, history, names, learning);
    expect(notes).toContain("3 questions in a row with every Induction step right on the first try.");
    expect(notes).toContain("3 outlines in a row put in order on the first try.");
  });

  test("weighs confidence against the result, and says where it broke", () => {
    const unsure = record({ questionId: "q9", confidence: 1 });
    expect(highlights(unsure, [unsure], names, learning)).toEqual([
      "You felt unsure, but every step was right on the first try. Induction and Sets may be stronger than they feel.",
    ]);
    const missed = { position: 1, outcome: "incorrect" as const, skillIds: ["t"] };
    const sure = record({ questionId: "q8", confidence: 4, steps: [{ position: 0, outcome: "correct", skillIds: ["s"] }, missed] });
    expect(highlights(sure, [sure], names, learning)).toEqual([
      "You felt sure, but step 2 was off on the first try. A confident miss usually points to a mix-up rather than a gap, so Sets is worth a closer look.",
    ]);
    const plain = { ...sure, id: "p", confidence: 2 };
    expect(highlights(plain, [plain], names, learning)).toEqual([
      "Step 2 is where it broke. It uses Sets, still cracked on your skill map.",
    ]);
    const smaller = { ...plain, id: "m", smallerSkillIds: ["t"] };
    expect(highlights(smaller, [smaller], names, () => "secure")).toEqual([
      "You stepped down to a smaller problem on Sets, then came back and finished this one.",
      "Step 2 is where it broke.",
    ]);
  });
});

describe("review reminders", () => {
  test("counts what's ready, how long it has waited, and when the next ones come", () => {
    const now = at(10);
    const mastered = (id: string, dueDay: number) =>
      progress(id, { phase: "secure", known: 0.97, evidence: 4, due: at(dueDay), lastPracticedAt: at(0), stability: 5 });
    const r = reviewReminder(
      [mastered("a", 7), mastered("b", 9), mastered("c", 12), mastered("d", 12.5), mastered("e", 20), progress("f")],
      now,
      null,
    );
    expect(r).toEqual({ due: 2, waitingDays: 3, next: { at: at(12), count: 2 } });
    expect(reviewReminder([progress("f")], now, null)).toEqual({ due: 0, waitingDays: 0, next: null });
  });
});

// ---------------------------------------------------------------------------
// Through the routes.

let db: Db;
beforeAll(async () => {
  db = await createLocalDb();
});
beforeEach(async () => {
  await db.execute(sql`truncate table users cascade`);
});

const exam: ExtractedExam = {
  questions: [
    {
      label: "1",
      prompt: "Prove that if $n^2$ is even, then $n$ is even.",
      points: 10,
      topic: "Proofs",
      steps: [
        { outline: "Assume $n$ is odd", work: "w1", skills: ["Proof by contradiction"] },
        { outline: "Square $n = 2k + 1$", work: "w2", skills: ["Direct proof"] },
        { outline: "Reach a contradiction", work: "w3", skills: ["Proof by contradiction"] },
      ],
      decoys: [],
      exactAnswer: { kind: "none", key: "" },
    },
    {
      label: "2",
      prompt: "Prove that $\\sqrt 2$ is irrational.",
      points: 5,
      topic: "Proofs",
      steps: [
        { outline: "Assume $\\sqrt 2 = p/q$", work: "w", skills: ["Proof by contradiction"] },
        { outline: "Show $p$ and $q$ are even", work: "w", skills: ["Direct proof"] },
      ],
      decoys: [],
      exactAnswer: { kind: "none", key: "" },
    },
  ],
  newSkills: [],
};

type Ctx = ReturnType<typeof setup>;

function context() {
  const extractor = fakeExtractor();
  extractor.next = exam;
  const tutor = fakeTutor();
  return { ctx: setup(db, { extractor, tutor }), tutor };
}

async function bank(ctx: Ctx, token = "token-alex") {
  const { course } = await body(await ctx.send(token, "POST", "/courses", { name: "CS103", starter: "cs103" }));
  const { document } = await body(await ctx.upload(token, { file: pdf(), title: "Midterm", courseId: course.id }));
  await ctx.send(token, "POST", `/documents/${document.id}/extract`);
  const { questions } = await body(await ctx.send(token, "GET", `/documents/${document.id}/questions`));
  for (const q of questions) {
    await ctx.send(token, "PUT", `/questions/${q.id}`, {
      label: q.label,
      prompt: q.prompt,
      points: q.points,
      topic: q.topic,
      status: "reviewed",
      steps: q.steps.map((s: any) => ({ outline: s.outline, work: s.work, isDecoy: s.isDecoy, skillIds: s.skillIds })),
    });
  }
  const { skills } = await body(await ctx.send(token, "GET", `/courses/${course.id}`));
  const skillId = (name: string) => skills.find((s: any) => s.name === name).id as string;
  const byLabel = (label: string) => questions.find((q: any) => q.label === label);
  return { course, skillId, byLabel };
}

/** Works a question: one verdict per step, then the check and a confidence rating. */
async function work(ctx: Ctx, tutor: ReturnType<typeof fakeTutor>, questionId: string, verdicts: string[], confidence: number) {
  const view = await body(await ctx.send("token-alex", "POST", `/questions/${questionId}/attempts`, { fresh: true }));
  const id = view.attempt.id as string;
  await ctx.send("token-alex", "POST", `/attempts/${id}/unpack`, { goal: "g", givens: "g" });
  await ctx.send("token-alex", "POST", `/attempts/${id}/outline/reveal`);
  for (const [step, verdict] of verdicts.entries()) {
    tutor.feedback = { verdict: verdict as any, feedback: "." };
    await ctx.sendForm("token-alex", `/attempts/${id}/work`, { stage: "solve", step: String(step), text: "work" });
  }
  tutor.feedback = { verdict: "correct", feedback: "." };
  await ctx.sendForm("token-alex", `/attempts/${id}/work`, { stage: "check", text: "done" });
  return body(await ctx.send("token-alex", "POST", `/attempts/${id}/finish`, { confidence }));
}

async function travel(days: number) {
  const shift = sql.raw(`interval '${days} days'`);
  await db.execute(sql`update skill_evidence set created_at = created_at - ${shift}`);
  await db.execute(
    sql`update attempts set created_at = created_at - ${shift}, updated_at = updated_at - ${shift}, finished_at = finished_at - ${shift}`,
  );
}

describe("the Study tab", () => {
  test("shows readiness, repaired cracks and the next reviews, only to their owner", async () => {
    const { ctx, tutor } = context();
    const { course, byLabel, skillId } = await bank(ctx);
    const study = async (token = "token-alex", id = course.id) =>
      body(await ctx.send(token, "GET", `/courses/${id}/progress`));

    const start = await study();
    // Weighted by points on the past exam: both skills appear in both questions.
    expect(start.readiness).toMatchObject({ basis: "weights", skillCount: 2, practiced: 0, weekAgo: null });
    expect(start.readiness.score).toBeCloseTo(0.1, 5);
    expect(start.reminder).toEqual({ due: 0, waitingDays: 0, next: null });

    await work(ctx, tutor, byLabel("1").id, ["correct", "correct", "correct"], 4);
    await work(ctx, tutor, byLabel("1").id, ["correct", "correct", "correct"], 4);
    const after = await study();
    expect(after.readiness.score).toBeGreaterThan(start.readiness.score);
    expect(after.readiness.practiced).toBe(2);
    const of = (name: string) => after.skills.find((s: any) => s.skillId === skillId(name));
    expect(of("Proof by contradiction").repairedThisWeek).toBe(true);
    expect(of("Direct proof").repairedThisWeek).toBe(false);
    expect(after.reminder.due).toBe(0);
    expect(after.reminder.next.count).toBe(1);
    expect(new Date(after.reminder.next.at).getTime()).toBeGreaterThan(Date.now());

    // A month on: the review has waited, nothing is held against the student, and a week ago is on record.
    await travel(30);
    const later = await study();
    expect(later.reminder.due).toBe(1);
    expect(later.reminder.waitingDays).toBeGreaterThan(0);
    expect(later.readiness.weekAgo).not.toBeNull();
    expect(later.skills.find((s: any) => s.skillId === skillId("Proof by contradiction")).repairedThisWeek).toBe(false);

    // Sam sees none of it.
    expect((await ctx.send("token-sam", "GET", `/courses/${course.id}/progress`)).status).toBe(404);
    const sam = await bank(ctx, "token-sam");
    const samStudy = await study("token-sam", sam.course.id);
    expect(samStudy.readiness.practiced).toBe(0);
    expect(samStudy.reminder.next).toBeNull();
  });
});

describe("a finished question", () => {
  test("marks the repaired crack, notes runs, and shows readiness moving", async () => {
    const { ctx, tutor } = context();
    const { byLabel } = await bank(ctx);

    const first = await work(ctx, tutor, byLabel("1").id, ["correct", "correct", "correct"], 4);
    expect(first.reflection.highlights).toEqual([]);
    expect(first.reflection.readiness.after).toBeGreaterThan(first.reflection.readiness.before);
    expect(first.skillResults.every((s: any) => !s.repaired)).toBe(true);

    // Question 2, then question 1 again: contradiction reaches mastery after being cracked.
    await work(ctx, tutor, byLabel("2").id, ["correct", "correct"], 4);
    const second = await work(ctx, tutor, byLabel("1").id, ["correct", "correct", "correct"], 4);
    const contradiction = second.skillResults.find((s: any) => s.name === "Proof by contradiction");
    expect(contradiction).toMatchObject({ mastered: true, repaired: true, again: false, steps: 5 });
    expect(second.reflection.highlights).toEqual([
      "2 questions in a row with every Direct proof step right on the first try.",
    ]);

    // Another student can't open it.
    expect((await ctx.send("token-sam", "GET", `/attempts/${second.attempt.id}`)).status).toBe(404);
  });

  test("names the step that broke, then the improvement next time", async () => {
    const { ctx, tutor } = context();
    const { byLabel } = await bank(ctx);
    const missed = await work(ctx, tutor, byLabel("2").id, ["incorrect", "correct"], 2);
    expect(missed.reflection.highlights).toEqual([
      "Step 1 is where it broke. It uses Proof by contradiction, still cracked on your skill map.",
    ]);
    const better = await work(ctx, tutor, byLabel("2").id, ["correct", "correct"], 1);
    expect(better.reflection.highlights).toEqual([
      "Last time on this question: 1 of 2 steps right on the first try, no hints. This time: 2 of 2 steps right on the first try, no hints.",
      "You felt unsure, but every step was right on the first try. Proof by contradiction and Direct proof may be stronger than they feel.",
    ]);
  });
});
