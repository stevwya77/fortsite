import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { schema, type Db } from "./db";
import { createLocalDb } from "./db/local";
import type { ExtractedExam } from "./extract";
import { gradeOutline, gradeUnits } from "./practice/grading";
import { body, fakeExtractor, fakeTutor, pdf, photo, setup } from "./test-helpers";
import { TutorError } from "./tutor";

// The solving flow: attempts, the five stages, hints and the smaller-problem loop.

let db: Db;
beforeAll(async () => {
  db = await createLocalDb();
});
beforeEach(async () => {
  await db.execute(sql`truncate table users cascade`);
});

const evenAs = "alphabet: a b\nstart: e\naccept: e\ne a -> o\ne b -> e\no a -> e\no b -> o";

const exam: ExtractedExam = {
  questions: [
    {
      label: "1",
      prompt: "Prove that if $n^2$ is even, then $n$ is even.",
      points: 10,
      topic: "Proofs",
      steps: [
        { outline: "Assume $n$ is odd, for contradiction", work: "SECRET-WORK-1", skills: ["Proof by contradiction"] },
        { outline: "Write $n = 2k + 1$ and square it", work: "SECRET-WORK-2", skills: ["Direct proof"] },
        { outline: "Conclude $n^2$ is odd, a contradiction", work: "SECRET-WORK-3", skills: ["Proof by contradiction"] },
      ],
      decoys: ["Assume $n^2$ is odd"],
      exactAnswer: { kind: "none", key: "" },
    },
    {
      label: "2",
      prompt: "Prove that $\\sqrt 2$ is irrational.",
      points: 5,
      topic: "Proofs",
      steps: [
        { outline: "Assume $\\sqrt 2 = p/q$ in lowest terms", work: "...", skills: ["Proof by contradiction"] },
        { outline: "Show $p$ and $q$ are both even", work: "...", skills: ["Direct proof"] },
      ],
      decoys: [],
      exactAnswer: { kind: "none", key: "" },
    },
    {
      label: "3",
      prompt: "Design a DFA for strings with an even number of a's.",
      points: 5,
      topic: "DFAs",
      steps: [{ outline: "Track the parity of a's in two states", work: "...", skills: ["DFAs"] }],
      decoys: ["Count every a in its own state"],
      exactAnswer: { kind: "dfa", key: evenAs },
    },
  ],
  newSkills: [],
};

/** A CS103 course with the exam split into questions, each marked reviewed unless `drafts`. */
async function bank(ctx: ReturnType<typeof setup>, { token = "token-alex", drafts = false } = {}) {
  const { course } = await body(await ctx.send(token, "POST", "/courses", { name: "CS103", starter: "cs103" }));
  const { document } = await body(await ctx.upload(token, { file: pdf(), title: "Midterm", courseId: course.id }));
  expect((await ctx.send(token, "POST", `/documents/${document.id}/extract`)).status).toBe(200);
  const { questions } = await body(await ctx.send(token, "GET", `/documents/${document.id}/questions`));
  if (!drafts) for (const q of questions) await review(ctx, q, {}, token);
  return { course, document, questions: questions as any[] };
}

function review(ctx: ReturnType<typeof setup>, q: any, changes: Record<string, unknown> = {}, token = "token-alex") {
  return ctx.send(token, "PUT", `/questions/${q.id}`, {
    label: q.label,
    prompt: q.prompt,
    points: q.points,
    topic: q.topic,
    status: "reviewed",
    steps: q.steps.map((s: any) => ({ outline: s.outline, work: s.work, isDecoy: s.isDecoy, skillIds: s.skillIds })),
    ...changes,
  });
}

function context() {
  const extractor = fakeExtractor();
  extractor.next = exam;
  const tutor = fakeTutor();
  return { ctx: setup(db, { extractor, tutor }), tutor };
}

async function start(ctx: ReturnType<typeof setup>, questionId: string, token = "token-alex") {
  const res = await ctx.send(token, "POST", `/questions/${questionId}/attempts`, {});
  return { status: res.status, view: await body(res) };
}

/**
 * Starts a fresh attempt after the student has already seen the right outline
 * once (by revealing it), so decoys are mixed into the bank.
 */
async function startWithDecoys(ctx: ReturnType<typeof setup>, questionId: string, token = "token-alex") {
  const first = await start(ctx, questionId, token);
  await ctx.send(token, "POST", `/attempts/${first.view.attempt.id}/outline/reveal`);
  const res = await ctx.send(token, "POST", `/questions/${questionId}/attempts`, { fresh: true });
  return { status: res.status, view: await body(res) };
}

/** Moves an attempt past unpack and outline. */
async function throughOutline(ctx: ReturnType<typeof setup>, view: any, realOutlines: string[]) {
  const id = view.attempt.id;
  await ctx.send("token-alex", "POST", `/attempts/${id}/unpack`, { goal: "Show n is even", givens: "n^2 is even" });
  const ids = realOutlines.map((o) => view.outlineBank.find((l: any) => l.outline === o).id);
  const res = await ctx.send("token-alex", "POST", `/attempts/${id}/outline`, { stepIds: ids });
  expect((await body(res)).correct).toBe(true);
}

/** Runs `during` while every insert into `table` fails, as if the database broke at that moment. */
async function withFailingInserts(table: "stage_responses" | "attempts", during: () => Promise<void>) {
  await db.execute(
    sql`create function fail_insert() returns trigger language plpgsql as $$ begin raise exception 'insert refused'; end $$`,
  );
  await db.execute(sql.raw(`create trigger fail_insert before insert on ${table} for each row execute function fail_insert()`));
  try {
    await during();
  } finally {
    await db.execute(sql`drop function fail_insert cascade`);
  }
}

const evidenceCount = async () => (await db.select().from(schema.skillEvidence)).length;

describe("starting an attempt", () => {
  test("only reviewed questions can be practiced, and an open attempt is picked up again", async () => {
    const { ctx } = context();
    const { questions } = await bank(ctx, { drafts: true });
    const q = questions[0];

    expect((await start(ctx, q.id)).status).toBe(409);
    await review(ctx, q);

    const first = await start(ctx, q.id);
    expect(first.status).toBe(201);
    expect(first.view.attempt.stage).toBe("unit");
    const again = await start(ctx, q.id);
    expect(again.status).toBe(200);
    expect(again.view.attempt.id).toBe(first.view.attempt.id);

    const fresh = await ctx.send("token-alex", "POST", `/questions/${q.id}/attempts`, { fresh: true });
    expect(fresh.status).toBe(201);
    const list = await body(await ctx.send("token-alex", "GET", `/questions/${q.id}/attempts`));
    expect(list.attempts).toHaveLength(2);
  });

  test("the attempt never sends the solution's work or which lines are decoys", async () => {
    const { ctx } = context();
    const { questions } = await bank(ctx);
    const { view } = await startWithDecoys(ctx, questions[0].id);
    const text = JSON.stringify(view);
    expect(text).not.toContain("SECRET-WORK");
    expect(text).not.toContain("isDecoy");
    expect(view.outlineBank).toHaveLength(4);
    expect(view.outline).toBeNull();
    // Shuffled, and never already in the right order.
    const realOrder = view.outlineBank.map((l: any) => l.outline).filter((o: string) => !o.includes("$n^2$ is odd"));
    expect(realOrder).not.toEqual(exam.questions[0]!.steps.map((s) => s.outline));
  });

  test("decoys fade in: none the first time, mixed in once the right outline has been seen", async () => {
    const { ctx } = context();
    const { questions } = await bank(ctx);
    const q = questions[0];
    const decoy = "Assume $n^2$ is odd";

    // First time: only the real steps, and the bank says nothing doesn't belong.
    const first = await start(ctx, q.id);
    expect(first.view.attempt.withDecoys).toBe(false);
    expect(first.view.outlineBank.map((l: any) => l.outline)).not.toContain(decoy);
    expect(first.view.outlineBank).toHaveLength(3);

    // A second attempt before ever seeing the right order still has no decoys.
    const second = await body(await ctx.send("token-alex", "POST", `/questions/${q.id}/attempts`, { fresh: true }));
    expect(second.attempt.withDecoys).toBe(false);

    // Putting the outline in order on the first attempt...
    await throughOutline(ctx, first.view, exam.questions[0]!.steps.map((s) => s.outline));
    // ...doesn't change attempts already started (their bank stays the same)...
    const secondAgain = await body(await ctx.send("token-alex", "GET", `/attempts/${second.attempt.id}`));
    expect(secondAgain.outlineBank).toHaveLength(3);
    // ...but the next one mixes the decoys in.
    const third = await body(await ctx.send("token-alex", "POST", `/questions/${q.id}/attempts`, { fresh: true }));
    expect(third.attempt.withDecoys).toBe(true);
    expect(third.outlineBank.map((l: any) => l.outline)).toContain(decoy);
    expect(third.outlineBank).toHaveLength(4);

    // Another student's history doesn't count: Sam starts without decoys on their own copy.
    const sam = await bank(ctx, { token: "token-sam" });
    const samFirst = await start(ctx, sam.questions[0].id, "token-sam");
    expect(samFirst.view.attempt.withDecoys).toBe(false);
  });

  test("a question without decoys never says some lines don't belong", async () => {
    const { ctx } = context();
    const { questions } = await bank(ctx);
    const q = questions.find((x) => !x.steps.some((s: any) => s.isDecoy));
    const { view } = await startWithDecoys(ctx, q.id);
    expect(view.attempt.withDecoys).toBe(false);
  });
});

describe("the unit step", () => {
  test("asks which units the question uses, checks it at once, and shows the answer after one try", async () => {
    const { ctx, tutor } = context();
    const { questions } = await bank(ctx);
    const { view } = await start(ctx, questions[0].id);
    const id = view.attempt.id;

    expect(view.attempt).toMatchObject({ stage: "unit", unitPending: true });
    // Every unit of the course, foundations first, and no answer yet.
    expect(view.unit.choices).toEqual([
      "Logic",
      "Proof techniques",
      "Sets, functions and relations",
      "Regular languages",
      "Grammars and Turing machines",
      "Computability and complexity",
    ]);
    expect(view.unit).toMatchObject({ picked: null, answer: null });

    expect((await ctx.send("token-alex", "POST", `/attempts/${id}/unit`, { units: ["Not a unit"] })).status).toBe(400);
    const res = await body(await ctx.send("token-alex", "POST", `/attempts/${id}/unit`, { units: ["Logic"] }));
    expect(res.verdict).toBe("incorrect");
    expect(res.feedback).toContain("This question uses Proof techniques.");
    expect(res.view.unit).toMatchObject({ picked: ["Logic"], answer: ["Proof techniques"] });
    expect(res.view.attempt).toMatchObject({ stage: "unit", unitPending: false });
    expect(res.view.responses).toEqual([]);
    // No AI, and no mastery evidence.
    expect(tutor.calls).toHaveLength(0);
    expect(await db.execute(sql`select * from skill_evidence`).then((r: any) => r.rows ?? r)).toHaveLength(0);

    // One try only, then on to stage 1, and back to look at it again.
    expect((await ctx.send("token-alex", "POST", `/attempts/${id}/unit`, { units: ["Proof techniques"] })).status).toBe(409);
    expect((await body(await ctx.send("token-alex", "POST", `/attempts/${id}/stage`, { stage: "unpack" }))).attempt.stage).toBe("unpack");
    expect((await body(await ctx.send("token-alex", "POST", `/attempts/${id}/stage`, { stage: "unit" }))).unit.answer).toEqual([
      "Proof techniques",
    ]);
  });

  test("a question drawing on several units needs them all", async () => {
    const { ctx } = context();
    const { course, questions } = await bank(ctx);
    const { skills } = await body(await ctx.send("token-alex", "GET", `/courses/${course.id}`));
    const dfas = skills.find((s: any) => s.name === "DFAs").id;
    const q = questions[0];
    await review(ctx, q, {
      steps: q.steps.map((s: any, i: number) => ({ ...s, skillIds: i === 1 ? [dfas] : s.skillIds })),
    });
    const { view } = await start(ctx, q.id);
    const res = await body(await ctx.send("token-alex", "POST", `/attempts/${view.attempt.id}/unit`, { units: ["Proof techniques"] }));
    expect(res.verdict).toBe("partly");
    expect(res.feedback).toBe("This question uses Proof techniques and Regular languages. You missed Regular languages.");

    const again = await start(ctx, q.id);
    const fresh = await body(await ctx.send("token-alex", "POST", `/questions/${q.id}/attempts`, { fresh: true }));
    expect(again.view.attempt.id).toBe(view.attempt.id);
    const right = await body(
      await ctx.send("token-alex", "POST", `/attempts/${fresh.attempt.id}/unit`, { units: ["Regular languages", "Proof techniques"] }),
    );
    expect(right).toMatchObject({ verdict: "correct", feedback: "Right: it uses Proof techniques and Regular languages." });
  });

  test("smaller problems and questions without units skip it", async () => {
    const { ctx } = context();
    const { questions } = await bank(ctx);
    const { view } = await start(ctx, questions[0].id);
    const child = await body(await ctx.send("token-alex", "POST", `/attempts/${view.attempt.id}/smaller`, { step: 0 }));
    expect(child.attempt).toMatchObject({ stage: "unpack", unitPending: false });
    expect(child.unit).toBeNull();
    expect((await ctx.send("token-alex", "POST", `/attempts/${child.attempt.id}/stage`, { stage: "unit" })).status).toBe(409);

    // A question whose skills have no unit.
    await db.execute(sql`update skills set unit = '' where name = 'DFAs'`);
    const dfa = await start(ctx, questions.find((q) => q.label === "3").id);
    expect(dfa.view.attempt.stage).toBe("unpack");
    expect(dfa.view.unit).toBeNull();
  });

  test("grades units exactly", () => {
    expect(gradeUnits(["A"], ["A"]).verdict).toBe("correct");
    expect(gradeUnits(["A", "B"], ["A"])).toEqual({ verdict: "partly", feedback: "This question uses A. B isn't part of it." });
    expect(gradeUnits([], ["A", "B", "C"])).toEqual({
      verdict: "incorrect",
      feedback: "This question uses A, B and C. You missed A, B and C.",
    });
  });
});

describe("defining symbols in unpack", () => {
  const prompt = "Prove that for all $n \\in \\mathbb{N}$, if $A \\subseteq B$ then $A \\cap C \\subseteq B$.";

  test("lists the question's symbols, shows the meaning once written, and stops asking once known", async () => {
    const { ctx, tutor } = context();
    const { questions } = await bank(ctx);
    await review(ctx, questions[0], { prompt });
    const first = (await start(ctx, questions[0].id)).view;
    const id = first.attempt.id;

    // Found by code in the order they appear, meanings hidden until written.
    expect(first.symbols.map((s: any) => s.glyph)).toEqual(["∈", "ℕ", "⊆", "∩"]);
    expect(first.symbols.every((s: any) => s.meaning === null && s.definition === null)).toBe(true);

    // Only symbols in this question, and a mark needs a definition first.
    expect((await ctx.send("token-alex", "POST", `/attempts/${id}/symbols`, { symbol: "forall", text: "every" })).status).toBe(400);
    expect((await ctx.send("token-alex", "POST", `/attempts/${id}/symbols/in/mark`, { matched: true })).status).toBe(409);

    const defined = await body(
      await ctx.send("token-alex", "POST", `/attempts/${id}/symbols`, { symbol: "subseteq", text: "everything in A is in B" }),
    );
    const sub = defined.view.symbols.find((s: any) => s.key === "subseteq");
    expect(sub).toMatchObject({ definition: "everything in A is in B", matched: null });
    expect(sub.meaning).toContain("every element of A is also an element of B");
    const marked = await body(await ctx.send("token-alex", "POST", `/attempts/${id}/symbols/subseteq/mark`, { matched: true }));
    expect(marked.view.symbols.find((s: any) => s.key === "subseteq").matched).toBe(true);
    // Writing it again clears the mark.
    const again = await body(
      await ctx.send("token-alex", "POST", `/attempts/${id}/symbols`, { symbol: "subseteq", text: "A is inside B" }),
    );
    expect(again.view.symbols.find((s: any) => s.key === "subseteq")).toMatchObject({ definition: "A is inside B", matched: null });
    await ctx.send("token-alex", "POST", `/attempts/${id}/symbols/subseteq/mark`, { matched: true });

    // No AI, and not mastery evidence.
    expect(tutor.calls).toHaveLength(0);
    expect(await db.execute(sql`select * from skill_evidence`).then((r: any) => r.rows ?? r)).toHaveLength(0);

    // Right in one earlier attempt: still asked. Right in two: hidden.
    const second = (await body(await ctx.send("token-alex", "POST", `/questions/${questions[0].id}/attempts`, { fresh: true })));
    expect(second.symbols.find((s: any) => s.key === "subseteq")).toMatchObject({ definition: null, meaning: null });
    await ctx.send("token-alex", "POST", `/attempts/${second.attempt.id}/symbols`, { symbol: "subseteq", text: "A inside B" });
    await ctx.send("token-alex", "POST", `/attempts/${second.attempt.id}/symbols/subseteq/mark`, { matched: true });
    const third = (await body(await ctx.send("token-alex", "POST", `/questions/${questions[0].id}/attempts`, { fresh: true })));
    expect(third.symbols.map((s: any) => s.key)).toEqual(["in", "naturals", "cap"]);
    // The attempt where it was defined still shows it.
    expect((await body(await ctx.send("token-alex", "GET", `/attempts/${second.attempt.id}`))).symbols.map((s: any) => s.key)).toContain(
      "subseteq",
    );
  });

  test("another student can't define or see symbols on someone else's attempt", async () => {
    const { ctx } = context();
    const { questions } = await bank(ctx);
    await review(ctx, questions[0], { prompt });
    const id = (await start(ctx, questions[0].id)).view.attempt.id;
    await ctx.send("token-alex", "POST", `/attempts/${id}/symbols`, { symbol: "in", text: "is a member of" });

    expect((await ctx.send("token-sam", "POST", `/attempts/${id}/symbols`, { symbol: "in", text: "x" })).status).toBe(404);
    expect((await ctx.send("token-sam", "POST", `/attempts/${id}/symbols/in/mark`, { matched: true })).status).toBe(404);
    // Sam's own attempt at the same prompt starts fresh: Alex's words don't show.
    const sam = await bank(ctx, { token: "token-sam" });
    await review(ctx, sam.questions[0], { prompt }, "token-sam");
    const samView = (await start(ctx, sam.questions[0].id, "token-sam")).view;
    expect(samView.symbols.every((s: any) => s.definition === null)).toBe(true);
  });
});

describe("the five stages", () => {
  test("unpack, outline, set up, solve and check, end to end", async () => {
    const { ctx, tutor } = context();
    const { questions } = await bank(ctx);
    const { view } = await startWithDecoys(ctx, questions[0].id);
    const id = view.attempt.id;

    // The unit step comes first.
    expect((await ctx.send("token-alex", "POST", `/attempts/${id}/stage`, { stage: "unpack" })).status).toBe(409);
    await ctx.send("token-alex", "POST", `/attempts/${id}/unit`, { units: ["Proof techniques"] });

    // Can't skip ahead without the notes.
    expect((await ctx.send("token-alex", "POST", `/attempts/${id}/stage`, { stage: "outline" })).status).toBe(409);

    // Stage 1: notes are saved and checked; the tutor never sees the solution here.
    tutor.feedback = { verdict: "partly", feedback: "One condition is missing from the givens." };
    const unpack = await body(
      await ctx.send("token-alex", "POST", `/attempts/${id}/unpack`, { goal: "Show n is even", givens: "n^2 is even" }),
    );
    expect(unpack.response).toMatchObject({ stage: "unpack", verdict: "partly" });
    expect(tutor.calls.at(-1)!.input.solution).toBeUndefined();
    const moved = await body(await ctx.send("token-alex", "POST", `/attempts/${id}/stage`, { stage: "outline" }));
    expect(moved.attempt).toMatchObject({ stage: "outline", goalNote: "Show n is even", givensNote: "n^2 is even" });

    // Can't set up before the outline is in order.
    expect((await ctx.send("token-alex", "POST", `/attempts/${id}/stage`, { stage: "setup" })).status).toBe(409);

    // Stage 2: wrong orders get more specific feedback each try.
    const idOf = (outline: string) => view.outlineBank.find((l: any) => l.outline === outline).id;
    const [s1, s2, s3] = exam.questions[0]!.steps.map((s) => idOf(s.outline));
    const decoy = idOf("Assume $n^2$ is odd");
    const outline = (stepIds: string[]) => ctx.send("token-alex", "POST", `/attempts/${id}/outline`, { stepIds });

    const try1 = await body(await outline([decoy, s2, s1]));
    expect(try1.correct).toBe(false);
    expect(try1.response.feedback).toContain("1 of 3 steps is in the right place");
    expect(try1.response.feedback).toContain("One line you used doesn't belong");
    expect(try1.response.feedback).toContain("One step is missing");
    expect(try1.marks).toBeNull();
    const try2 = await body(await outline([decoy, s2, s1]));
    expect(try2.marks).toEqual(["wrong", "right", "wrong"]);
    const try3 = await body(await outline([decoy, s2, s1]));
    expect(try3.marks).toEqual(["extra", "right", "wrong"]);
    expect((await outline(["not-a-step"])).status).toBe(400);
    const right = await body(await outline([s1, s2, s3]));
    expect(right).toMatchObject({ correct: true, marks: ["right", "right", "right"] });
    expect((await outline([s1, s2, s3])).status).toBe(409);

    // The ordered outline is now shown, with skills, still without the work.
    const after = await body(await ctx.send("token-alex", "POST", `/attempts/${id}/stage`, { stage: "setup" }));
    expect(after.outline.map((s: any) => s.outline)).toEqual(exam.questions[0]!.steps.map((s) => s.outline));
    expect(after.outline[0].skills[0].name).toBe("Proof by contradiction");
    expect(JSON.stringify(after)).not.toContain("SECRET-WORK");

    // Stage 3: typed setup, checked by the tutor against the stored solution.
    tutor.feedback = { verdict: "correct", feedback: "The assumption is stated correctly." };
    const setupRes = await body(await ctx.sendForm("token-alex", `/attempts/${id}/work`, { stage: "setup", text: "Assume n odd" }));
    expect(setupRes.response).toMatchObject({ stage: "setup", verdict: "correct", step: null });
    const call = tutor.calls.at(-1)!;
    expect(call.method).toBe("checkWork");
    expect(call.input.solution[0].work).toBe("SECRET-WORK-1");
    expect(call.input.goal).toBe("Show n is even");

    // Stage 4: a photo of one step's work. It's stored by ID, and only the owner gets a link.
    const solveRes = await ctx.sendForm("token-alex", `/attempts/${id}/work`, { stage: "solve", step: "1", photo: photo() });
    expect(solveRes.status).toBe(200);
    const solved = await body(solveRes);
    expect(solved.response.step).toBe(1);
    expect(solved.response.photoUrl).toContain(`/attempts/${id}/`);
    expect(tutor.calls.at(-1)!.input.photo.contentType).toBe("image/jpeg");
    expect(tutor.calls.at(-1)!.input.step).toBe(1);
    expect([...ctx.files.keys()].some((k) => k.endsWith(solved.response.id) && !k.includes("work.jpg"))).toBe(true);

    // Bad work submissions.
    expect((await ctx.sendForm("token-alex", `/attempts/${id}/work`, { stage: "solve", step: "7", text: "x" })).status).toBe(400);
    expect((await ctx.sendForm("token-alex", `/attempts/${id}/work`, { stage: "solve", step: "0" })).status).toBe(400);
    expect(
      (await ctx.sendForm("token-alex", `/attempts/${id}/work`, { stage: "setup", photo: photo("image/heic") })).status,
    ).toBe(415);
    expect((await ctx.sendForm("token-alex", `/attempts/${id}/work`, { stage: "unpack", text: "x" })).status).toBe(400);

    // Can't finish before checking the answer against the goal.
    expect((await ctx.send("token-alex", "POST", `/attempts/${id}/finish`, { confidence: 3 })).status).toBe(409);

    // Stage 5.
    await ctx.send("token-alex", "POST", `/attempts/${id}/stage`, { stage: "check" });
    const check = await body(
      await ctx.sendForm("token-alex", `/attempts/${id}/work`, { stage: "check", text: "So n is even, as the goal says." }),
    );
    expect(check.response.stage).toBe("check");
    const done = await body(await ctx.send("token-alex", "POST", `/attempts/${id}/finish`, { confidence: 3 }));
    expect(done.attempt).toMatchObject({ stage: "done", confidence: 3 });
    expect(done.attempt.finishedAt).toBeTruthy();
    expect(done.responses.length).toBeGreaterThanOrEqual(8);

    // A finished attempt is read-only; practicing again starts a new one.
    expect((await ctx.sendForm("token-alex", `/attempts/${id}/work`, { stage: "check", text: "x" })).status).toBe(409);
    const again = await start(ctx, questions[0].id);
    expect(again.view.attempt.id).not.toBe(id);
    expect(again.view.attempt.finishedAt).toBeNull();
  });

  test("solve work needs a real step number, and never falls back to the first step", async () => {
    const { ctx, tutor } = context();
    const { questions } = await bank(ctx);
    const { view } = await start(ctx, questions[0].id);
    await throughOutline(ctx, view, exam.questions[0]!.steps.map((s) => s.outline));
    const path = `/attempts/${view.attempt.id}/work`;

    const calls = tutor.calls.length;
    const missing = await ctx.sendForm("token-alex", path, { stage: "solve", text: "x" });
    expect(missing.status).toBe(400);
    for (const step of ["", "   ", "-1", "1.5", "1e0", "0x1", "one", "3"]) {
      const res = await ctx.sendForm("token-alex", path, { stage: "solve", step, text: "x" });
      expect({ step, status: res.status }).toEqual({ step, status: 400 });
    }
    expect(tutor.calls.length).toBe(calls);
    expect(await evidenceCount()).toBe(0);

    const ok = await body(await ctx.sendForm("token-alex", path, { stage: "solve", step: " 0 ", text: "x" }));
    expect(ok.response.step).toBe(0);
  });

  test("DFA answers are checked exactly, without the AI", async () => {
    const { ctx, tutor } = context();
    const { questions } = await bank(ctx);
    const q = questions.find((x) => x.label === "3");
    expect(q.answerKind).toBe("dfa");
    const { view } = await start(ctx, q.id);
    await throughOutline(ctx, view, ["Track the parity of a's in two states"]);
    const id = view.attempt.id;
    const calls = tutor.calls.length;

    const wrong = await body(
      await ctx.sendForm("token-alex", `/attempts/${id}/work`, {
        stage: "check",
        text: "start: x\naccept: y\nx a -> y\nx b -> x\ny a -> x\ny b -> y",
      }),
    );
    expect(wrong.response.verdict).toBe("incorrect");
    expect(wrong.response.feedback).toContain("empty string");

    const notDfa = await body(await ctx.sendForm("token-alex", `/attempts/${id}/work`, { stage: "check", text: "start: x\naccept: x" }));
    expect(notDfa.response.verdict).toBe("unchecked");
    expect(notDfa.response.feedback).toContain("no move");

    const right = await body(
      await ctx.sendForm("token-alex", `/attempts/${id}/work`, {
        stage: "check",
        text: "start: x\naccept: x\nx a -> y\nx b -> x\ny a -> x\ny b -> y",
      }),
    );
    expect(right.response.verdict).toBe("correct");
    expect(tutor.calls.length).toBe(calls);
  });

  test("an answer key that can't be read is refused when saving the question", async () => {
    const { ctx } = context();
    const { questions } = await bank(ctx);
    const res = await review(ctx, questions[0], { answerKind: "regex", answerKey: "alphabet: a b\n(ab" });
    expect(res.status).toBe(400);
    expect((await body(res)).error).toContain("closing parenthesis");
    const ok = await body(await review(ctx, questions[0], { answerKind: "regex", answerKey: "alphabet: a b\n(ab)*" }));
    expect(ok.question).toMatchObject({ answerKind: "regex", answerKey: "alphabet: a b\n(ab)*" });
  });

  test("if the AI fails, the work is still saved, marked not checked", async () => {
    const { ctx, tutor } = context();
    const { questions } = await bank(ctx);
    const { view } = await start(ctx, questions[1].id);
    tutor.feedback = new TutorError("The AI tutor is busy. Try again in a minute.");
    const res = await body(
      await ctx.send("token-alex", "POST", `/attempts/${view.attempt.id}/unpack`, { goal: "g", givens: "x" }),
    );
    expect(res.response).toMatchObject({ verdict: "unchecked", feedback: "Not checked: The AI tutor is busy. Try again in a minute." });
    const reloaded = await body(await ctx.send("token-alex", "GET", `/attempts/${view.attempt.id}`));
    expect(reloaded.attempt.goalNote).toBe("g");
  });

  test("without an AI key, work is saved unchecked and hints are off", async () => {
    const extractor = fakeExtractor();
    extractor.next = exam;
    const ctx = setup(db, { extractor, tutor: null });
    const { questions } = await bank(ctx);
    const { view } = await start(ctx, questions[0].id);
    expect(view.tutorAvailable).toBe(false);
    const res = await body(await ctx.send("token-alex", "POST", `/attempts/${view.attempt.id}/unpack`, { goal: "g", givens: "x" }));
    expect(res.response.verdict).toBe("unchecked");
    expect((await ctx.send("token-alex", "POST", `/attempts/${view.attempt.id}/hint`, { stage: "unpack" })).status).toBe(503);
  });
});

describe("each student's own AI", () => {
  test("a student's exams, checks and hints only ever use the AI resolved for them", async () => {
    const own = () => ({ extractor: fakeExtractor(), tutor: fakeTutor() });
    const alex = own();
    const sam = own();
    alex.extractor.next = exam;
    sam.extractor.next = exam;
    // resolveAi gets the app's own user ID, so look each student's up first.
    const byId = new Map<string, { extractor: typeof alex.extractor | null; tutor: typeof alex.tutor | null }>();
    const ctx = setup(db, { resolveAi: async (userId) => byId.get(userId) ?? { extractor: null, tutor: null } });
    for (const [token, ai] of [["token-alex", alex], ["token-sam", sam]] as const) {
      await ctx.send(token, "GET", "/me");
      const [user] = await db.select().from(schema.users).where(sql`auth_user_id = ${token.replace("token-", "clerk_")}`);
      byId.set(user!.id, ai);
    }

    const { questions } = await bank(ctx, { token: "token-sam" });
    const { view } = await start(ctx, questions[0].id, "token-sam");
    expect(view.tutorAvailable).toBe(true);
    const path = `/attempts/${view.attempt.id}`;
    expect((await ctx.send("token-sam", "POST", `${path}/unpack`, { goal: "g", givens: "x" })).status).toBe(200);
    expect((await ctx.send("token-sam", "POST", `${path}/hint`, { stage: "unpack" })).status).toBe(200);
    expect(sam.extractor.calls).toHaveLength(1);
    expect(sam.tutor.calls.map((c) => c.method)).toEqual(["checkUnpack", "hint"]);

    // Alex can't reach Sam's attempt, and none of Sam's work went to Alex's AI.
    expect((await ctx.send("token-alex", "POST", `${path}/hint`, { stage: "unpack" })).status).toBe(404);
    expect(alex.extractor.calls).toHaveLength(0);
    expect(alex.tutor.calls).toHaveLength(0);
    expect(sam.tutor.calls).toHaveLength(2);

    // A student whose AI goes away keeps working, unchecked, while others keep theirs.
    const [samRow] = await db.select().from(schema.users).where(sql`auth_user_id = 'clerk_sam'`);
    byId.set(samRow!.id, { extractor: null, tutor: null });
    expect((await body(await ctx.send("token-sam", "GET", path))).tutorAvailable).toBe(false);
    const mine = await bank(ctx);
    expect((await start(ctx, mine.questions[0].id)).view.tutorAvailable).toBe(true);
    expect(alex.extractor.calls).toHaveLength(1);
  });
});

describe("hints", () => {
  test("three hints per step, each more direct, then none", async () => {
    const { ctx, tutor } = context();
    const { questions } = await bank(ctx);
    const { view } = await start(ctx, questions[0].id);
    await throughOutline(ctx, view, exam.questions[0]!.steps.map((s) => s.outline));
    const id = view.attempt.id;
    const hint = (step: number) => ctx.send("token-alex", "POST", `/attempts/${id}/hint`, { stage: "solve", step });

    for (const level of [1, 2, 3]) {
      const res = await body(await hint(0));
      expect(res.response).toMatchObject({ kind: "hint", step: 0, feedback: `Hint level ${level}` });
      expect(res.hintsLeft).toBe(3 - level);
    }
    expect((await hint(0)).status).toBe(409);
    // Another step has its own hints.
    expect((await body(await hint(1))).response.feedback).toBe("Hint level 1");
    expect(tutor.calls.at(-1)!.input).toMatchObject({ stage: "solve", step: 1, level: 1 });
    expect((await ctx.send("token-alex", "POST", `/attempts/${id}/hint`, { stage: "solve" })).status).toBe(400);
  });

  test("seeing the outline is allowed and recorded", async () => {
    const { ctx } = context();
    const { questions } = await bank(ctx);
    const { view } = await start(ctx, questions[0].id);
    await ctx.send("token-alex", "POST", `/attempts/${view.attempt.id}/unpack`, { goal: "g", givens: "x" });
    const shown = await body(await ctx.send("token-alex", "POST", `/attempts/${view.attempt.id}/outline/reveal`));
    expect(shown.attempt).toMatchObject({ outlineDone: true, outlineRevealed: true });
    expect(shown.outline).toHaveLength(3);
    expect(shown.responses.at(-1)).toMatchObject({ stage: "outline", kind: "reveal" });
  });
});

describe("smaller problems", () => {
  test("uses a smaller bank question that practices the step's skill", async () => {
    const { ctx, tutor } = context();
    const { questions } = await bank(ctx);
    const { view } = await start(ctx, questions[0].id);
    const res = await ctx.send("token-alex", "POST", `/attempts/${view.attempt.id}/smaller`, { step: 0 });
    expect(res.status).toBe(201);
    const child = await body(res);
    expect(child.generated).toBe(false);
    expect(child.question.label).toBe("2"); // 2 steps, uses Proof by contradiction
    expect(child.attempt).toMatchObject({ depth: 1, parentAttemptId: view.attempt.id, parentStep: 0, focusSkill: "Proof by contradiction" });
    expect(tutor.calls.some((c) => c.method === "smallerProblem")).toBe(false);

    const parent = await body(await ctx.send("token-alex", "GET", `/attempts/${view.attempt.id}`));
    expect(parent.children).toEqual([expect.objectContaining({ id: child.attempt.id, label: "2", parentStep: 0 })]);
  });

  test("has the AI write one when the bank has none, and stops two levels deep", async () => {
    const { ctx, tutor } = context();
    const { questions } = await bank(ctx);
    const q2 = questions.find((q) => q.label === "2");
    const { view } = await start(ctx, q2.id);

    // Question 2's skills appear only in bigger questions, so the AI writes a practice problem.
    const res = await ctx.send("token-alex", "POST", `/attempts/${view.attempt.id}/smaller`, { step: 1 });
    expect(res.status).toBe(201);
    const child = await body(res);
    expect(child.generated).toBe(true);
    expect(child.question).toMatchObject({ origin: "practice", label: "2 practice", stepCount: 2 });
    expect(tutor.calls.at(-1)!.input.skills).toEqual(["Direct proof"]);

    // The practice question is in the bank, tagged with the same skill.
    const bankRes = await body(await ctx.send("token-alex", "GET", `/questions/${child.question.id}`));
    expect(bankRes.question).toMatchObject({ origin: "practice", status: "draft", sourceQuestionId: q2.id });
    expect(bankRes.question.steps.filter((s: any) => !s.isDecoy)[0].skillIds).toEqual(q2.steps[1].skillIds);

    const grandchild = await body(await ctx.send("token-alex", "POST", `/attempts/${child.attempt.id}/smaller`, { step: 0 }));
    expect(grandchild.attempt.depth).toBe(2);
    expect((await ctx.send("token-alex", "POST", `/attempts/${grandchild.attempt.id}/smaller`, { step: 0 })).status).toBe(409);
  });

  test("splitting the exam again keeps AI-written practice problems", async () => {
    const { ctx } = context();
    const { questions, document } = await bank(ctx);
    const q2 = questions.find((q) => q.label === "2");
    const { view } = await start(ctx, q2.id);
    const child = await body(await ctx.send("token-alex", "POST", `/attempts/${view.attempt.id}/smaller`, { step: 1 }));
    await ctx.send("token-alex", "POST", `/documents/${document.id}/extract`);
    expect((await ctx.send("token-alex", "GET", `/questions/${child.question.id}`)).status).toBe(200);
    expect((await ctx.send("token-alex", "GET", `/attempts/${child.attempt.id}`)).status).toBe(200);
  });
});

describe("privacy", () => {
  test("another student can't see or touch my attempts", async () => {
    const { ctx } = context();
    const { questions } = await bank(ctx);
    const { view } = await start(ctx, questions[0].id);
    const id = view.attempt.id;

    expect((await ctx.send("token-sam", "POST", `/questions/${questions[0].id}/attempts`, {})).status).toBe(404);
    expect((await ctx.send("token-sam", "GET", `/questions/${questions[0].id}/attempts`)).status).toBe(404);
    expect((await ctx.send("token-sam", "GET", `/attempts/${id}`)).status).toBe(404);
    expect((await ctx.send("token-sam", "DELETE", `/attempts/${id}`)).status).toBe(404);
    expect((await ctx.send("token-sam", "POST", `/attempts/${id}/unit`, { units: ["Logic"] })).status).toBe(404);
    expect((await ctx.send("token-sam", "POST", `/attempts/${id}/unpack`, { goal: "g", givens: "x" })).status).toBe(404);
    expect((await ctx.send("token-sam", "POST", `/attempts/${id}/stage`, { stage: "unpack" })).status).toBe(404);
    expect((await ctx.send("token-sam", "POST", `/attempts/${id}/outline`, { stepIds: ["x"] })).status).toBe(404);
    expect((await ctx.send("token-sam", "POST", `/attempts/${id}/outline/reveal`)).status).toBe(404);
    expect((await ctx.sendForm("token-sam", `/attempts/${id}/work`, { stage: "setup", text: "x" })).status).toBe(404);
    expect((await ctx.send("token-sam", "POST", `/attempts/${id}/hint`, { stage: "unpack" })).status).toBe(404);
    expect((await ctx.send("token-sam", "POST", `/attempts/${id}/smaller`, { step: 0 })).status).toBe(404);
    expect((await ctx.send("token-sam", "POST", `/attempts/${id}/finish`, { confidence: 2 })).status).toBe(404);
    expect((await ctx.send("token-sam", "GET", "/attempts/not-a-uuid")).status).toBe(404);

    const mine = await body(await ctx.send("token-alex", "GET", `/attempts/${id}`));
    expect(mine.attempt.goalNote).toBe("");
    expect(mine.attempt.unitPending).toBe(true);
  });

  test("a smaller problem never comes from another student's bank", async () => {
    const { ctx } = context();
    await bank(ctx, { token: "token-sam" }); // Sam has the small question 2 too
    const extractor = ctx.extractor as ReturnType<typeof fakeExtractor>;
    extractor.next = { questions: [exam.questions[0]!], newSkills: [] };
    const { questions } = await bank(ctx);
    const { view } = await start(ctx, questions[0].id);
    const child = await body(await ctx.send("token-alex", "POST", `/attempts/${view.attempt.id}/smaller`, { step: 0 }));
    expect(child.generated).toBe(true);
  });

  test("photos are deleted with their attempt, their question, and their document", async () => {
    const { ctx } = context();
    const { questions, document } = await bank(ctx);
    const photoCount = () => [...ctx.files.keys()].filter((k) => k.includes("/attempts/")).length;

    const withPhoto = async (questionId: string) => {
      const { view } = await start(ctx, questionId);
      const real = questions.find((q) => q.id === questionId).steps.filter((s: any) => !s.isDecoy);
      await throughOutline(ctx, view, real.map((s: any) => s.outline));
      await ctx.sendForm("token-alex", `/attempts/${view.attempt.id}/work`, { stage: "setup", photo: photo() });
      return view.attempt.id;
    };

    const a = await withPhoto(questions[0].id);
    expect(photoCount()).toBe(1);
    await ctx.send("token-alex", "DELETE", `/attempts/${a}`);
    expect(photoCount()).toBe(0);

    await withPhoto(questions[1].id);
    await ctx.send("token-alex", "DELETE", `/questions/${questions[1].id}`);
    expect(photoCount()).toBe(0);

    await withPhoto(questions[2].id);
    await ctx.send("token-alex", "DELETE", `/documents/${document.id}`);
    expect(photoCount()).toBe(0);
  });
});

describe("grading an outline", () => {
  test("only the exact order is correct", () => {
    const decoys = new Set(["d"]);
    expect(gradeOutline(["a", "b"], ["a", "b"], decoys, 1).correct).toBe(true);
    expect(gradeOutline(["b", "a"], ["a", "b"], decoys, 1)).toMatchObject({ correct: false, verdict: "incorrect" });
    expect(gradeOutline(["a", "b", "d"], ["a", "b"], decoys, 1).feedback).toBe(
      "2 of 2 steps are in the right place. One line you used doesn't belong in this solution.",
    );
  });
});

describe("when saving fails partway", () => {
  test("a checked step or a hint leaves no mastery evidence and no photo behind", async () => {
    const { ctx } = context();
    const { questions } = await bank(ctx);
    const { view } = await start(ctx, questions[0].id);
    await throughOutline(ctx, view, exam.questions[0]!.steps.map((s) => s.outline));
    const id = view.attempt.id;
    const files = ctx.files.size;

    await withFailingInserts("stage_responses", async () => {
      const work = await ctx.sendForm("token-alex", `/attempts/${id}/work`, { stage: "solve", step: "0", photo: photo() });
      expect(work.status).toBe(500);
      expect((await ctx.send("token-alex", "POST", `/attempts/${id}/hint`, { stage: "solve", step: 1 })).status).toBe(500);
    });
    expect(await evidenceCount()).toBe(0);
    expect(ctx.files.size).toBe(files);

    // Sending it again works, and counts once.
    const again = await ctx.sendForm("token-alex", `/attempts/${id}/work`, { stage: "solve", step: "0", text: "Assume n odd" });
    expect(again.status).toBe(200);
    expect(await evidenceCount()).toBe(1);
  });

  test("branching to a smaller problem leaves no evidence if the problem can't be started", async () => {
    const { ctx } = context();
    const { questions } = await bank(ctx);
    const { view } = await start(ctx, questions[0].id);
    await throughOutline(ctx, view, exam.questions[0]!.steps.map((s) => s.outline));

    await withFailingInserts("attempts", async () => {
      expect((await ctx.send("token-alex", "POST", `/attempts/${view.attempt.id}/smaller`, { step: 0 })).status).toBe(500);
    });
    expect(await evidenceCount()).toBe(0);
  });

  test("the unit step and the outline can be answered again", async () => {
    const { ctx } = context();
    const { questions } = await bank(ctx);
    const { view } = await start(ctx, questions[0].id);
    const id = view.attempt.id;
    const stepIds = exam.questions[0]!.steps.map((s) => view.outlineBank.find((l: any) => l.outline === s.outline).id);

    await withFailingInserts("stage_responses", async () => {
      for (const [path, input] of [
        ["unit", { units: [view.unit.choices[0]] }],
        ["outline", { stepIds }],
        ["outline/reveal", undefined],
      ] as const) {
        expect((await ctx.send("token-alex", "POST", `/attempts/${id}/${path}`, input)).status).toBe(500);
      }
    });
    const after = await body(await ctx.send("token-alex", "GET", `/attempts/${id}`));
    expect(after.attempt).toMatchObject({ unitPending: true, outlineDone: false, outlineRevealed: false });
  });
});

describe("which attempts can be worked on", () => {
  // Every route that changes an attempt.
  const routes: [path: string, input?: unknown][] = [
    ["unit", { units: [] }],
    ["unpack", { goal: "g", givens: "g" }],
    ["symbols", { symbol: "forall", text: "for all" }],
    ["symbols/forall/mark", { matched: true }],
    ["stage", { stage: "unpack" }],
    ["outline", { stepIds: ["x"] }],
    ["outline/reveal"],
    ["work"],
    ["hint", { stage: "unpack" }],
    ["smaller", { step: 0 }],
    ["finish", { confidence: 3 }],
  ];

  test("only the student's own, unfinished ones, on every route", async () => {
    const { ctx } = context();
    const { questions } = await bank(ctx);
    const { view } = await start(ctx, questions[0].id);
    const id = view.attempt.id;
    const statuses = async (token: string, attemptId: string) =>
      Promise.all(routes.map(async ([path, input]) => (await ctx.send(token, "POST", `/attempts/${attemptId}/${path}`, input)).status));

    expect(await statuses("token-sam", id)).toEqual(routes.map(() => 404));
    expect(await statuses("token-alex", "not-an-id")).toEqual(routes.map(() => 404));

    await db.update(schema.attempts).set({ stage: "done", finishedAt: new Date() });
    expect(await statuses("token-alex", id)).toEqual(routes.map(() => 409));
    // A finished attempt can still be read and deleted.
    expect((await ctx.send("token-alex", "GET", `/attempts/${id}`)).status).toBe(200);
    expect((await ctx.send("token-alex", "DELETE", `/attempts/${id}`)).status).toBe(200);
  });
});
