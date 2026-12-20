import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { asc, sql } from "drizzle-orm";
import { schema, type Db } from "./db";
import { createLocalDb } from "./db/local";
import type { ExtractedExam } from "./extract";
import { body, fakeExtractor, fakeTutor, pdf, setup } from "./test-helpers";

// Mastery and reviews: evidence from solve steps, the skill map, the
// "next up" list, and drilling one skill.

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
    {
      label: "3",
      prompt: "Design a DFA for strings with an even number of a's.",
      points: 5,
      topic: "DFAs",
      steps: [{ outline: "Track parity in two states", work: "w", skills: ["DFAs"] }],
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

/** A CS103 course with the exam split and every question reviewed. */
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
  return { course, questions, skillId, byLabel };
}

/** Moves a new attempt past unpack and (revealed) outline, ready to solve. */
async function ready(ctx: Ctx, questionId: string, token = "token-alex") {
  const res = await ctx.send(token, "POST", `/questions/${questionId}/attempts`, { fresh: true });
  const view = await body(res);
  const id = view.attempt.id as string;
  await ctx.send(token, "POST", `/attempts/${id}/unpack`, { goal: "g", givens: "g" });
  await ctx.send(token, "POST", `/attempts/${id}/outline/reveal`);
  return id;
}

const solve = (ctx: Ctx, id: string, step: number, token = "token-alex") =>
  ctx.sendForm(token, `/attempts/${id}/work`, { stage: "solve", step: String(step), text: "my work" });

async function finish(ctx: Ctx, id: string, confidence = 3) {
  await ctx.sendForm("token-alex", `/attempts/${id}/work`, { stage: "check", text: "done" });
  return body(await ctx.send("token-alex", "POST", `/attempts/${id}/finish`, { confidence }));
}

/** Works a whole question with every step right, and finishes it. */
async function workRight(ctx: Ctx, questionId: string, steps: number) {
  const id = await ready(ctx, questionId);
  for (let i = 0; i < steps; i++) await solve(ctx, id, i);
  return finish(ctx, id, 4);
}

/** Moves the whole history back, as if it happened `days` ago. */
async function travel(days: number) {
  const shift = sql.raw(`interval '${days} days'`);
  await db.execute(sql`update skill_evidence set created_at = created_at - ${shift}`);
  await db.execute(
    sql`update attempts set created_at = created_at - ${shift}, updated_at = updated_at - ${shift}, finished_at = finished_at - ${shift}`,
  );
}

const evidenceRows = () =>
  db.select().from(schema.skillEvidence).orderBy(asc(schema.skillEvidence.stepPosition), asc(schema.skillEvidence.createdAt));

describe("evidence from solve steps", () => {
  test("only the first checked result per step counts, and a hint first counts as a miss", async () => {
    const { ctx, tutor } = context();
    const { byLabel, skillId } = await bank(ctx);
    const id = await ready(ctx, byLabel("1").id);

    // Step 0: right, then a wrong retry that doesn't count.
    tutor.feedback = { verdict: "correct", feedback: "Yes." };
    await solve(ctx, id, 0);
    tutor.feedback = { verdict: "incorrect", feedback: "No." };
    await solve(ctx, id, 0);
    // Step 1: a hint before any work counts as a miss, even if the work is right after.
    await ctx.send("token-alex", "POST", `/attempts/${id}/hint`, { stage: "solve", step: 1 });
    tutor.feedback = { verdict: "correct", feedback: "Yes." };
    await solve(ctx, id, 1);
    // Step 2: a photo the AI can't read isn't evidence; the next checked try is.
    tutor.feedback = { verdict: "unreadable", feedback: "" };
    await solve(ctx, id, 2);
    tutor.feedback = { verdict: "partly", feedback: "Almost." };
    await solve(ctx, id, 2);

    const rows = await evidenceRows();
    expect(rows.map((r) => [r.stepPosition, r.outcome, r.source])).toEqual([
      [0, "correct", "check"],
      [1, "incorrect", "hint"],
      [2, "partly", "check"],
    ]);
    expect(rows[0]!.skillId).toBe(skillId("Proof by contradiction"));
    expect(rows[1]!.skillId).toBe(skillId("Direct proof"));

    // Finishing shows how each skill moved.
    tutor.feedback = { verdict: "correct", feedback: "Yes." };
    const done = await finish(ctx, id);
    expect(done.skillResults.map((s: any) => s.name)).toEqual(["Direct proof", "Proof by contradiction"]);
    const direct = done.skillResults.find((s: any) => s.name === "Direct proof");
    expect(direct.before).toBeNull();
    expect(direct.after).toBeLessThan(0.2);
    expect(direct.phase).toBe("learn");
    // Unfinished attempts don't show results.
    const other = await ready(ctx, byLabel("2").id);
    expect((await body(await ctx.send("token-alex", "GET", `/attempts/${other}`))).skillResults).toBeNull();
  });

  test("branching to a smaller problem counts as a miss on that step", async () => {
    const { ctx } = context();
    const { byLabel } = await bank(ctx);
    const id = await ready(ctx, byLabel("1").id);
    expect((await ctx.send("token-alex", "POST", `/attempts/${id}/smaller`, { step: 1 })).status).toBe(201);
    const rows = await evidenceRows();
    expect(rows.map((r) => [r.stepPosition, r.outcome, r.source])).toEqual([[1, "incorrect", "smaller"]]);
  });
});

describe("the skill map", () => {
  test("shows mastery per skill, and only to its owner", async () => {
    const { ctx } = context();
    const { course, byLabel, skillId } = await bank(ctx);
    await workRight(ctx, byLabel("1").id, 3);

    const { skills, mastered } = await body(await ctx.send("token-alex", "GET", `/courses/${course.id}/progress`));
    expect(mastered).toBe(0.95);
    const of = (name: string) => skills.find((s: any) => s.skillId === skillId(name));
    expect(of("Proof by contradiction")).toMatchObject({ phase: "learn", evidence: 2, correct: 2, questionCount: 2 });
    expect(of("Proof by contradiction").known).toBeGreaterThan(of("Direct proof").known);
    expect(of("DFAs")).toMatchObject({ phase: "new", evidence: 0, questionCount: 1 });

    // Sam can't see Alex's progress, and Sam's own course starts empty.
    expect((await ctx.send("token-sam", "GET", `/courses/${course.id}/progress`)).status).toBe(404);
    const sam = await bank(ctx, "token-sam");
    const samProgress = await body(await ctx.send("token-sam", "GET", `/courses/${sam.course.id}/progress`));
    expect(samProgress.skills.every((s: any) => s.evidence === 0)).toBe(true);
  });
});

describe("what's next", () => {
  test("a picked-up question shows its units only once its unit step is answered", async () => {
    const { ctx } = context();
    const { course, byLabel } = await bank(ctx);
    const next = async (token = "token-alex") =>
      (await body(await ctx.send(token, "GET", `/courses/${course.id}/progress`))).next;
    const view = await body(await ctx.send("token-alex", "POST", `/questions/${byLabel("1").id}/attempts`, { fresh: true }));
    expect(view.attempt.unitPending).toBe(true);

    const before = (await next()).items.find((i: any) => i.kind === "continue");
    expect(before.attemptId).toBe(view.attempt.id);
    expect(before.units).toEqual([]);

    const answered = await body(
      await ctx.send("token-alex", "POST", `/attempts/${view.attempt.id}/unit`, { units: [view.unit.choices[0]] }),
    );
    const after = (await next()).items.find((i: any) => i.kind === "continue");
    expect(after.units).toEqual(answered.view.unit.answer);
    expect(after.units.length).toBeGreaterThan(0);
    for (const i of (await next()).items.filter((i: any) => i.kind !== "continue")) expect(i.units).toEqual([]);
  });

  test("new questions first; later, due reviews and weak skills", async () => {
    const { ctx } = context();
    const { course, byLabel, skillId } = await bank(ctx);
    const next = async () => (await body(await ctx.send("token-alex", "GET", `/courses/${course.id}/progress`))).next;

    const start = await next();
    expect(start.items.every((i: any) => i.kind === "new")).toBe(true);
    expect(start.items).toHaveLength(3);
    expect(start.counts).toMatchObject({ due: 0, weak: 0, untried: 3, practicable: 3 });
    // A new question names no topic or skills: they'd give away its unit step.
    for (const i of start.items) {
      expect(i.topic).toBeUndefined();
      expect(i.reason).toBe("New question, not tried yet.");
    }

    // Question 1 twice, all right: contradiction is mastered (4 right), direct proof isn't (2).
    await workRight(ctx, byLabel("1").id, 3);
    await workRight(ctx, byLabel("1").id, 3);
    const after = await body(await ctx.send("token-alex", "GET", `/courses/${course.id}/progress`));
    const contradiction = after.skills.find((s: any) => s.skillId === skillId("Proof by contradiction"));
    expect(contradiction.phase).toBe("secure");
    expect(new Date(contradiction.due).getTime()).toBeGreaterThan(Date.now());

    // Weak direct proof: question 1 was just practiced, so it isn't offered again today.
    const today = await next();
    const learnToday = today.items.find((i: any) => i.kind === "learn");
    expect(learnToday).toMatchObject({ skillId: skillId("Direct proof"), questionId: byLabel("2").id });

    // A month later the review is due. Question 2 reviews it (in a new context).
    await travel(30);
    const later = await next();
    expect(later.counts.due).toBe(1);
    const review = later.items.find((i: any) => i.kind === "review");
    expect(review.questionId).toBe(byLabel("2").id);
    expect(review.reason).toContain("Proof by contradiction");
    const learn = later.items.find((i: any) => i.kind === "learn");
    expect(learn).toMatchObject({ skillId: skillId("Direct proof"), questionId: byLabel("1").id });
  });

  test("an unfinished question is offered first", async () => {
    const { ctx } = context();
    const { course, byLabel } = await bank(ctx);
    const id = await ready(ctx, byLabel("3").id);
    const { items } = (await body(await ctx.send("token-alex", "GET", `/courses/${course.id}/progress`))).next;
    expect(items[0]).toMatchObject({ kind: "continue", questionId: byLabel("3").id, attemptId: id });
  });
});

describe("drilling one skill", () => {
  test("uses the bank, picks up an open drill, and has the AI write one when the bank is used up", async () => {
    const { ctx, tutor } = context();
    const { byLabel, skillId } = await bank(ctx);

    const first = await ctx.send("token-alex", "POST", `/skills/${skillId("Direct proof")}/practice`);
    expect(first.status).toBe(201);
    const drill = await body(first);
    expect(drill.question.id).toBe(byLabel("2").id); // fewest steps
    expect(drill.attempt.focusSkill).toBe("Direct proof");
    expect(drill.generated).toBe(false);

    const again = await body(await ctx.send("token-alex", "POST", `/skills/${skillId("Direct proof")}/practice`));
    expect(again.attempt.id).toBe(drill.attempt.id);

    // Question 3 is the only DFA question, and it was practiced today.
    await ready(ctx, byLabel("3").id);
    const written = await ctx.send("token-alex", "POST", `/skills/${skillId("DFAs")}/practice`);
    expect(written.status).toBe(201);
    const w = await body(written);
    expect(w.generated).toBe(true);
    expect(w.question.origin).toBe("practice");
    expect(tutor.calls.at(-1)).toMatchObject({ method: "smallerProblem", input: { skills: ["DFAs"] } });

    // A skill no question uses can't be drilled yet.
    expect((await ctx.send("token-alex", "POST", `/skills/${skillId("Regular expressions")}/practice`)).status).toBe(404);
  });

  test("another student's skill is not found", async () => {
    const { ctx } = context();
    const { skillId } = await bank(ctx);
    await bank(ctx, "token-sam");
    expect((await ctx.send("token-sam", "POST", `/skills/${skillId("Direct proof")}/practice`)).status).toBe(404);
    expect((await ctx.send("token-sam", "POST", `/skills/not-a-uuid/practice`)).status).toBe(404);
  });
});
