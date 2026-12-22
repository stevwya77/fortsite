import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { z } from "zod";
import type { AnswerKind } from "../automata";
import { schema, type Db } from "../db";
import { readJson, type CurrentUser, type Env } from "../http";
import { practiceCandidates } from "../learning/history";
import { pickForSkill } from "../learning/recommendations";
import { mistakesFor } from "../mistakes";
import { ownedQuestion, ownedSkill } from "../queries";
import { userPrefix, type FileStorage } from "../storage";
import { findSymbols } from "../symbols";
import type { Tutor, WorkStage } from "../tutor";
import {
  attemptDetail,
  MAX_DEPTH,
  openAttempt,
  ownedAttempt,
  questionDetail,
  startAttempt,
  unitQuestion,
  updateAttempt,
  type Attempt,
  type Detail,
  type Question,
} from "./attempts";
import { recordEvidence } from "./evidence";
import { answerFocus, finishExplanation, focusOn, focusView, openFocus } from "./focus";
import { aiFeedback, gradeExactAnswer, gradeOutline, gradeUnits, type Graded } from "./grading";
import { deletePhotos, photoKeys } from "./photos";
import { smallerFromBank, writePractice } from "./problems";
import { publicResponse, saveResponse } from "./responses";
import { attemptView } from "./view";

// The solving flow (milestone 3). A student practices one question in five
// stages: unpack, outline, set up, solve, check. Before them, a quick unit
// step asks which units of the course the question uses. Each stage's work and the
// feedback on it is saved as a stage response. Stuck on a step, the student
// can branch into a smaller problem for that step's skill, two levels deep.

const { attempts, stageResponses, symbolDefinitions } = schema;

/** Photos of handwritten work: the same limits and types as uploads the AI can read. */
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
const PHOTO_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

/** Hints per step get more direct each time, up to this many. */
const MAX_HINTS = 3;

const LESSON_MOVED = "The lesson has moved on, maybe in another tab. Go back to the question and open it again.";

/** Stages 3 to 5, where the student writes work. They need the outline first. */
const WORK_STAGES: readonly string[] = ["setup", "solve", "check"] satisfies WorkStage[];

type Deps = {
  db: Db;
  storage: FileStorage;
  tutor: Tutor | null;
  currentUser: CurrentUser;
};

/** What requireOpenAttempt loads for a route: the student, their attempt and its question. */
type PracticeEnv = {
  Variables: Env["Variables"] & { practice: { user: schema.User; attempt: Attempt; detail: Detail } };
};

/** Matches the `practicable` SQL in queries.ts. */
const canPractice = (q: Question) => q.status === "reviewed" || q.origin === "practice";

export function practiceRoutes(app: Hono<Env>, { db, storage, tutor, currentUser }: Deps) {
  const view = (attempt: Attempt) => attemptView({ db, storage, tutor }, attempt);

  // Starts practicing a question, or picks up the unfinished attempt (unless `fresh`).
  app.post("/questions/:id/attempts", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const question = await ownedQuestion(db, user.id, c.req.param("id"));
    if (!question) return c.json({ error: "Not found" }, 404);
    const input = await readJson(c, z.object({ fresh: z.boolean().optional() }).optional());
    if (!input.ok) return input.response;
    if (!canPractice(question)) {
      return c.json({ error: "Review this question first, so you practice against a solution you've checked." }, 409);
    }
    const detail = await questionDetail(db, question.id);
    if (!detail?.real.length) return c.json({ error: "This question has no solution steps yet. Add them under Review." }, 409);

    if (!input.data?.fresh) {
      const open = await openAttempt(db, user.id, eq(attempts.questionId, question.id));
      if (open) return c.json(await view(open));
    }
    const created = await startAttempt(db, { ownerId: user.id, questionId: question.id });
    return c.json(await view(created), 201);
  });

  // Past attempts at one question (not the smaller problems inside them).
  app.get("/questions/:id/attempts", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const question = await ownedQuestion(db, user.id, c.req.param("id"));
    if (!question) return c.json({ error: "Not found" }, 404);
    const rows = await db
      .select()
      .from(attempts)
      .where(and(eq(attempts.ownerId, user.id), eq(attempts.questionId, question.id), isNull(attempts.parentAttemptId)))
      .orderBy(desc(attempts.createdAt));
    return c.json({
      attempts: rows.map((a) => ({ id: a.id, stage: a.stage, createdAt: a.createdAt, finishedAt: a.finishedAt })),
    });
  });

  app.get("/attempts/:id", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const attempt = await ownedAttempt(db, user.id, c.req.param("id"));
    if (!attempt) return c.json({ error: "Not found" }, 404);
    const result = await view(attempt);
    if (!result) return c.json({ error: "Not found" }, 404);
    return c.json(result);
  });

  app.delete("/attempts/:id", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const attempt = await ownedAttempt(db, user.id, c.req.param("id"));
    if (!attempt) return c.json({ error: "Not found" }, 404);
    const keys = await photoKeys(db, { attemptIds: [attempt.id] });
    await db.delete(attempts).where(eq(attempts.id, attempt.id));
    await deletePhotos(storage, keys);
    return c.json({ deleted: true });
  });

  /**
   * For every route that works on an attempt: lets the request through only if
   * the signed-in student owns the attempt and it isn't finished, and hands the
   * route the student, the attempt and its question as `c.get("practice")`.
   */
  const requireOpenAttempt = createMiddleware<PracticeEnv>(async (c, next) => {
    const user = await currentUser(c.get("authUserId"));
    const attempt = await ownedAttempt(db, user.id, c.req.param("id")!);
    if (!attempt) return c.json({ error: "Not found" }, 404);
    if (attempt.finishedAt) {
      return c.json({ error: "This attempt is finished. Start a new one to practice again." }, 409);
    }
    const detail = await attemptDetail(db, attempt);
    if (!detail) return c.json({ error: "Not found" }, 404);
    c.set("practice", { user, attempt, detail });
    await next();
  });

  // The unit step: which units of the course the question uses. Checked
  // exactly against the units of the skills its steps use, no AI. One try,
  // then the answer is shown, so it stays a quick warm-up rather than a gate.
  app.post("/attempts/:id/unit", requireOpenAttempt, async (c) => {
    const w = c.get("practice");
    if (!w.attempt.unitPending) return c.json({ error: "The unit step is already done." }, 409);
    const input = await readJson(c, z.object({ units: z.array(z.string().max(200)).max(50) }));
    if (!input.ok) return input.response;
    const unit = await unitQuestion(db, w.attempt, w.detail);
    if (!unit) {
      // The question's skills changed since the attempt started; nothing to ask now.
      const updated = await updateAttempt(db, w.attempt.id, { unitPending: false, stage: "unpack" });
      return c.json({ view: await view(updated) });
    }
    const picked = [...new Set(input.data.units)];
    if (!picked.every((u) => unit.choices.includes(u))) {
      return c.json({ error: "Those units don't match the course. Reload the page; it may have been edited." }, 400);
    }
    const result = gradeUnits(picked, unit.answer);
    await db.transaction((tx) =>
      saveResponse(
        tx,
        {
          attemptId: w.attempt.id,
          stage: "unit",
          kind: "submit",
          text: JSON.stringify(unit.choices.filter((u) => picked.includes(u))),
          verdict: result.verdict,
          feedback: result.feedback,
        },
        { unitPending: false },
      ),
    );
    const [updated] = await db.select().from(attempts).where(eq(attempts.id, w.attempt.id));
    return c.json({ view: await view(updated!), ...result });
  });

  // Stage 1: the goal and the givens, in the student's own words.
  app.post("/attempts/:id/unpack", requireOpenAttempt, async (c) => {
    const w = c.get("practice");
    const input = await readJson(c, z.object({ goal: z.string().trim().min(1).max(4000), givens: z.string().trim().min(1).max(4000) }));
    if (!input.ok) return input.response;
    const { goal, givens } = input.data;
    await db.update(attempts).set({ goalNote: goal, givensNote: givens }).where(eq(attempts.id, w.attempt.id));
    const result = await aiFeedback(tutor, (t) =>
      t.checkUnpack({ courseName: w.detail.courseName, prompt: w.detail.question.prompt, goal, givens }),
    );
    const saved = await db.transaction((tx) =>
      saveResponse(tx, {
        attemptId: w.attempt.id,
        stage: "unpack",
        kind: "submit",
        text: `Goal: ${goal}\nGivens: ${givens}`,
        ...result,
      }),
    );
    return c.json({ response: await publicResponse(storage, saved) });
  });

  // The optional part of unpack: define a notation symbol from the question in
  // your own words. Writing it again replaces the earlier words and clears the mark.
  app.post("/attempts/:id/symbols", requireOpenAttempt, async (c) => {
    const w = c.get("practice");
    const input = await readJson(c, z.object({ symbol: z.string().max(40), text: z.string().trim().min(1).max(2000) }));
    if (!input.ok) return input.response;
    const { symbol, text } = input.data;
    if (!findSymbols(w.detail.question.prompt).some((s) => s.key === symbol)) {
      return c.json({ error: "That symbol isn't in this question." }, 400);
    }
    await db
      .insert(symbolDefinitions)
      .values({ ownerId: w.user.id, attemptId: w.attempt.id, symbol, text })
      .onConflictDoUpdate({
        target: [symbolDefinitions.attemptId, symbolDefinitions.symbol],
        set: { text, matched: null, createdAt: new Date() },
      });
    return c.json({ view: await view(w.attempt) });
  });

  // After seeing the reference meaning: did your definition match it?
  app.post("/attempts/:id/symbols/:symbol/mark", requireOpenAttempt, async (c) => {
    const w = c.get("practice");
    const input = await readJson(c, z.object({ matched: z.boolean() }));
    if (!input.ok) return input.response;
    const [row] = await db
      .update(symbolDefinitions)
      .set({ matched: input.data.matched })
      .where(and(eq(symbolDefinitions.attemptId, w.attempt.id), eq(symbolDefinitions.symbol, c.req.param("symbol"))))
      .returning({ id: symbolDefinitions.id });
    if (!row) return c.json({ error: "Write your definition first." }, 409);
    return c.json({ view: await view(w.attempt) });
  });

  // Moves between stages. Going back is always allowed; going forward needs
  // the unit step answered, the notes from stage 1, and the outline before
  // setting up or solving.
  app.post("/attempts/:id/stage", requireOpenAttempt, async (c) => {
    const w = c.get("practice");
    const input = await readJson(c, z.object({ stage: z.enum(["unit", "unpack", "outline", "setup", "solve", "check"]) }));
    if (!input.ok) return input.response;
    const { stage } = input.data;
    const { attempt } = w;
    if (stage === "unit" && !attempt.unitPending) {
      const [answered] = await db
        .select({ id: stageResponses.id })
        .from(stageResponses)
        .where(and(eq(stageResponses.attemptId, attempt.id), eq(stageResponses.stage, "unit")))
        .limit(1);
      if (!answered) return c.json({ error: "This question has no unit step." }, 409);
    }
    if (stage !== "unit" && attempt.unitPending) {
      return c.json({ error: "Check off which units the question uses first." }, 409);
    }
    if (stage !== "unit" && stage !== "unpack" && (!attempt.goalNote || !attempt.givensNote)) {
      return c.json({ error: "Write down the goal and the givens first." }, 409);
    }
    if (WORK_STAGES.includes(stage) && !attempt.outlineDone) {
      return c.json({ error: "Put the outline in order first (or choose to see it)." }, 409);
    }
    return c.json(await view(await updateAttempt(db, attempt.id, { stage, updatedAt: new Date() })));
  });

  // Stage 2: the student's order for the outline. Checked exactly, no AI.
  app.post("/attempts/:id/outline", requireOpenAttempt, async (c) => {
    const w = c.get("practice");
    if (w.attempt.outlineDone) return c.json({ error: "The outline is already done." }, 409);
    const input = await readJson(c, z.object({ stepIds: z.array(z.string()).min(1).max(60) }));
    if (!input.ok) return input.response;
    const { stepIds } = input.data;
    const realIds = w.detail.real.map((s) => s.id);
    const decoyIds = new Set(w.detail.decoys.map((s) => s.id));
    const known = new Set([...realIds, ...decoyIds]);
    if (new Set(stepIds).size !== stepIds.length || !stepIds.every((id) => known.has(id))) {
      return c.json({ error: "These lines don't match the question. Reload the page; it may have been edited." }, 400);
    }

    const [{ tries }] = (await db
      .select({ tries: sql<number>`count(*)::int` })
      .from(stageResponses)
      .where(
        and(eq(stageResponses.attemptId, w.attempt.id), eq(stageResponses.stage, "outline"), eq(stageResponses.kind, "submit")),
      )) as [{ tries: number }];
    const attempt = tries + 1;
    const result = gradeOutline(stepIds, realIds, decoyIds, attempt);
    const outlineById = new Map([...w.detail.real, ...w.detail.decoys].map((s) => [s.id, s.outline]));
    const saved = await db.transaction((tx) =>
      saveResponse(
        tx,
        {
          attemptId: w.attempt.id,
          stage: "outline",
          kind: "submit",
          text: stepIds.map((id, i) => `${i + 1}. ${outlineById.get(id)}`).join("\n"),
          verdict: result.verdict,
          feedback: result.feedback,
        },
        result.correct ? { outlineDone: true } : {},
      ),
    );
    return c.json({ response: await publicResponse(storage, saved), marks: result.marks, correct: result.correct });
  });

  // Stage 2, when stuck: show the outline. Recorded, since it's a big hint.
  app.post("/attempts/:id/outline/reveal", requireOpenAttempt, async (c) => {
    const w = c.get("practice");
    if (!w.attempt.outlineDone) {
      await db.transaction((tx) =>
        saveResponse(
          tx,
          { attemptId: w.attempt.id, stage: "outline", kind: "reveal", verdict: "unchecked" },
          { outlineDone: true, outlineRevealed: true },
        ),
      );
    }
    const [updated] = await db.select().from(attempts).where(eq(attempts.id, w.attempt.id));
    return c.json(await view(updated!));
  });

  // Stages 3 to 5: typed work and/or a photo of handwritten work, checked one
  // step at a time. Sent as multipart form data: stage, step, text, photo.
  app.post("/attempts/:id/work", requireOpenAttempt, async (c) => {
    const w = c.get("practice");
    if (!w.attempt.outlineDone) return c.json({ error: "Put the outline in order first." }, 409);
    if (!(c.req.header("content-type") ?? "").includes("multipart/form-data")) {
      return c.json({ error: "Send the work as multipart/form-data" }, 415);
    }
    const body = await c.req.parseBody();
    const stage = String(body["stage"] ?? "");
    if (!WORK_STAGES.includes(stage)) return c.json({ error: "Unknown stage" }, 400);
    let step: number | null = null;
    if (stage === "solve") {
      // Digits only: Number("") is 0, so a missing step would count as the first one.
      const stepText = String(body["step"] ?? "").trim();
      if (!/^\d+$/.test(stepText) || Number(stepText) >= w.detail.real.length) {
        return c.json({ error: "Say which step this work is for" }, 400);
      }
      step = Number(stepText);
    }
    const text = String(body["text"] ?? "").trim();
    if (text.length > 20000) return c.json({ error: "That's too long. Keep typed work under 20,000 characters." }, 400);
    const photo = body["photo"] instanceof File && body["photo"].size > 0 ? body["photo"] : null;
    if (photo && !PHOTO_TYPES.has(photo.type)) {
      return c.json({ error: "Upload the photo as a JPEG, PNG or WebP. (iPhone HEIC photos need converting to JPEG.)" }, 415);
    }
    if (photo && photo.size > MAX_PHOTO_BYTES) return c.json({ error: "The photo is larger than 4 MB" }, 413);
    if (!text && !photo) return c.json({ error: "Type your work or add a photo of it" }, 400);

    const responseId = crypto.randomUUID();
    const photoKey = photo ? `${userPrefix(w.user.id)}attempts/${w.attempt.id}/${responseId}` : null;
    if (photo) await storage.put(photoKey!, photo);

    const q = w.detail.question;
    let result: Graded;
    if (stage === "check" && q.answerKind !== "none" && text) {
      // Automata and regexes are checked exactly by code.
      result = gradeExactAnswer(q.answerKind as AnswerKind, q.answerKey, text);
    } else {
      result = await aiFeedback(tutor, async (t) =>
        t.checkWork({
          courseName: w.detail.courseName,
          prompt: q.prompt,
          solution: w.detail.real.map((s) => ({ outline: s.outline, work: s.work })),
          stage: stage as WorkStage,
          step,
          goal: w.attempt.goalNote,
          givens: w.attempt.givensNote,
          text,
          // A lesson fits while the student is still working, not on the final answer.
          mistakes: stage === "check" ? [] : mistakesFor(w.detail.real.flatMap((s) => s.skills.map((t) => t.name))),
          photo: photo ? { bytes: new Uint8Array(await photo.arrayBuffer()), contentType: photo.type } : null,
        }),
      );
    }
    const { verdict } = result;
    let saved: schema.StageResponse;
    try {
      saved = await db.transaction(async (tx) => {
        if (step !== null && verdict !== "unchecked") {
          await recordEvidence(tx, w.attempt, w.detail.real[step]!, step, verdict, "check");
        }
        return saveResponse(tx, {
          id: responseId,
          attemptId: w.attempt.id,
          stage: stage as WorkStage,
          stepPosition: step,
          kind: "submit",
          text,
          photoKey,
          ...result,
        });
      });
    } catch (err) {
      if (photoKey) await storage.delete(photoKey).catch(() => {});
      throw err;
    }
    return c.json({ response: await publicResponse(storage, saved) });
  });

  // A hint for the current stage or step, more direct each time it's asked.
  app.post("/attempts/:id/hint", requireOpenAttempt, async (c) => {
    const w = c.get("practice");
    if (!tutor) return c.json({ error: "The AI tutor isn't set up on this server, so hints are off." }, 503);
    const input = await readJson(
      c,
      z.object({
        stage: z.enum(["unpack", "outline", "setup", "solve", "check"]),
        step: z.number().int().min(0).nullish(),
      }),
    );
    if (!input.ok) return input.response;
    const { stage } = input.data;
    const step = stage === "solve" ? (input.data.step ?? null) : null;
    if (stage === "solve" && (step === null || step >= w.detail.real.length)) {
      return c.json({ error: "Say which step you'd like a hint for" }, 400);
    }
    const sameSpot = and(
      eq(stageResponses.attemptId, w.attempt.id),
      eq(stageResponses.stage, stage),
      step === null ? isNull(stageResponses.stepPosition) : eq(stageResponses.stepPosition, step),
    );
    const earlier = await db.select().from(stageResponses).where(sameSpot).orderBy(desc(stageResponses.createdAt));
    const level = earlier.filter((r) => r.kind === "hint").length + 1;
    if (level > MAX_HINTS) {
      return c.json(
        { error: "That's every hint for this step. Try a smaller problem on it, or move on and come back." },
        409,
      );
    }
    // A TutorError becomes a 502 with its message (app.ts onError).
    const hint = await tutor.hint({
      courseName: w.detail.courseName,
      prompt: w.detail.question.prompt,
      solution: w.detail.real.map((s) => ({ outline: s.outline, work: s.work })),
      stage,
      step,
      level,
      goal: w.attempt.goalNote,
      givens: w.attempt.givensNote,
      lastTry: earlier.find((r) => r.kind === "submit")?.text ?? "",
    });
    const saved = await db.transaction(async (tx) => {
      if (step !== null) await recordEvidence(tx, w.attempt, w.detail.real[step]!, step, "incorrect", "hint");
      return saveResponse(tx, { attemptId: w.attempt.id, stage, stepPosition: step, kind: "hint", feedback: hint });
    });
    return c.json({ response: await publicResponse(storage, saved), hintsLeft: MAX_HINTS - level });
  });

  // Stuck on a step: practice a smaller problem for its skill, then come back.
  // Uses a smaller question from the bank if there is one, else has the AI write one.
  app.post("/attempts/:id/smaller", requireOpenAttempt, async (c) => {
    const w = c.get("practice");
    if (w.attempt.depth >= MAX_DEPTH) {
      return c.json({ error: "You're already two problems deep. Finish this one, then go back up." }, 409);
    }
    const input = await readJson(c, z.object({ step: z.number().int().min(0) }));
    if (!input.ok) return input.response;
    const step = w.detail.real[input.data.step];
    if (!step) return c.json({ error: "Unknown step" }, 400);
    const skillIds = step.skills.map((s) => s.skillId);

    // Skip this question and the ones above it in the loop.
    const exclude = [w.attempt.questionId];
    let parentId = w.attempt.parentAttemptId;
    while (parentId) {
      const [parent] = await db.select().from(attempts).where(eq(attempts.id, parentId));
      if (!parent) break;
      exclude.push(parent.questionId);
      parentId = parent.parentAttemptId;
    }

    let questionId = skillIds.length && w.detail.courseId
      ? await smallerFromBank(db, w.user.id, w.detail.courseId, skillIds, exclude, w.detail.real.length)
      : null;
    let generated = false;
    if (!questionId) {
      if (!tutor) {
        return c.json({ error: "No smaller question in your bank uses this step's skill yet." }, 404);
      }
      questionId = await writePractice(
        db,
        tutor,
        w.detail.question,
        step,
        w.detail.courseName,
        step.skills.map((s) => ({ id: s.skillId, name: s.name })),
      );
      generated = true;
    }

    const child = await startAttempt(
      db,
      {
        ownerId: w.user.id,
        questionId,
        parentAttemptId: w.attempt.id,
        parentStep: input.data.step,
        focusSkillId: skillIds[0] ?? null,
        depth: w.attempt.depth + 1,
      },
      (tx) => recordEvidence(tx, w.attempt, step, input.data.step, "incorrect", "smaller"),
    );
    return c.json({ ...(await view(child)), generated }, 201);
  });

  // Focus Mode: a short lesson on the mistake behind a wrong step, then back to
  // it (focus.ts). This opens the lesson, or picks it up where it was left.
  app.post("/attempts/:id/focus", requireOpenAttempt, async (c) => {
    const w = c.get("practice");
    const input = await readJson(c, z.object({ responseId: z.uuid() }));
    if (!input.ok) return input.response;
    const found = await openFocus(db, w.attempt.id, input.data.responseId);
    if (!found) return c.json({ error: "There's no lesson for that work." }, 404);
    return c.json({ lesson: focusView(found.session, found.mistake) });
  });

  // Answers the part of the lesson the student is on: a choice, or a problem done alone.
  app.post("/attempts/:id/focus/:mistake/answer", requireOpenAttempt, async (c) => {
    const w = c.get("practice");
    const input = await readJson(
      c,
      z.discriminatedUnion("part", [
        // No choice means "I'm not sure".
        z.object({ part: z.literal("quick"), choice: z.number().int().min(0).nullable() }),
        z.object({ part: z.literal("guided"), choice: z.number().int().min(0) }),
        z.object({ part: z.literal("alone"), text: z.string().trim().min(1).max(4000) }),
      ]),
    );
    if (!input.ok) return input.response;
    const found = await focusOn(db, w.attempt.id, c.req.param("mistake"));
    if (!found) return c.json({ error: "Not found" }, 404);
    const given = input.data;
    if (found.session.part !== given.part) return c.json({ error: LESSON_MOVED }, 409);
    if (given.part !== "alone" && given.choice !== null && given.choice >= found.mistake.lesson[given.part].choices.length) {
      return c.json({ error: "Unknown choice" }, 400);
    }
    const answered = await answerFocus(db, tutor, found, given.part, given.part === "alone" ? given.text : given.choice);
    if (!answered) return c.json({ error: LESSON_MOVED }, 409);
    return c.json({ result: answered.result, lesson: focusView(answered.session, found.mistake) });
  });

  // Done reading the explanation.
  app.post("/attempts/:id/focus/:mistake/next", requireOpenAttempt, async (c) => {
    const w = c.get("practice");
    const found = await focusOn(db, w.attempt.id, c.req.param("mistake"));
    if (!found) return c.json({ error: "Not found" }, 404);
    const moved = found.session.part === "explain" ? await finishExplanation(db, found.session) : null;
    if (!moved) return c.json({ error: LESSON_MOVED }, 409);
    return c.json({ lesson: focusView(moved, found.mistake) });
  });

  // Drill one skill: the bank's smallest question using it that wasn't
  // practiced in the last day, or else a short problem the AI writes, based on
  // a step that uses the skill. Starts (or picks up) an attempt focused on it.
  app.post("/skills/:id/practice", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const skill = await ownedSkill(db, user.id, c.req.param("id"));
    if (!skill) return c.json({ error: "Not found" }, 404);
    const input = await readJson(c, z.object({ questionId: z.string().optional() }).optional());
    if (!input.ok) return input.response;

    // Pick up an unfinished drill on this skill first.
    const open = await openAttempt(db, user.id, eq(attempts.focusSkillId, skill.id));
    if (open) return c.json({ ...(await view(open)), generated: false });

    const candidates = await practiceCandidates(db, user.id, skill.courseId);
    // A study session names the question it planned; anything else is picked now.
    const planned = candidates.find((q) => q.id === input.data?.questionId && q.skillIds.includes(skill.id));
    let questionId = (planned ?? pickForSkill(candidates, skill.id))?.id ?? null;
    let generated = false;
    if (!questionId) {
      // Base the new problem on the smallest question that uses the skill.
      const source = candidates
        .filter((q) => q.skillIds.includes(skill.id))
        .sort((a, b) => a.realSteps - b.realSteps)[0];
      if (!source) return c.json({ error: `No reviewed question in your bank uses ${skill.name} yet.` }, 404);
      if (!tutor) {
        return c.json({ error: `You've practiced every question that uses ${skill.name} today. Come back tomorrow.` }, 404);
      }
      const detail = (await questionDetail(db, source.id))!;
      const step = detail.real.find((s) => s.skills.some((t) => t.skillId === skill.id))!;
      questionId = await writePractice(db, tutor, detail.question, step, detail.courseName, [skill]);
      generated = true;
    }
    const created = await startAttempt(db, { ownerId: user.id, questionId, focusSkillId: skill.id });
    return c.json({ ...(await view(created)), generated }, 201);
  });

  // Stage 5 done: how sure the student felt, then the attempt is finished.
  app.post("/attempts/:id/finish", requireOpenAttempt, async (c) => {
    const w = c.get("practice");
    const input = await readJson(c, z.object({ confidence: z.number().int().min(1).max(4) }));
    if (!input.ok) return input.response;
    const [checked] = await db
      .select({ id: stageResponses.id })
      .from(stageResponses)
      .where(
        and(eq(stageResponses.attemptId, w.attempt.id), eq(stageResponses.stage, "check"), eq(stageResponses.kind, "submit")),
      )
      .limit(1);
    if (!checked) return c.json({ error: "Check your answer against the goal first." }, 409);
    const now = new Date();
    const updated = await updateAttempt(db, w.attempt.id, { stage: "done", confidence: input.data.confidence, finishedAt: now, updatedAt: now });
    return c.json(await view(updated));
  });
}
