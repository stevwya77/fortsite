import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { answerKeyError, checkAnswer } from "./automata";
import type { Db } from "./db";
import { createLocalDb } from "./db/local";
import { createDevAuth, isLocalHost } from "./dev-auth";
import { DEMO_COURSE, DEMO_QUESTIONS, hasDemo, seedDemo } from "./seed";
import { createLocalStorage } from "./storage";
import { body, setup } from "./test-helpers";

// The offline tools: dev sign-in (no Clerk) and the made-up seed data.

let db: Db;
beforeAll(async () => {
  db = await createLocalDb();
});
beforeEach(async () => {
  await db.execute(sql`truncate table users cascade`);
});

const storage = () => createLocalStorage(mkdtempSync(join(tmpdir(), "fortsite-seed-")));

describe("dev sign-in", () => {
  test("turns dev:<name> tokens into dev students and rejects anything else", async () => {
    const auth = createDevAuth();
    expect(await auth.verify("dev:student")).toBe("dev_student");
    expect(await auth.verify("dev:sam")).toBe("dev_sam");
    for (const bad of ["", "dev:", "dev:Student", "dev:a b", "student", "sk_test_123", `dev:${"a".repeat(33)}`]) {
      expect(await auth.verify(bad)).toBeNull();
    }
  });

  test("only answers requests addressed to this machine", () => {
    for (const ok of ["localhost", "localhost:5173", "127.0.0.1:3000", "[::1]:3000"]) expect(isLocalHost(ok)).toBe(true);
    for (const bad of [null, "", "evil.example", "localhost.evil.example", "127.0.0.1.nip.io"]) expect(isLocalHost(bad)).toBe(false);
  });

  test("is never part of the deployed Lambda handler", async () => {
    const handler = await Bun.file(join(import.meta.dir, "index.ts")).text();
    expect(handler).not.toContain("dev-auth");
    expect(handler).not.toContain("seed");
  });
});

describe("made-up seed data", () => {
  test("every answer key reads and accepts itself", () => {
    const keyed = DEMO_QUESTIONS.filter((q) => q.answerKind);
    expect(keyed.map((q) => q.answerKind).sort()).toEqual(["dfa", "dfa", "nfa", "regex", "regex"]);
    for (const q of keyed) {
      expect(answerKeyError(q.answerKind!, q.answerKey!)).toBeNull();
      expect(checkAnswer(q.answerKind!, q.answerKey!, q.answerKey!)).toEqual({ result: "equivalent" });
    }
  });

  test("gives the student a reviewed bank, a plan and a history the Study tab can use", async () => {
    const { send } = setup(db);
    await seedDemo(db, storage(), "clerk_alex");
    expect(await hasDemo(db, "clerk_alex")).toBe(true);

    const { courses } = await body(await send("token-alex", "GET", "/courses"));
    expect(courses.map((c: any) => c.name)).toEqual([DEMO_COURSE]);
    const courseId = courses[0].id;

    const { questions } = await body(await send("token-alex", "GET", `/courses/${courseId}/questions`));
    expect(questions).toHaveLength(DEMO_QUESTIONS.length);
    expect(questions.filter((q: any) => q.status === "draft")).toHaveLength(1);

    const progress = await body(await send("token-alex", "GET", `/courses/${courseId}/progress`));
    expect(progress.plan.hasSyllabus).toBe(true);
    expect(progress.plan.exam?.name).toBe("Midterm (made-up)");
    const phases = new Set(progress.skills.filter((s: any) => s.evidence > 0).map((s: any) => s.phase));
    expect(phases.has("learn")).toBe(true);
    expect([...phases].some((p) => p === "secure" || p === "maintain")).toBe(true);
    expect(progress.next.items.some((i: any) => i.kind === "continue")).toBe(true);

    // A finished, back-dated attempt opens like any other.
    const q1 = questions.find((q: any) => q.label === "1");
    const { attempts } = await body(await send("token-alex", "GET", `/questions/${q1.id}/attempts`));
    expect(attempts.length).toBeGreaterThan(0);
    expect((await send("token-alex", "GET", `/attempts/${attempts[0].id}`)).status).toBe(200);
  });

  test("stays private to the student it was made for", async () => {
    const { send } = setup(db);
    const { courseId } = await seedDemo(db, storage(), "clerk_alex");
    expect(await hasDemo(db, "clerk_sam")).toBe(false);
    expect((await body(await send("token-sam", "GET", "/courses"))).courses).toEqual([]);
    expect((await send("token-sam", "GET", `/courses/${courseId}`)).status).toBe(404);
    expect((await send("token-sam", "GET", `/courses/${courseId}/progress`)).status).toBe(404);
  });
});
