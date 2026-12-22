import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import type { Db } from "./db";
import { createLocalDb } from "./db/local";
import { ExtractionError, type ExtractedExam } from "./extract";
import { labelKey } from "./queries";
import { STARTER_GRAPHS } from "./starter-skills";
import { body, fakeExtractor, pdf, setup } from "./test-helpers";

// The question bank: courses, skills, AI extraction (with a fake AI) and review.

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
      prompt: "Prove that $\\sqrt{2}$ is irrational.",
      points: 10,
      topic: "Proofs",
      steps: [
        { outline: "Assume, for contradiction, that it is rational", work: "Suppose $\\sqrt 2 = p/q$ ...", skills: ["Proof by contradiction"] },
        { outline: "Show both p and q are even", work: "...", skills: ["Parity arguments", "Direct proof"] },
      ],
      decoys: ["Assume it is irrational and derive that"],
      exactAnswer: { kind: "none", key: "" },
    },
    {
      label: "2a",
      prompt: "Design a DFA for strings with an even number of a's.",
      points: null,
      topic: "DFAs",
      steps: [{ outline: "Track parity in two states", work: "...", skills: ["dfas"] }],
      decoys: [],
      exactAnswer: {
        kind: "dfa",
        key: "alphabet: a b\nstart: e\naccept: e\ne a -> o\ne b -> e\no a -> e\no b -> o",
      },
    },
  ],
  newSkills: [
    { name: "Parity arguments", description: "Reason about even and odd integers.", layer: 2, unit: "Proof techniques", requires: ["Direct proof"] },
  ],
};

async function courseWithExam(ctx: ReturnType<typeof setup>, token = "token-alex") {
  const { course } = await body(await ctx.send(token, "POST", "/courses", { name: "CS103", starter: "cs103" }));
  const { document } = await body(await ctx.upload(token, { file: pdf(), title: "Midterm", courseId: course.id }));
  return { course, document };
}

describe("courses and skills", () => {
  test("a new course can start from the CS103 starter graph", async () => {
    const { send } = setup(db);
    const res = await send("token-alex", "POST", "/courses", { name: "CS103", starter: "cs103" });
    expect(res.status).toBe(201);
    const { course } = await body(res);
    const detail = await body(await send("token-alex", "GET", `/courses/${course.id}`));
    expect(detail.skills).toHaveLength(STARTER_GRAPHS.cs103!.skills.length);
    const induction = detail.skills.find((s: any) => s.name === "Mathematical induction");
    const direct = detail.skills.find((s: any) => s.name === "Direct proof");
    expect(induction.requires).toContain(direct.id);
    expect(induction.layer).toBeGreaterThan(direct.layer);
    expect(direct.unit).toBe("Proof techniques");
    expect(detail.skills.every((s: any) => s.unit)).toBe(true);
  });

  test("rejects a missing name and an unknown starter", async () => {
    const { send } = setup(db);
    expect((await send("token-alex", "POST", "/courses", { name: "" })).status).toBe(400);
    expect((await send("token-alex", "POST", "/courses", { name: "X", starter: "nope" })).status).toBe(400);
    expect((await send("token-alex", "POST", "/courses", "not json")).status).toBe(400);
  });

  test("add, edit and delete a skill", async () => {
    const { send } = setup(db);
    const { course } = await body(await send("token-alex", "POST", "/courses", { name: "CS103" }));
    const a = await body(await send("token-alex", "POST", `/courses/${course.id}/skills`, { name: "Sets", layer: 1 }));
    const res = await send("token-alex", "POST", `/courses/${course.id}/skills`, {
      name: "Power sets",
      layer: 2,
      requires: [a.skill.id],
    });
    expect(res.status).toBe(201);
    const b = await body(res);
    expect(b.skill.requires).toEqual([a.skill.id]);

    // Duplicate names, self-requirements and unknown requirements are refused.
    expect((await send("token-alex", "POST", `/courses/${course.id}/skills`, { name: "Sets" })).status).toBe(409);
    expect((await send("token-alex", "PATCH", `/skills/${b.skill.id}`, { requires: [b.skill.id] })).status).toBe(400);
    expect((await send("token-alex", "PATCH", `/skills/${b.skill.id}`, { name: "Sets" })).status).toBe(409);

    const edited = await body(await send("token-alex", "PATCH", `/skills/${b.skill.id}`, { name: "Power set", unit: " Sets ", requires: [] }));
    expect(edited.skill).toMatchObject({ name: "Power set", unit: "Sets", requires: [] });

    expect((await send("token-alex", "DELETE", `/skills/${a.skill.id}`)).status).toBe(200);
    const detail = await body(await send("token-alex", "GET", `/courses/${course.id}`));
    expect(detail.skills.map((s: any) => s.name)).toEqual(["Power set"]);
  });

  test("another student can't see, change or use my course and skills", async () => {
    const ctx = setup(db);
    const { send, upload } = ctx;
    const { course } = await body(await send("token-alex", "POST", "/courses", { name: "CS103", starter: "cs103" }));
    const detail = await body(await send("token-alex", "GET", `/courses/${course.id}`));
    const skillId = detail.skills[0].id;

    const sam = await body(await send("token-sam", "GET", "/courses"));
    expect(sam.courses).toHaveLength(0);
    expect((await send("token-sam", "GET", `/courses/${course.id}`)).status).toBe(404);
    expect((await send("token-sam", "DELETE", `/courses/${course.id}`)).status).toBe(404);
    expect((await send("token-sam", "GET", `/courses/${course.id}/questions`)).status).toBe(404);
    expect((await send("token-sam", "POST", `/courses/${course.id}/skills`, { name: "Mine" })).status).toBe(404);
    expect((await send("token-sam", "PATCH", `/skills/${skillId}`, { name: "Hijacked" })).status).toBe(404);
    expect((await send("token-sam", "DELETE", `/skills/${skillId}`)).status).toBe(404);
    expect((await upload("token-sam", { file: pdf(), courseId: course.id })).status).toBe(404);

    // Sam's own skill can't require one of Alex's.
    const samCourse = await body(await send("token-sam", "POST", "/courses", { name: "Mine" }));
    const res = await send("token-sam", "POST", `/courses/${samCourse.course.id}/skills`, {
      name: "Sneaky",
      requires: [skillId],
    });
    expect(res.status).toBe(400);

    const after = await body(await send("token-alex", "GET", `/courses/${course.id}`));
    expect(after.skills[0].name).toBe(detail.skills[0].name);
  });
});

describe("splitting a document into questions", () => {
  test("question labels match however they're written, but different numbers stay apart", () => {
    for (const label of ["1.i", "1i", "1(i)", "1 (i)", "Question 1 i", "Q1.i", " 1.I "]) expect(labelKey(label)).toBe("1.i");
    expect(labelKey("1.1")).not.toBe(labelKey("11"));
    expect(labelKey("2a")).not.toBe(labelKey("2b"));
    expect(labelKey("Problem")).toBe("problem");
    expect(labelKey("**")).toBe("**");
  });

  test("saves draft questions, steps, decoys and skill tags", async () => {
    const extractor = fakeExtractor();
    extractor.next = exam;
    const ctx = setup(db, { extractor });
    const { course, document } = await courseWithExam(ctx);

    const res = await ctx.send("token-alex", "POST", `/documents/${document.id}/extract`);
    expect(res.status).toBe(200);
    expect((await body(res)).document.extractionStatus).toBe("done");

    // The AI got the file and the course's skills, and nothing about the student.
    const call = extractor.calls[0]!;
    expect(new TextDecoder().decode(call.file.bytes)).toBe("question 1");
    expect(call.courseName).toBe("CS103");
    expect(call.existingSkills.some((s) => s.name === "DFAs")).toBe(true);
    expect(JSON.stringify(call)).not.toContain("clerk_alex");

    const { questions } = await body(await ctx.send("token-alex", "GET", `/documents/${document.id}/questions`));
    expect(questions.map((q: any) => q.label)).toEqual(["1", "2a"]);
    expect(questions[0].status).toBe("draft");
    expect(questions[0].steps.map((s: any) => s.isDecoy)).toEqual([false, false, true]);

    const { skills } = await body(await ctx.send("token-alex", "GET", `/courses/${course.id}`));
    const byName = (n: string) => skills.find((s: any) => s.name === n);
    // Existing skills are reused (case-insensitively); new ones are added with their prerequisites.
    expect(questions[1].steps[0].skillIds).toEqual([byName("DFAs").id]);
    expect(byName("Parity arguments")).toMatchObject({ source: "ai", layer: 2, unit: "Proof techniques", requires: [byName("Direct proof").id] });
    expect(questions[0].steps[1].skillIds.sort()).toEqual([byName("Parity arguments").id, byName("Direct proof").id].sort());

    // The bank can be filtered by skill.
    const bank = await body(await ctx.send("token-alex", "GET", `/courses/${course.id}/questions?skillId=${byName("DFAs").id}`));
    expect(bank.questions.map((q: any) => q.label)).toEqual(["2a"]);
  });

  test("a skill a step names that the course doesn't have is added, even if the AI didn't propose it", async () => {
    const extractor = fakeExtractor();
    const [q1] = exam.questions;
    extractor.next = {
      questions: [{ ...q1!, steps: [{ outline: "Count", work: "...", skills: ["Pigeonhole counting", "direct  PROOF"] }] }],
      newSkills: [],
    };
    const ctx = setup(db, { extractor });
    const { course, document } = await courseWithExam(ctx);
    expect((await ctx.send("token-alex", "POST", `/documents/${document.id}/extract`)).status).toBe(200);

    const { skills } = await body(await ctx.send("token-alex", "GET", `/courses/${course.id}`));
    const added = skills.find((s: any) => s.name === "Pigeonhole counting");
    expect(added).toMatchObject({ source: "ai", layer: 1, unit: "", description: "", requires: [] });
    const direct = skills.find((s: any) => s.name === "Direct proof");
    const { questions } = await body(await ctx.send("token-alex", "GET", `/documents/${document.id}/questions`));
    expect(questions[0].steps[0].skillIds.sort()).toEqual([added.id, direct.id].sort());
  });

  test("running it again replaces drafts but keeps reviewed questions", async () => {
    const extractor = fakeExtractor();
    extractor.next = exam;
    const ctx = setup(db, { extractor });
    const { document } = await courseWithExam(ctx);
    await ctx.send("token-alex", "POST", `/documents/${document.id}/extract`);
    const first = await body(await ctx.send("token-alex", "GET", `/documents/${document.id}/questions`));
    const q1 = first.questions[0];
    await ctx.send("token-alex", "PUT", `/questions/${q1.id}`, {
      label: "1",
      prompt: "Corrected prompt",
      status: "reviewed",
      steps: [{ outline: "My outline", work: "", isDecoy: false, skillIds: [] }],
    });

    await ctx.send("token-alex", "POST", `/documents/${document.id}/extract`);
    const second = await body(await ctx.send("token-alex", "GET", `/documents/${document.id}/questions`));
    expect(second.questions.map((q: any) => q.label)).toEqual(["1", "2a"]);
    expect(second.questions[0]).toMatchObject({ id: q1.id, prompt: "Corrected prompt", status: "reviewed" });
    expect(second.questions[1].id).not.toBe(first.questions[1].id);
  });

  test("running it again doesn't add a question that's already there under a differently written label", async () => {
    const extractor = fakeExtractor();
    extractor.next = exam;
    const ctx = setup(db, { extractor });
    const { document } = await courseWithExam(ctx);
    await ctx.send("token-alex", "POST", `/documents/${document.id}/extract`);
    const first = await body(await ctx.send("token-alex", "GET", `/documents/${document.id}/questions`));
    // The student reviews 2a and writes its label the way the exam does.
    const q2 = first.questions[1];
    await ctx.send("token-alex", "PUT", `/questions/${q2.id}`, {
      label: "Question 2(a)",
      prompt: q2.prompt,
      status: "reviewed",
      steps: [{ outline: "My outline", work: "", isDecoy: false, skillIds: [] }],
    });

    // The next split names it "2a" again; that isn't a new question.
    await ctx.send("token-alex", "POST", `/documents/${document.id}/extract`);
    const second = await body(await ctx.send("token-alex", "GET", `/documents/${document.id}/questions`));
    expect(second.questions.map((q: any) => q.label).sort()).toEqual(["1", "Question 2(a)"]);
  });

  test("saves each batch as it finishes, and a later run finishes what a failed one left", async () => {
    const [q1, q2] = exam.questions;
    const extractor = fakeExtractor();
    extractor.next = [
      { questions: [q1!], newSkills: exam.newSkills },
      new ExtractionError("The AI service is busy. Try again in a few minutes."),
    ];
    const ctx = setup(db, { extractor });
    const { document } = await courseWithExam(ctx);

    const res = await ctx.send("token-alex", "POST", `/documents/${document.id}/extract`);
    expect(res.status).toBe(502);
    const failed = (await body(res)).document;
    expect(failed.extractionStatus).toBe("failed");
    expect(failed.extractionError).toContain("Split again to finish the rest");
    const first = await body(await ctx.send("token-alex", "GET", `/documents/${document.id}/questions`));
    expect(first.questions.map((q: any) => q.label)).toEqual(["1"]);

    // The next run skips question 1 and keeps its draft.
    extractor.next = [{ questions: [q1!, q2!], newSkills: [] }];
    const again = await ctx.send("token-alex", "POST", `/documents/${document.id}/extract`);
    expect((await body(again)).document).toMatchObject({ extractionStatus: "done", extractionError: null });
    expect(extractor.calls[1]!.skipNumbers).toEqual([1]);
    const second = await body(await ctx.send("token-alex", "GET", `/documents/${document.id}/questions`));
    expect(second.questions.map((q: any) => q.label)).toEqual(["1", "2a"]);
    expect(second.questions[0].id).toBe(first.questions[0].id);

    // Sam can't see Alex's half-split document or its questions.
    expect((await ctx.send("token-sam", "GET", `/documents/${document.id}/questions`)).status).toBe(404);
  });

  test("a failed redo that saved nothing keeps the finished drafts", async () => {
    const extractor = fakeExtractor();
    extractor.next = exam;
    const ctx = setup(db, { extractor });
    const { document } = await courseWithExam(ctx);
    await ctx.send("token-alex", "POST", `/documents/${document.id}/extract`);

    extractor.next = new ExtractionError("The AI service is busy. Try again in a few minutes.");
    const res = await ctx.send("token-alex", "POST", `/documents/${document.id}/extract`);
    expect((await body(res)).document).toMatchObject({ extractionStatus: "done", extractionError: expect.stringContaining("busy") });
    const { questions } = await body(await ctx.send("token-alex", "GET", `/documents/${document.id}/questions`));
    expect(questions.map((q: any) => q.label)).toEqual(["1", "2a"]);

    // A redo still starts fresh, not from where it stopped.
    extractor.next = exam;
    await ctx.send("token-alex", "POST", `/documents/${document.id}/extract`);
    expect(extractor.calls[2]!.skipNumbers).toEqual([]);
  });

  test("explains what's missing: course, AI, file type", async () => {
    const ctx = setup(db);
    const { document } = await body(await ctx.upload("token-alex", { file: pdf() }));
    const noCourse = await ctx.send("token-alex", "POST", `/documents/${document.id}/extract`);
    expect(noCourse.status).toBe(400);

    const noAi = setup(db, { extractor: null });
    const { document: d2 } = await courseWithExam(noAi);
    expect((await noAi.send("token-alex", "POST", `/documents/${d2.id}/extract`)).status).toBe(503);

    const { course } = await body(await ctx.send("token-alex", "POST", "/courses", { name: "CS103" }));
    const heic = new File(["x"], "photo.heic", { type: "image/heic" });
    const { document: d3 } = await body(await ctx.upload("token-alex", { file: heic, courseId: course.id }));
    expect((await ctx.send("token-alex", "POST", `/documents/${d3.id}/extract`)).status).toBe(415);
  });

  test("records a failure with a message that's safe to show", async () => {
    const extractor = fakeExtractor();
    extractor.next = new ExtractionError("The AI service is busy. Try again in a few minutes.");
    const ctx = setup(db, { extractor });
    const { document } = await courseWithExam(ctx);
    const res = await ctx.send("token-alex", "POST", `/documents/${document.id}/extract`);
    expect(res.status).toBe(502);
    const doc = await body(await ctx.send("token-alex", "GET", `/documents/${document.id}`));
    expect(doc.document).toMatchObject({ extractionStatus: "failed", extractionError: expect.stringContaining("busy") });

    extractor.next = new Error("internal stack detail");
    await ctx.send("token-alex", "POST", `/documents/${document.id}/extract`);
    const again = await body(await ctx.send("token-alex", "GET", `/documents/${document.id}`));
    expect(again.document.extractionError).not.toContain("internal");
  });

  test("refuses a second run while one is in progress", async () => {
    const extractor = fakeExtractor();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const original = extractor.extract;
    extractor.extract = async (input, save) => {
      await gate;
      return original({ ...input }, save);
    };
    const ctx = setup(db, { extractor });
    const { document } = await courseWithExam(ctx);
    const first = ctx.send("token-alex", "POST", `/documents/${document.id}/extract`);
    await Bun.sleep(50);
    expect((await ctx.send("token-alex", "POST", `/documents/${document.id}/extract`)).status).toBe(409);
    release();
    expect((await first).status).toBe(200);
  });

  test("set or clear an upload's term", async () => {
    const ctx = setup(db);
    const { document } = await courseWithExam(ctx);
    const set = await ctx.send("token-alex", "PATCH", `/documents/${document.id}`, { season: "winter", year: 2024 });
    expect(set.status).toBe(200);
    expect((await body(set)).document).toMatchObject({ season: "winter", year: 2024 });
    const cleared = await ctx.send("token-alex", "PATCH", `/documents/${document.id}`, { season: null, year: null });
    expect((await body(cleared)).document).toMatchObject({ season: null, year: null });
    expect((await ctx.send("token-alex", "PATCH", `/documents/${document.id}`, { season: "monsoon" })).status).toBe(400);
    expect((await ctx.send("token-alex", "PATCH", `/documents/${document.id}`, { year: 24 })).status).toBe(400);
  });

  test("another student can't split, read or move my document", async () => {
    const extractor = fakeExtractor();
    extractor.next = exam;
    const ctx = setup(db, { extractor });
    const { document } = await courseWithExam(ctx);
    const samCourse = await body(await ctx.send("token-sam", "POST", "/courses", { name: "Mine" }));

    expect((await ctx.send("token-sam", "POST", `/documents/${document.id}/extract`)).status).toBe(404);
    expect((await ctx.send("token-sam", "GET", `/documents/${document.id}/questions`)).status).toBe(404);
    expect((await ctx.send("token-sam", "PATCH", `/documents/${document.id}`, { title: "x" })).status).toBe(404);
    expect((await ctx.send("token-sam", "PATCH", `/documents/${document.id}`, { season: "fall" })).status).toBe(404);
    expect(extractor.calls).toHaveLength(0);

    // And I can't move my document into Sam's course.
    const res = await ctx.send("token-alex", "PATCH", `/documents/${document.id}`, { courseId: samCourse.course.id });
    expect(res.status).toBe(404);
  });
});

describe("reviewing questions", () => {
  async function extracted() {
    const extractor = fakeExtractor();
    extractor.next = exam;
    const ctx = setup(db, { extractor });
    const { course, document } = await courseWithExam(ctx);
    await ctx.send("token-alex", "POST", `/documents/${document.id}/extract`);
    const { questions } = await body(await ctx.send("token-alex", "GET", `/documents/${document.id}/questions`));
    const { skills } = await body(await ctx.send("token-alex", "GET", `/courses/${course.id}`));
    return { ctx, course, document, questions, skills };
  }

  test("save corrections, reorder steps and mark reviewed", async () => {
    const { ctx, questions, skills } = await extracted();
    const q = questions[0];
    const induction = skills.find((s: any) => s.name === "Mathematical induction");
    const res = await ctx.send("token-alex", "PUT", `/questions/${q.id}`, {
      label: "1",
      prompt: q.prompt,
      points: 12,
      topic: "Proof by contradiction",
      status: "reviewed",
      steps: [
        { outline: q.steps[1].outline, work: q.steps[1].work, isDecoy: false, skillIds: [induction.id] },
        { outline: q.steps[0].outline, work: q.steps[0].work, isDecoy: false, skillIds: q.steps[0].skillIds },
        { outline: "A new decoy", isDecoy: true },
      ],
    });
    expect(res.status).toBe(200);
    const { question } = await body(res);
    expect(question).toMatchObject({ points: 12, status: "reviewed" });
    expect(question.steps.map((s: any) => s.outline)).toEqual([q.steps[1].outline, q.steps[0].outline, "A new decoy"]);
    expect(question.steps[0].skillIds).toEqual([induction.id]);

    const again = await body(await ctx.send("token-alex", "GET", `/questions/${q.id}`));
    expect(again.question.steps).toHaveLength(3);
  });

  test("rejects bad input and skills from another course", async () => {
    const { ctx, questions } = await extracted();
    const q = questions[0];
    const base = { label: "1", prompt: "x", status: "reviewed", steps: [] };
    expect((await ctx.send("token-alex", "PUT", `/questions/${q.id}`, { ...base, label: "" })).status).toBe(400);
    expect((await ctx.send("token-alex", "PUT", `/questions/${q.id}`, { ...base, status: "done" })).status).toBe(400);

    const other = await body(await ctx.send("token-alex", "POST", "/courses", { name: "Other", starter: "cs103" }));
    const otherSkills = await body(await ctx.send("token-alex", "GET", `/courses/${other.course.id}`));
    const res = await ctx.send("token-alex", "PUT", `/questions/${q.id}`, {
      ...base,
      steps: [{ outline: "x", skillIds: [otherSkills.skills[0].id] }],
    });
    expect(res.status).toBe(400);
  });

  test("moving a document to another course removes its old skill tags", async () => {
    const { ctx, document, questions } = await extracted();
    const other = await body(await ctx.send("token-alex", "POST", "/courses", { name: "Other" }));
    const res = await ctx.send("token-alex", "PATCH", `/documents/${document.id}`, { courseId: other.course.id });
    expect((await body(res)).document.courseId).toBe(other.course.id);
    const { question } = await body(await ctx.send("token-alex", "GET", `/questions/${questions[0].id}`));
    expect(question.steps.every((s: any) => s.skillIds.length === 0)).toBe(true);
  });

  test("delete a question", async () => {
    const { ctx, document, questions } = await extracted();
    expect((await ctx.send("token-alex", "DELETE", `/questions/${questions[0].id}`)).status).toBe(200);
    const after = await body(await ctx.send("token-alex", "GET", `/documents/${document.id}/questions`));
    expect(after.questions).toHaveLength(1);
  });

  test("another student can't read, change or delete my questions", async () => {
    const { ctx, course, questions } = await extracted();
    const q = questions[0];
    expect((await ctx.send("token-sam", "GET", `/questions/${q.id}`)).status).toBe(404);
    const put = await ctx.send("token-sam", "PUT", `/questions/${q.id}`, {
      label: "1",
      prompt: "hacked",
      status: "reviewed",
      steps: [],
    });
    expect(put.status).toBe(404);
    expect((await ctx.send("token-sam", "DELETE", `/questions/${q.id}`)).status).toBe(404);
    const samBank = await ctx.send("token-sam", "GET", `/courses/${course.id}/questions`);
    expect(samBank.status).toBe(404);

    const mine = await body(await ctx.send("token-alex", "GET", `/questions/${q.id}`));
    expect(mine.question.prompt).toBe(q.prompt);
  });

  test("deleting my account removes my courses, skills and questions", async () => {
    const { ctx, questions } = await extracted();
    await ctx.send("token-alex", "DELETE", "/me");
    const left = await db.execute(sql`select (select count(*) from courses) as c, (select count(*) from skills) as s, (select count(*) from questions) as q`);
    const row = (left as any).rows?.[0] ?? (left as any)[0];
    expect(Number(row.c) + Number(row.s) + Number(row.q)).toBe(0);
    expect(questions.length).toBeGreaterThan(0);
  });
});

describe("choosing the AI", () => {
  test("uses Claude when its key is set, Gemini otherwise, and nothing without a key", async () => {
    const { createExtractor } = await import("./extract");
    expect(createExtractor({})).toBeNull();
    expect(createExtractor({ anthropic: " ", gemini: "" })).toBeNull();
    expect(createExtractor({ gemini: "g-key" })).not.toBeNull();
    expect(createExtractor({ anthropic: "a-key", gemini: "g-key" })).not.toBeNull();
  });
});

describe("deleting a document while it's being split", () => {
  test("answers 404, saves nothing and logs no exam text", async () => {
    const extractor = fakeExtractor();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    extractor.extract = async (_input, save) => {
      await gate;
      await save(exam);
    };
    const ctx = setup(db, { extractor });
    const { document } = await courseWithExam(ctx);
    const logged: string[] = [];
    const originalError = console.error;
    console.error = (...args: unknown[]) => void logged.push(args.map(String).join(" "));
    try {
      const split = ctx.send("token-alex", "POST", `/documents/${document.id}/extract`);
      await Bun.sleep(50);
      expect((await ctx.send("token-alex", "DELETE", `/documents/${document.id}`)).status).toBe(200);
      release();
      const res = await split;
      expect(res.status).toBe(404);
    } finally {
      console.error = originalError;
    }
    const left = await db.execute(sql`select count(*) as n from questions`);
    const row = (left as any).rows?.[0] ?? (left as any)[0];
    expect(Number(row.n)).toBe(0);
    expect(logged.join("\n")).not.toContain("irrational");
  });
});

describe("error logging", () => {
  test("database errors keep the reason but drop the query's values", async () => {
    const { describeError } = await import("./http");
    const dbError = new Error('Failed query: insert into "questions" ...\nparams: Prove that sqrt 2 is irrational', {
      cause: Object.assign(new Error('violates foreign key constraint "questions_document_id_documents_id_fk"'), { code: "23503" }),
    });
    const line = describeError(dbError);
    expect(line).toContain("23503");
    expect(line).toContain("foreign key");
    expect(line).not.toContain("irrational");
  });
});
