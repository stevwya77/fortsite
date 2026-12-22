import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { schema, type Db } from "./db";
import { createLocalDb } from "./db/local";
import { DAY_MS } from "./learning/mastery";
import { isoDay } from "./learning/scheduling";
import { buildSession, DEFAULT_PACE, homeState, minutesPerStep, type Session, type SessionItem } from "./learning/sessions";
import { seedDemo } from "./seed";
import { createLocalStorage } from "./storage";
import { body, fakeExtractor, pdf, setup } from "./test-helpers";

// The Home page: study sessions that fit a length of time, and which one
// action the student sees first.

const NOW = new Date("2026-03-10T12:00:00Z");
const item = (kind: SessionItem["kind"], id: string): SessionItem => ({
  kind,
  questionId: id,
  skillId: kind === "learn" ? `skill-${id}` : null,
});

describe("pace", () => {
  const took = (minutes: number, steps: number) => ({ startedAt: new Date(NOW.getTime() - minutes * 60_000), finishedAt: NOW, steps });

  test("is the median of questions finished in one sitting, once there are three", () => {
    expect(minutesPerStep([took(10, 5), took(20, 5)])).toBe(DEFAULT_PACE);
    expect(minutesPerStep([took(10, 5), took(20, 5), took(30, 5)])).toBe(4);
    // Left open overnight: not a pace.
    expect(minutesPerStep([took(10, 5), took(20, 5), took(600, 5)])).toBe(DEFAULT_PACE);
  });
});

describe("building a session", () => {
  const items = [item("review", "r1"), item("review", "r2"), item("learn", "l1"), item("new", "n1")];
  const ids = (s: Session | null) => s?.items.map((i) => i.questionId);

  test("alternates reviews and weak skills, then new questions, within the time", () => {
    const s = buildSession(items, 45, () => 10)!;
    expect(ids(s)).toEqual(["r1", "l1", "r2", "n1"]);
    expect(s).toMatchObject({ minutes: 45, estimate: 40, reviews: 2, focusSkillId: "skill-l1" });
    expect(ids(buildSession(items, 10, () => 10))).toEqual(["r1"]);
  });

  test("skips a question that doesn't fit, and falls back to the shortest one", () => {
    const length: Record<string, number> = { r1: 30, r2: 25, l1: 8, n1: 40 };
    const minutesOf = (i: SessionItem) => length[i.questionId!]!;
    expect(ids(buildSession(items, 10, minutesOf))).toEqual(["l1"]);
    const only = buildSession([items[0]!, items[1]!], 10, minutesOf)!;
    expect(ids(only)).toEqual(["r2"]);
    expect(only.estimate).toBe(25);
    expect(buildSession([], 10, minutesOf)).toBeNull();
  });
});

describe("the main action", () => {
  const session: Session = { minutes: 25, estimate: 20, items: [item("new", "n1")], reviews: 0, focusSkillId: null };
  const base = {
    practicable: 5,
    inMode: 5,
    exams: { uploaded: 1, splitting: 0, drafts: 0 },
    resumeAt: null,
    daysLeft: 9,
    sessions: [session],
    reviewsReady: false,
    finishedToday: false,
    now: NOW,
  };
  const ago = (days: number) => new Date(NOW.getTime() - days * DAY_MS);

  test("follows the student from the first upload to being caught up", () => {
    const empty = { ...base, practicable: 0, inMode: 0, sessions: [] };
    expect(homeState({ ...empty, exams: { uploaded: 0, splitting: 0, drafts: 0 } })).toBe("upload");
    expect(homeState(empty)).toBe("split");
    expect(homeState({ ...empty, exams: { uploaded: 1, splitting: 1, drafts: 0 } })).toBe("splitting");
    expect(homeState({ ...empty, exams: { uploaded: 1, splitting: 0, drafts: 4 } })).toBe("check_questions");
    expect(homeState(base)).toBe("session");
    expect(homeState({ ...base, finishedToday: true })).toBe("caught_up");
    expect(homeState({ ...base, finishedToday: true, reviewsReady: true })).toBe("session");
    expect(homeState({ ...base, sessions: [] })).toBe("caught_up");
    expect(homeState({ ...base, inMode: 0, sessions: [] })).toBe("held_back");
  });

  test("an unfinished question comes first while it's fresh, and an exam tomorrow before that", () => {
    expect(homeState({ ...base, resumeAt: ago(1) })).toBe("resume");
    expect(homeState({ ...base, resumeAt: ago(5) })).toBe("session");
    expect(homeState({ ...base, resumeAt: ago(5), sessions: [] })).toBe("resume");
    expect(homeState({ ...base, resumeAt: ago(1), daysLeft: 1 })).toBe("final_review");
    expect(homeState({ ...base, daysLeft: 2 })).toBe("session");
  });
});

describe("GET /courses/:id/home", () => {
  let db: Db;
  beforeAll(async () => {
    db = await createLocalDb();
  });
  beforeEach(async () => {
    await db.execute(sql`truncate table users cascade`);
  });

  const seeded = async () => {
    const ctx = setup(db);
    const { courseId } = await seedDemo(db, createLocalStorage(mkdtempSync(join(tmpdir(), "fortsite-home-"))), "clerk_alex");
    const home = async (query = "") => body(await ctx.send("token-alex", "GET", `/courses/${courseId}/home${query}`));
    return { ctx, courseId, home };
  };

  test("another student gets 404, and nobody signed in gets 401", async () => {
    const { ctx, courseId } = await seeded();
    expect((await ctx.send("token-sam", "GET", `/courses/${courseId}/home`)).status).toBe(404);
    expect((await ctx.app.request(`/courses/${courseId}/home`)).status).toBe(401);
  });

  test("walks a new student from upload to checking questions", async () => {
    const extractor = fakeExtractor();
    extractor.next = {
      questions: [
        {
          label: "1",
          prompt: "Design a DFA.",
          points: 5,
          topic: "DFAs",
          steps: [{ outline: "Track parity", work: "w", skills: ["DFAs"] }],
          decoys: [],
          exactAnswer: { kind: "none", key: "" },
        },
      ],
      newSkills: [],
    };
    const { send, upload } = setup(db, { extractor });
    const { course } = await body(await send("token-alex", "POST", "/courses", { name: "CS103", starter: "cs103" }));
    const home = async () => body(await send("token-alex", "GET", `/courses/${course.id}/home`));
    expect(await home()).toMatchObject({ state: "upload", sessions: [], resume: null, toCheck: null, exam: null });
    // A syllabus isn't an exam.
    await upload("token-alex", { file: pdf(), title: "Syllabus", kind: "syllabus", courseId: course.id });
    expect((await home()).state).toBe("upload");
    const { document } = await body(await upload("token-alex", { file: pdf(), title: "Midterm", courseId: course.id }));
    expect((await home()).state).toBe("split");
    await send("token-alex", "POST", `/documents/${document.id}/extract`);
    expect(await home()).toMatchObject({
      state: "check_questions",
      toCheck: { documentId: document.id, title: "Midterm", questions: 1 },
    });
  });

  test("offers the unfinished question by exam and number, never its topic, and keeps it out of sessions", async () => {
    const { home, ctx, courseId } = await seeded();
    const h = await home();
    expect(h.state).toBe("resume");
    expect(h.resume).toMatchObject({ label: "8", document: "Made-up practice set", stage: "unit" });
    expect(Object.keys(h.resume).sort()).toEqual(["attemptId", "document", "label", "stage"]);
    const { questions } = await body(await ctx.send("token-alex", "GET", `/courses/${courseId}/questions`));
    const open = questions.find((q: any) => q.label === "8").id;
    expect(h.sessions.map((s: any) => s.minutes)).toEqual([10, 25, 45]);
    for (const s of h.sessions) {
      expect(s.items.length).toBeGreaterThan(0);
      expect(s.items.some((i: any) => i.questionId === open)).toBe(false);
    }
    expect(h.progress.skills).toBe(26);
    expect(h.progress.mastered).toBeGreaterThan(0);
    expect(h.toCheck.questions).toBe(1);

    // Left alone for days, it steps back and the session leads.
    await db.execute(sql`update attempts set updated_at = now() - interval '5 days' where finished_at is null`);
    const later = await home();
    expect(later.state).toBe("session");
    expect(later.resume.label).toBe("8");
  });

  test("a session's drill opens the question it planned", async () => {
    const { ctx, home } = await seeded();
    const longest = (await home()).sessions.at(-1);
    const drill = longest.items.find((i: any) => i.kind === "learn");
    expect(longest.focus.name).toBeTruthy();
    const started = await body(await ctx.send("token-alex", "POST", `/skills/${drill.skillId}/practice`, { questionId: drill.questionId }));
    expect(started.question.id).toBe(drill.questionId);
    // A question that isn't the student's is ignored, not opened.
    const other = await ctx.send("token-sam", "POST", `/skills/${drill.skillId}/practice`, { questionId: drill.questionId });
    expect(other.status).toBe(404);
  });

  test("the day before the exam it's a final review without untried questions", async () => {
    const { home, ctx, courseId } = await seeded();
    const tomorrow = isoDay(new Date(Date.now() + DAY_MS));
    await ctx.send("token-alex", "POST", `/courses/${courseId}/exams`, { name: "Quiz", date: tomorrow, throughWeek: 5 });
    const h = await home();
    expect(h).toMatchObject({ state: "final_review", exam: { name: "Quiz", daysLeft: 1 } });
    expect(h.sessions.flatMap((s: any) => s.items).some((i: any) => i.kind === "new")).toBe(false);
  });

  test("says caught up once a question was finished today and no review can be done", async () => {
    const { home } = await seeded();
    // Everything was practiced just now, so nothing due can come up again today.
    await db.execute(sql`delete from attempts where finished_at is null`);
    await db.update(schema.attempts).set({ createdAt: new Date(), finishedAt: new Date() });
    await db.update(schema.questions).set({ status: "draft" }).where(eq(schema.questions.label, "8"));
    const h = await home();
    expect(h.sessions.every((s: any) => s.reviews === 0)).toBe(true);
    expect(h.state).toBe("caught_up");
  });
});
