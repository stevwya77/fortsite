import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import type { ExtractedSyllabus } from "./course-docs";
import { CourseDocError } from "./course-docs";
import type { Db } from "./db";
import { createLocalDb } from "./db/local";
import type { ExtractedExam } from "./extract";
import { isDue, reviewDate, type SkillProgress } from "./learning/mastery";
import { daysBetween, isIsoDate, studentToday, weekOfSkills } from "./learning/scheduling";
import { body, fakeExtractor, pdf, setup } from "./test-helpers";

// Study modes (milestone 5): reading a syllabus and a rubric, the course plan
// routes, and how study-along and cram mode shape "next up".

let db: Db;
beforeAll(async () => {
  db = await createLocalDb();
});
beforeEach(async () => {
  await db.execute(sql`truncate table users cascade`);
});

const DAY = 24 * 60 * 60 * 1000;
const today = () => new Date().toISOString().slice(0, 10);
const inDays = (n: number) => new Date(Date.now() + n * DAY).toISOString().slice(0, 10);

const step = (outline: string, skills: string[]) => ({ outline, work: "w", skills });
const exam: ExtractedExam = {
  questions: [
    {
      label: "1",
      prompt: "Prove that if $n^2$ is even, then $n$ is even.",
      points: 10,
      topic: "Proofs",
      steps: [step("Assume $n$ is odd", ["Proof by contradiction"]), step("Square it", ["Direct proof"]), step("Contradiction", ["Proof by contradiction"])],
      decoys: [],
      exactAnswer: { kind: "none", key: "" },
    },
    {
      label: "2",
      prompt: "Prove that $\\sqrt 2$ is irrational.",
      points: 5,
      topic: "Proofs",
      steps: [step("Assume rational", ["Proof by contradiction"]), step("Both even", ["Direct proof"])],
      decoys: [],
      exactAnswer: { kind: "none", key: "" },
    },
    {
      label: "3",
      prompt: "Design a DFA for strings with an even number of a's.",
      points: 5,
      topic: "DFAs",
      steps: [step("Track parity", ["DFAs"])],
      decoys: [],
      exactAnswer: { kind: "none", key: "" },
    },
  ],
  newSkills: [],
};

/** Proofs started two weeks ago; DFAs start in two weeks. */
const syllabus = (): ExtractedSyllabus => ({
  weeks: [
    { week: 1, startsOn: inDays(-14), title: "Proofs", topics: "Direct proof, contradiction", skills: ["Direct proof", "Proof by contradiction"] },
    { week: 2, startsOn: inDays(-7), title: "Graphs", topics: "Graph coloring", skills: ["Graph coloring", "Nonsense skill"] },
    { week: 3, startsOn: inDays(14), title: "DFAs", topics: "Finite automata", skills: ["DFAs"] },
  ],
  exams: [
    { name: "Midterm", date: inDays(10), throughWeek: 2 },
    { name: "Final", date: inDays(60), throughWeek: null },
    { name: "Quiz with no date", date: null, throughWeek: null },
  ],
  newSkills: [{ name: "Graph coloring", description: "Color a graph's nodes.", layer: 2, unit: "Sets, functions and relations", requires: ["Graphs"] }],
});

type Ctx = ReturnType<typeof setup>;

function context() {
  const extractor = fakeExtractor();
  extractor.next = exam;
  extractor.syllabus = syllabus();
  return { ctx: setup(db, { extractor }), extractor };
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
  const skillId = (name: string) => skills.find((s: any) => s.name === name)?.id as string;
  return { course, skillId };
}

async function readDoc(ctx: Ctx, courseId: string, kind: "syllabus" | "rubric", token = "token-alex") {
  const { document } = await body(await ctx.upload(token, { file: pdf(`${kind}.pdf`), title: kind, kind, courseId }));
  const res = await ctx.send(token, "POST", `/documents/${document.id}/extract`);
  return { document, res };
}

const progress = async (ctx: Ctx, courseId: string, token = "token-alex") =>
  body(await ctx.send(token, "GET", `/courses/${courseId}/progress?today=${today()}`));

const newLabels = (p: any) => p.next.items.filter((i: any) => i.kind === "new").map((i: any) => i.label);

describe("reading a syllabus", () => {
  test("saves weeks mapped to skills and the exams with dates, and adds the skills it proposed", async () => {
    const { ctx, extractor } = context();
    const { course, skillId } = await bank(ctx);
    const { document, res } = await readDoc(ctx, course.id, "syllabus");
    expect(res.status).toBe(200);
    expect((await body(res)).document.extractionStatus).toBe("done");
    expect(extractor.docCalls[0]!.existingSkills.length).toBeGreaterThan(20);
    // A syllabus has no questions.
    expect((await body(await ctx.send("token-alex", "GET", `/documents/${document.id}/questions`))).questions).toEqual([]);

    const plan = await body(await ctx.send("token-alex", "GET", `/courses/${course.id}/plan`));
    expect(plan.mode).toBe("study_along");
    expect(plan.weeks.map((w: any) => [w.week, w.title, w.startsOn])).toEqual([
      [1, "Proofs", inDays(-14)],
      [2, "Graphs", inDays(-7)],
      [3, "DFAs", inDays(14)],
    ]);
    expect(plan.weeks[0].skillIds.sort()).toEqual([skillId("Direct proof"), skillId("Proof by contradiction")].sort());
    // The new skill is created; an unknown name is dropped.
    const { skills } = await body(await ctx.send("token-alex", "GET", `/courses/${course.id}`));
    const coloring = skills.find((s: any) => s.name === "Graph coloring");
    expect(coloring).toMatchObject({ source: "ai", requires: [skillId("Graphs")] });
    expect(plan.weeks[1].skillIds).toEqual([coloring.id]);
    // Exams without a date are skipped.
    expect(plan.exams.map((e: any) => [e.name, e.date, e.throughWeek])).toEqual([
      ["Midterm", inDays(10), 2],
      ["Final", inDays(60), null],
    ]);

    // Reading it again replaces the weeks and updates exams by name.
    extractor.syllabus = { ...syllabus(), weeks: [syllabus().weeks[0]!], exams: [{ name: "midterm", date: inDays(12), throughWeek: 1 }] };
    await ctx.send("token-alex", "POST", `/documents/${document.id}/extract`);
    const again = await body(await ctx.send("token-alex", "GET", `/courses/${course.id}/plan`));
    expect(again.weeks.map((w: any) => w.week)).toEqual([1]);
    expect(again.exams.map((e: any) => [e.name, e.date, e.throughWeek])).toEqual([
      ["Midterm", inDays(12), 1],
      ["Final", inDays(60), null],
    ]);
  });

  test("an AI failure shows its message", async () => {
    const { ctx, extractor } = context();
    const { course } = await bank(ctx);
    extractor.syllabus = new CourseDocError("The AI service is busy. Try again in a few minutes.");
    const { res } = await readDoc(ctx, course.id, "syllabus");
    expect(res.status).toBe(502);
    expect((await body(res)).document).toMatchObject({ extractionStatus: "failed", extractionError: expect.stringContaining("busy") });
  });
});

describe("the plan routes", () => {
  test("weeks, exams and rubric weights can be corrected, and only by their owner", async () => {
    const { ctx } = context();
    const { course, skillId } = await bank(ctx);
    const { course: samCourse, skillId: samSkill } = await bank(ctx, "token-sam");

    const weeks = [
      { week: 1, startsOn: inDays(-3), title: "Logic", topics: "", skillIds: [skillId("Propositional logic")] },
      { week: 2, startsOn: null, title: "Sets", topics: "Set notation", skillIds: [] },
    ];
    const put = await ctx.send("token-alex", "PUT", `/courses/${course.id}/weeks`, { weeks });
    expect(put.status).toBe(200);
    expect((await body(put)).weeks.map((w: any) => [w.week, w.skillIds.length])).toEqual([[1, 1], [2, 0]]);
    expect((await ctx.send("token-alex", "PUT", `/courses/${course.id}/weeks`, { weeks: [weeks[0], weeks[0]] })).status).toBe(400);
    expect(
      (await ctx.send("token-alex", "PUT", `/courses/${course.id}/weeks`, { weeks: [{ ...weeks[0], skillIds: [samSkill("Graphs")] }] })).status,
    ).toBe(400);
    expect((await ctx.send("token-alex", "PUT", `/courses/${course.id}/weeks`, { weeks: [{ ...weeks[0], startsOn: "2027-02-30" }] })).status).toBe(400);

    const created = await ctx.send("token-alex", "POST", `/courses/${course.id}/exams`, { name: "Midterm", date: inDays(5), throughWeek: 2 });
    expect(created.status).toBe(201);
    const { exam } = await body(created);
    expect((await body(await ctx.send("token-alex", "PATCH", `/exams/${exam.id}`, { date: inDays(6) }))).exam.date).toBe(inDays(6));
    // Removing week 2 clears the exam's "through week 2".
    await ctx.send("token-alex", "PUT", `/courses/${course.id}/weeks`, { weeks: [weeks[0]] });
    expect((await body(await ctx.send("token-alex", "GET", `/courses/${course.id}/plan`))).exams[0].throughWeek).toBeNull();

    const { document } = await readDoc(ctx, course.id, "rubric");
    const weights = [{ skillId: skillId("DFAs"), points: 30 }];
    expect((await body(await ctx.send("token-alex", "PUT", `/documents/${document.id}/weights`, { weights }))).weights).toEqual(weights);
    expect(
      (await ctx.send("token-alex", "PUT", `/documents/${document.id}/weights`, { weights: [{ skillId: samSkill("DFAs"), points: 3 }] })).status,
    ).toBe(400);

    expect((await body(await ctx.send("token-alex", "PATCH", `/courses/${course.id}`, { mode: "cram" }))).course.mode).toBe("cram");
    expect((await ctx.send("token-alex", "PATCH", `/courses/${course.id}`, { mode: "sprint" })).status).toBe(400);

    // Sam can't read or change any of it.
    for (const [method, path, json] of [
      ["GET", `/courses/${course.id}/plan`, undefined],
      ["PUT", `/courses/${course.id}/weeks`, { weeks: [] }],
      ["POST", `/courses/${course.id}/exams`, { name: "X", date: inDays(1) }],
      ["PATCH", `/exams/${exam.id}`, { name: "X" }],
      ["DELETE", `/exams/${exam.id}`, undefined],
      ["PUT", `/documents/${document.id}/weights`, { weights: [] }],
      ["PATCH", `/courses/${course.id}`, { mode: "study_along" }],
    ] as const) {
      expect((await ctx.send("token-sam", method, path, json)).status).toBe(404);
    }
    const alex = await body(await ctx.send("token-alex", "GET", `/courses/${course.id}/plan`));
    expect(alex).toMatchObject({ mode: "cram", exams: [{ name: "Midterm" }], weeks: [{ week: 1 }] });
    expect(alex.rubrics[0].weights).toEqual(weights);
    // And Sam's own course has no plan.
    expect(await body(await ctx.send("token-sam", "GET", `/courses/${samCourse.id}/plan`))).toMatchObject({ weeks: [], exams: [], rubrics: [] });

    expect((await ctx.send("token-alex", "DELETE", `/exams/${exam.id}`)).status).toBe(200);
    expect((await body(await ctx.send("token-alex", "GET", `/courses/${course.id}/plan`))).exams).toEqual([]);
  });
});

describe("study-along mode", () => {
  test("practices only skills from weeks that have started", async () => {
    const { ctx } = context();
    const { course, skillId } = await bank(ctx);

    // Without a syllabus, everything is open.
    let p = await progress(ctx, course.id);
    expect(p.plan).toMatchObject({ mode: "study_along", hasSyllabus: false, heldBack: 0 });
    expect(newLabels(p).sort()).toEqual(["1", "2", "3"]);

    await readDoc(ctx, course.id, "syllabus");
    p = await progress(ctx, course.id);
    expect(p.plan).toMatchObject({ hasSyllabus: true, weekCount: 3, currentWeek: { week: 2 }, exam: { name: "Midterm", daysLeft: 10 } });
    // The DFA question waits for week 3. Its unit (regular languages) waits with it.
    expect(newLabels(p).sort()).toEqual(["1", "2"]);
    const dfa = p.skills.find((s: any) => s.skillId === skillId("DFAs"));
    const nfa = p.skills.find((s: any) => s.skillId === skillId("NFAs"));
    expect(dfa).toMatchObject({ week: 3, inPlan: false });
    expect(nfa).toMatchObject({ week: 3, inPlan: false });
    expect(p.skills.find((s: any) => s.skillId === skillId("Direct proof"))).toMatchObject({ week: 1, inPlan: true });
    // A skill the syllabus doesn't place is never held back.
    expect(p.skills.find((s: any) => s.skillId === skillId("Turing machines"))).toMatchObject({ week: null, inPlan: true });
    expect(p.plan.heldBack).toBe(5);
    expect(p.next.counts.practicable).toBe(2);
  });
});

describe("cram mode", () => {
  test("ranks by past exams' points, then by a rubric, within what the next exam covers", async () => {
    const { ctx } = context();
    const { course, skillId } = await bank(ctx);
    await ctx.send("token-alex", "PATCH", `/courses/${course.id}`, { mode: "cram" });

    // From the one past exam: proofs are worth 15 of 20 points, DFAs 5.
    let p = await progress(ctx, course.id);
    expect(p.plan.weightSource).toMatchObject({ kind: "exam", documents: 1 });
    const share = (name: string) => p.skills.find((s: any) => s.skillId === skillId(name)).examShare;
    expect(share("Proof by contradiction")).toBeCloseTo(0.375);
    expect(share("DFAs")).toBeCloseTo(0.25);
    expect(share("Turing machines")).toBeNull();
    expect(newLabels(p)).toEqual(["2", "1", "3"]);
    expect(p.next.items[0].reason).toContain("worth about 75% of the exam");

    // A rubric wins over past exams.
    const { document } = await readDoc(ctx, course.id, "rubric");
    await ctx.send("token-alex", "PUT", `/documents/${document.id}/weights`, {
      weights: [
        { skillId: skillId("DFAs"), points: 30 },
        { skillId: skillId("Direct proof"), points: 10 },
      ],
    });
    p = await progress(ctx, course.id);
    expect(p.plan.weightSource).toMatchObject({ kind: "rubric", title: "rubric" });
    expect(newLabels(p)[0]).toBe("3");

    // An exam that covers only the first weeks leaves the DFA week out.
    await readDoc(ctx, course.id, "syllabus");
    p = await progress(ctx, course.id);
    expect(p.plan.exam).toMatchObject({ name: "Midterm", throughWeek: 2 });
    expect(newLabels(p).sort()).toEqual(["1", "2"]);
    expect(p.skills.find((s: any) => s.skillId === skillId("Direct proof")).examShare).toBe(1);
  });

  test("a rubric is read into points per skill, split between the skills a part tests", async () => {
    const { ctx, extractor } = context();
    const { course, skillId } = await bank(ctx);
    extractor.rubric = {
      examName: "Midterm",
      items: [
        { topic: "Q1 proofs", points: 20, skills: ["Direct proof", "proof by CONTRADICTION"] },
        { topic: "Q2 automata", points: 15, skills: ["DFAs", "Made-up skill"] },
        { topic: "Name", points: 0, skills: ["DFAs"] },
      ],
    };
    const { document } = await readDoc(ctx, course.id, "rubric");
    const plan = await body(await ctx.send("token-alex", "GET", `/courses/${course.id}/plan`));
    const rubric = plan.rubrics.find((r: any) => r.documentId === document.id);
    expect(Object.fromEntries(rubric.weights.map((w: any) => [w.skillId, w.points]))).toEqual({
      [skillId("Direct proof")]: 10,
      [skillId("Proof by contradiction")]: 10,
      [skillId("DFAs")]: 15,
    });
    expect(plan.weights.source.kind).toBe("rubric");
  });
});

describe("plan helpers", () => {
  const mastered = (lastDaysAgo: number, dueInDays: number): SkillProgress => ({
    skillId: "s",
    known: 0.97,
    phase: "secure",
    evidence: 5,
    correct: 5,
    lastPracticedAt: new Date(Date.now() - lastDaysAgo * DAY),
    due: new Date(Date.now() + dueInDays * DAY),
    stability: 20,
    reviews: 1,
    lapses: 0,
    confidentMiss: false,
    masteredAt: null,
    timesMastered: 1,
    lastReviewAt: null,
  });

  test("an exam pulls a later review forward to about a fifth of the time left", () => {
    const now = new Date();
    const exam = new Date(Date.now() + 20 * DAY);
    // Practiced 5 days ago, exam in 20: the gap is 0.2 × 25 = 5 days, so it's due now.
    expect(isDue(mastered(5, 30), now, exam)).toBe(true);
    expect(isDue(mastered(5, 30), now)).toBe(false);
    // Practiced yesterday: the review comes 5 days after that.
    const p = mastered(1, 30);
    expect(isDue(p, now, exam)).toBe(false);
    expect(Math.round((reviewDate(p, exam)!.getTime() - p.lastPracticedAt!.getTime()) / DAY)).toBe(4);
    // A review already before the exam isn't moved.
    expect(reviewDate(mastered(1, 3), exam)!.getTime()).toBe(mastered(1, 3).due!.getTime());
  });

  test("dates, today and each skill's week", () => {
    expect(isIsoDate("2027-01-15")).toBe(true);
    expect(isIsoDate("2027-02-30")).toBe(false);
    expect(daysBetween("2027-01-01", "2027-01-15")).toBe(14);
    const now = new Date("2027-01-15T03:00:00Z");
    expect(studentToday("2027-01-14", now)).toBe("2027-01-14");
    expect(studentToday("2027-03-01", now)).toBe("2027-01-15");
    expect(studentToday(undefined, now)).toBe("2027-01-15");

    const weeks = [
      { id: "w1", week: 1, startsOn: null, title: "", topics: "", skillIds: ["a"] },
      { id: "w2", week: 2, startsOn: null, title: "", topics: "", skillIds: ["b", "a"] },
    ];
    const weekOf = weekOfSkills(weeks, [
      { id: "a", unit: "U" },
      { id: "b", unit: "V" },
      { id: "c", unit: "U" },
      { id: "d", unit: "" },
    ]);
    expect(Object.fromEntries(weekOf)).toEqual({ a: 1, b: 2, c: 1 });
  });
});
