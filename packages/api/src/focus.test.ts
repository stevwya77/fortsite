import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { schema, type Db } from "./db";
import { createLocalDb } from "./db/local";
import type { ExtractedExam } from "./extract";
import { mistakeByKey } from "./mistakes";
import { afterAnswer, afterExplanation } from "./practice/focus";
import { body, fakeExtractor, fakeTutor, pdf, setup } from "./test-helpers";
import { TutorError } from "./tutor";

// Focus Mode: naming the mistake in a wrong step, and the short lesson on it.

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
      prompt: "Prove that $1 + 3 + \\cdots + (2n - 1) = n^2$ for every integer $n \\ge 1$.",
      points: 10,
      topic: "Induction",
      steps: [
        { outline: "Define $P(n)$ and check $P(1)$", work: "...", skills: ["Mathematical induction"] },
        { outline: "Prove the inductive step", work: "...", skills: ["Mathematical induction"] },
      ],
      decoys: [],
      exactAnswer: { kind: "none", key: "" },
    },
  ],
  newSkills: [],
};

const MISTAKE = "assumes_next_case";
const { lesson } = mistakeByKey(MISTAKE)!;
const right = (part: "quick" | "guided") => lesson[part].choices.findIndex((c) => c.right);
const wrong = (part: "quick" | "guided") => lesson[part].choices.findIndex((c) => !c.right);

/** A student with an attempt at the induction question, past its outline. */
async function solving() {
  const extractor = fakeExtractor();
  extractor.next = exam;
  const tutor = fakeTutor();
  const ctx = setup(db, { extractor, tutor });
  const post = (path: string, input?: unknown, token = "token-alex") => ctx.send(token, "POST", path, input);

  const { course } = await body(await post("/courses", { name: "CS103", starter: "cs103" }));
  const { document } = await body(await ctx.upload("token-alex", { file: pdf(), title: "Midterm", courseId: course.id }));
  await post(`/documents/${document.id}/extract`);
  await db.update(schema.questions).set({ status: "reviewed" });
  const [question] = await db.select().from(schema.questions);
  const { attempt } = await body(await post(`/questions/${question!.id}/attempts`));
  const path = `/attempts/${attempt.id}`;
  await post(`${path}/outline/reveal`);

  return {
    ctx,
    tutor,
    post,
    path,
    view: async () => body(await ctx.send("token-alex", "GET", path)),
    /** Sends work on a step, with the feedback the tutor gives on it. */
    work: async (feedback: typeof tutor.feedback, fields: Record<string, string> = { stage: "solve", step: "1" }) => {
      tutor.feedback = feedback;
      const res = await body(await ctx.sendForm("token-alex", `${path}/work`, { text: "Assume P(k+1).", ...fields }));
      return res.response;
    },
  };
}

type Solving = Awaited<ReturnType<typeof solving>>;

const wrongStep = { verdict: "incorrect", feedback: "Look at what you assumed.", mistake: MISTAKE } as const;

/** Opens the lesson on a wrong step. Returns shorthands for its two routes. */
async function inLesson(s: Solving) {
  const response = await s.work(wrongStep);
  const opened = await body(await s.post(`${s.path}/focus`, { responseId: response.id }));
  return {
    response,
    opened: opened.lesson,
    answer: async (input: unknown) => body(await s.post(`${s.path}/focus/${MISTAKE}/answer`, input)),
    next: async () => body(await s.post(`${s.path}/focus/${MISTAKE}/next`)),
  };
}

describe("naming the mistake in a step", () => {
  test("the tutor gets the mistakes that fit the question, and the one it names offers a lesson", async () => {
    const s = await solving();
    const response = await s.work(wrongStep);
    expect(s.tutor.calls.at(-1)!.input.mistakes.map((m: any) => m.key)).toContain(MISTAKE);
    expect(response.lesson).toEqual({ mistake: MISTAKE, title: lesson.title });
    const view = await s.view();
    expect(view.responses.at(-1).lesson).toEqual(response.lesson);
    expect(view.lessons).toEqual([]);

    expect((await s.work(wrongStep, { stage: "setup" })).lesson).not.toBeNull();
  });

  test("no lesson for right work, an unnamed mistake, unchecked work or the final answer", async () => {
    const s = await solving();
    expect((await s.work({ ...wrongStep, verdict: "correct" })).lesson).toBeNull();
    expect((await s.work({ ...wrongStep, verdict: "unreadable" })).lesson).toBeNull();
    expect((await s.work({ ...wrongStep, mistake: null })).lesson).toBeNull();
    expect((await s.work({ ...wrongStep, mistake: "no_longer_listed" })).lesson).toBeNull();
    expect((await s.work(new TutorError("Busy."))).lesson).toBeNull();
    await s.work(wrongStep, { stage: "check" });
    expect(s.tutor.calls.at(-1)!.input.mistakes).toEqual([]);
  });
});

describe("taking a lesson", () => {
  test("a wrong quick answer leads to the explanation, one with help, one alone, and done", async () => {
    const s = await solving();
    const { opened, answer, next } = await inLesson(s);
    expect(opened).toMatchObject({ mistake: MISTAKE, title: lesson.title, part: "quick", explanations: [], problem: null });
    expect(opened.question.choices).toHaveLength(3);
    // Nothing says which choice is right before it's answered.
    expect(JSON.stringify(opened)).not.toContain(lesson.quick.choices[right("quick")]!.note);

    const quick = await answer({ part: "quick", choice: wrong("quick") });
    expect(quick.result).toEqual({
      verdict: "incorrect",
      feedback: lesson.quick.choices[wrong("quick")]!.note,
      rightChoice: right("quick"),
    });
    expect(quick.lesson).toMatchObject({ part: "explain", explanations: lesson.explanations });

    expect((await next()).lesson.part).toBe("guided");
    const miss = await answer({ part: "guided", choice: wrong("guided") });
    expect(miss.lesson.part).toBe("guided");
    // This one can be tried again, so a miss doesn't give the answer away.
    expect(miss.result.rightChoice).toBeNull();
    const alone = await answer({ part: "guided", choice: right("guided") });
    expect(alone.lesson).toMatchObject({ part: "alone", problem: lesson.alone[0].prompt, explanations: [], question: null });
    expect(JSON.stringify(alone)).not.toContain(lesson.alone[0].reference);
    expect((await s.view()).lessons).toEqual([{ mistake: MISTAKE, passed: null, finishedAt: null }]);

    s.tutor.feedback = { verdict: "correct", feedback: "That's it." };
    const calls = s.tutor.calls.length;
    const done = await answer({ part: "alone", text: "Assume 3^k >= 2k+1. Show 3^(k+1) >= 2k+3." });
    expect(done.lesson).toMatchObject({ part: "done", passed: true });
    expect((await s.view()).lessons).toEqual([{ mistake: MISTAKE, passed: true, finishedAt: expect.any(String) }]);
    // The whole visit took one AI call.
    expect(s.tutor.calls.slice(calls).map((c) => c.method)).toEqual(["checkAlone"]);
    expect(s.tutor.calls.at(-1)!.input.problem).toEqual(lesson.alone[0]);
  });

  test("a right quick answer skips the explanation, and not being sure is fine", async () => {
    const s = await solving();
    const first = await inLesson(s);
    expect((await first.answer({ part: "quick", choice: right("quick") })).lesson.part).toBe("guided");

    await db.delete(schema.focusSessions);
    const second = await inLesson(s);
    const unsure = await second.answer({ part: "quick", choice: null });
    expect(unsure.lesson.part).toBe("explain");
    expect(unsure.result.rightChoice).toBe(right("quick"));
  });

  test("a wrong problem alone gets the other explanation and a new problem, then ends", async () => {
    const s = await solving();
    const { answer, next } = await inLesson(s);
    await answer({ part: "quick", choice: right("quick") });
    await answer({ part: "guided", choice: right("guided") });

    s.tutor.feedback = { verdict: "partly", feedback: "The goal is right. Look at the assumption." };
    const again = await answer({ part: "alone", text: "Assume 3^(k+1)." });
    expect(again.result.verdict).toBe("partly");
    expect(again.lesson).toMatchObject({ part: "explain", round: 1, passed: null });
    expect(again.lesson.explanations).toEqual([lesson.explanations[1], lesson.explanations[0]]);
    expect((await next()).lesson).toMatchObject({ part: "alone", problem: lesson.alone[1].prompt });
    const end = await answer({ part: "alone", text: "Still not sure." });
    expect(end.lesson).toMatchObject({ part: "done", passed: false });
  });

  test("an answer the AI couldn't check is kept, so it can be sent again", async () => {
    const s = await solving();
    const { answer, response } = await inLesson(s);
    await answer({ part: "quick", choice: right("quick") });
    await answer({ part: "guided", choice: right("guided") });
    s.tutor.feedback = new TutorError("The AI tutor is busy.");
    const busy = await answer({ part: "alone", text: "My answer" });
    expect(busy.result.verdict).toBe("unchecked");
    expect(busy.lesson).toMatchObject({ part: "alone", draft: "My answer" });
    // Opening it again picks up there.
    const { lesson: reopened } = await body(await s.post(`${s.path}/focus`, { responseId: response.id }));
    expect(reopened).toEqual(busy.lesson);
  });

  test("the same mistake again in this attempt opens the same lesson", async () => {
    const s = await solving();
    const { answer } = await inLesson(s);
    await answer({ part: "quick", choice: right("quick") });
    expect((await inLesson(s)).opened.part).toBe("guided");
    expect(await db.select().from(schema.focusSessions)).toHaveLength(1);
  });

  test("never changes mastery", async () => {
    const s = await solving();
    const { answer } = await inLesson(s);
    const before = await db.select().from(schema.skillEvidence);
    await answer({ part: "quick", choice: right("quick") });
    await answer({ part: "guided", choice: right("guided") });
    await answer({ part: "alone", text: "My answer" });
    await inLesson(s);
    expect(await db.select().from(schema.skillEvidence)).toEqual(before);
  });

  test("turns down answers for another part, unknown choices and work without a lesson", async () => {
    const s = await solving();
    const { response } = await inLesson(s);
    const status = async (path: string, input?: unknown) => (await s.post(`${s.path}/focus${path}`, input)).status;
    expect(await status(`/${MISTAKE}/answer`, { part: "alone", text: "x" })).toBe(409);
    expect(await status(`/${MISTAKE}/next`)).toBe(409);
    expect(await status(`/${MISTAKE}/answer`, { part: "quick", choice: 3 })).toBe(400);
    expect(await status(`/${MISTAKE}/answer`, { part: "guided", choice: null })).toBe(400);
    expect(await status("/one_inclusion/answer", { part: "quick", choice: 0 })).toBe(404);
    expect(await status("", { responseId: "not-an-id" })).toBe(400);
    const plain = await s.work({ verdict: "incorrect", feedback: "Check the algebra." });
    expect(await status("", { responseId: plain.id })).toBe(404);

    // Another student can't open or answer it, not even from an attempt of their own.
    expect((await s.post(`${s.path}/focus`, { responseId: response.id }, "token-sam")).status).toBe(404);
    expect((await s.post(`${s.path}/focus/${MISTAKE}/answer`, { part: "quick", choice: 0 }, "token-sam")).status).toBe(404);
    expect((await s.post(`${s.path}/focus/${MISTAKE}/next`, undefined, "token-sam")).status).toBe(404);
    const [sam] = await db.select().from(schema.users).where(eq(schema.users.authUserId, "clerk_sam"));
    const [mine] = await db.select().from(schema.attempts);
    const [theirs] = await db.insert(schema.attempts).values({ ownerId: sam!.id, questionId: mine!.questionId }).returning();
    expect((await s.post(`/attempts/${theirs!.id}/focus`, { responseId: response.id }, "token-sam")).status).toBe(404);
  });
});

describe("where a lesson goes next", () => {
  test("stays put when an answer couldn't be checked, and ends after the second round", () => {
    expect(afterAnswer({ part: "alone", round: 1 }, "unchecked")).toEqual({ part: "alone", round: 1, passed: null });
    expect(afterAnswer({ part: "alone", round: 1 }, "correct")).toEqual({ part: "done", round: 1, passed: true });
    expect(afterAnswer({ part: "alone", round: 1 }, "incorrect")).toEqual({ part: "done", round: 1, passed: false });
    expect([afterExplanation(0), afterExplanation(1)]).toEqual(["guided", "alone"]);
  });
});
