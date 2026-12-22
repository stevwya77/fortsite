import { and, asc, desc, eq, inArray, isNull, notInArray, sql, type SQL } from "drizzle-orm";
import type { Hono } from "hono";
import { z } from "zod";
import { checkAnswer, describeCheck, type AnswerKind } from "./automata";
import { schema, type Db } from "./db";
import { highlights, nameList } from "./engagement";
import { isMastered } from "./mastery";
import { readJson, UUID, type CurrentUser, type Env } from "./http";
import { attemptRecords, loadProgress, pickForSkill, practiceCandidates, readinessChange } from "./progress";
import { groupBy, insertSteps, ownedQuestion, ownedSkill, practicable, realStepCount } from "./queries";
import type { FileStorage } from "./storage";
import { findSymbols, knowsSymbol } from "./symbols";
import { TutorError, type Feedback, type Tutor, type WorkStage } from "./tutor";

// The solving flow (milestone 3). A student practices one question in five
// stages: unpack, outline, set up, solve, check. Before them, a quick unit
// step asks which units of the course the question uses. Each stage's work and the
// feedback on it is saved as a stage response. Stuck on a step, the student
// can branch into a smaller problem for that step's skill, two levels deep.

const { attempts, stageResponses, questions, steps, stepSkills, skills, documents, courses, skillEvidence, symbolDefinitions } = schema;

type Attempt = schema.Attempt;
type Question = schema.Question;

/** Photos of handwritten work: the same limits and types as uploads the AI can read. */
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
const PHOTO_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

/** The smaller-problem loop stops here so the student doesn't get lost. */
const MAX_DEPTH = 2;
/** Hints per step get more direct each time, up to this many. */
const MAX_HINTS = 3;

/** Stages 3 to 5, where the student writes work. They need the outline first. */
const WORK_STAGES: readonly string[] = ["setup", "solve", "check"] satisfies WorkStage[];

type Deps = {
  db: Db;
  storage: FileStorage;
  tutor: Tutor | null;
  currentUser: CurrentUser;
  userPrefix: (userId: string) => string;
};

export function practiceRoutes(app: Hono<Env>, { db, storage, tutor, currentUser, userPrefix }: Deps) {
  async function ownedAttempt(authUserId: string, id: string) {
    if (!UUID.test(id)) return null;
    const user = await currentUser(authUserId);
    const [row] = await db
      .select()
      .from(attempts)
      .where(and(eq(attempts.id, id), eq(attempts.ownerId, user.id)));
    return row ? { user, attempt: row } : null;
  }

  /** Saves changes to an attempt and returns the updated row. */
  async function updateAttempt(id: string, changes: Partial<Attempt>) {
    const [row] = await db.update(attempts).set(changes).where(eq(attempts.id, id)).returning();
    return row!;
  }

  /** The student's most recently worked unfinished top-level attempt matching `where`, if any. */
  async function openAttempt(userId: string, where: SQL) {
    const [open] = await db
      .select()
      .from(attempts)
      .where(and(eq(attempts.ownerId, userId), where, isNull(attempts.parentAttemptId), isNull(attempts.finishedAt)))
      .orderBy(desc(attempts.updatedAt))
      .limit(1);
    return open ?? null;
  }

  /** A question with its steps (in order), each step's skills, and its course. */
  async function questionDetail(questionId: string) {
    const [row] = await db
      .select({ question: questions, courseId: documents.courseId, courseName: courses.name })
      .from(questions)
      .innerJoin(documents, eq(documents.id, questions.documentId))
      .leftJoin(courses, eq(courses.id, documents.courseId))
      .where(eq(questions.id, questionId));
    if (!row) return null;
    const stepRows = await db.select().from(steps).where(eq(steps.questionId, questionId)).orderBy(asc(steps.position));
    const tags = stepRows.length
      ? await db
          .select({ stepId: stepSkills.stepId, skillId: skills.id, name: skills.name, unit: skills.unit })
          .from(stepSkills)
          .innerJoin(skills, eq(skills.id, stepSkills.skillId))
          .where(inArray(stepSkills.stepId, stepRows.map((s) => s.id)))
      : [];
    const tagsByStep = groupBy(tags, (t) => t.stepId);
    const withSkills = stepRows.map((s) => ({ ...s, skills: tagsByStep.get(s.id) ?? [] }));
    return {
      question: row.question,
      courseId: row.courseId,
      courseName: row.courseName ?? "this course",
      real: withSkills.filter((s) => !s.isDecoy),
      decoys: withSkills.filter((s) => s.isDecoy),
    };
  }
  type Detail = NonNullable<Awaited<ReturnType<typeof questionDetail>>>;

  /** A question's detail as one attempt sees it: without decoys if the attempt leaves them out. */
  async function attemptDetail(attempt: Attempt) {
    const detail = await questionDetail(attempt.questionId);
    return detail && !attempt.withDecoys ? { ...detail, decoys: [] } : detail;
  }

  /**
   * Decoys fade in: the first time a student orders a question's outline, the
   * bank holds only the real steps. Once they've seen the right order (put it
   * together or revealed it) on an earlier attempt, decoys are mixed in.
   */
  async function decoysDue(userId: string, questionId: string) {
    const [seen] = await db
      .select({ id: attempts.id })
      .from(attempts)
      .where(and(eq(attempts.ownerId, userId), eq(attempts.questionId, questionId), eq(attempts.outlineDone, true)))
      .limit(1);
    return Boolean(seen);
  }

  /**
   * The unit step: the course's units to pick from (foundations first) and the
   * units the question's real steps use. Null when there's nothing to ask: the
   * question's skills have no unit, the course has only one unit, or the
   * attempt is a smaller problem or a drill, where the skill is already named.
   */
  async function unitQuestion(attempt: Pick<Attempt, "depth" | "focusSkillId">, detail: Detail) {
    if (attempt.depth > 0 || attempt.focusSkillId || !detail.courseId) return null;
    const used = new Set(detail.real.flatMap((s) => s.skills.map((t) => t.unit)).filter(Boolean));
    if (!used.size) return null;
    const rows = await db
      .select({ unit: skills.unit, first: sql<number>`min(${skills.layer})::int` })
      .from(skills)
      .where(and(eq(skills.courseId, detail.courseId), sql`${skills.unit} <> ''`))
      .groupBy(skills.unit)
      .orderBy(sql`min(${skills.layer})`, asc(skills.unit));
    const choices = rows.map((r) => r.unit);
    if (choices.length < 2) return null;
    return { choices, answer: choices.filter((u) => used.has(u)) };
  }

  /**
   * Starts a new attempt, deciding whether decoys are mixed in and whether it
   * opens with the unit step. `alongside` is saved in the same transaction.
   */
  async function startAttempt(
    values: Omit<typeof attempts.$inferInsert, "withDecoys" | "stage" | "unitPending">,
    alongside?: (tx: Db) => Promise<void>,
  ) {
    const detail = await questionDetail(values.questionId);
    const unit = detail && (await unitQuestion({ depth: values.depth ?? 0, focusSkillId: values.focusSkillId ?? null }, detail));
    const withDecoys = await decoysDue(values.ownerId, values.questionId);
    const created = await db.transaction(async (tx) => {
      await alongside?.(tx);
      const [row] = await tx
        .insert(attempts)
        .values({ ...values, withDecoys, ...(unit ? { stage: "unit" as const, unitPending: true } : {}) })
        .returning();
      return row!;
    });
    return (await view(created))!;
  }

  /**
   * Has the AI write a short problem on one step's skills, and saves it in the
   * bank next to the question the step came from. Returns its ID.
   */
  async function writePractice(
    source: Question,
    step: { outline: string; work: string },
    courseName: string,
    skillList: { id: string; name: string }[],
  ) {
    const problem = await tutor!.smallerProblem({
      courseName,
      prompt: source.prompt,
      step: { outline: step.outline, work: step.work },
      skills: skillList.map((s) => s.name),
    });
    if (!problem.steps.length) throw new TutorError("The AI couldn't write a practice problem. Try again.");
    return savePractice(source, problem, skillList.map((s) => s.id));
  }

  /**
   * Evidence for mastery: how a solve step went, for each skill it uses. Only
   * the first result per step and attempt counts, so retrying after feedback
   * doesn't inflate mastery, and asking for help first counts as a miss.
   * Pass the transaction that saves what the evidence comes from, so mastery
   * never counts something missing from the student's history.
   */
  async function recordEvidence(
    tx: Db,
    attempt: Attempt,
    step: Detail["real"][number],
    stepPosition: number,
    outcome: schema.SkillEvidence["outcome"],
    source: "check" | "hint" | "smaller",
  ) {
    const skillIds = [...new Set(step.skills.map((s) => s.skillId))];
    if (!skillIds.length) return;
    await tx
      .insert(skillEvidence)
      .values(skillIds.map((skillId) => ({ ownerId: attempt.ownerId, attemptId: attempt.id, skillId, stepPosition, outcome, source })))
      .onConflictDoNothing();
  }

  /** For a finished attempt: each skill it used, and its mastery before and after. */
  async function skillResults(attempt: Attempt) {
    const used = await db
      .selectDistinct({ skillId: skillEvidence.skillId, name: skills.name })
      .from(skillEvidence)
      .innerJoin(skills, eq(skills.id, skillEvidence.skillId))
      .where(eq(skillEvidence.attemptId, attempt.id));
    const ids = used.map((u) => u.skillId);
    const [before, after] = await Promise.all([
      loadProgress(db, attempt.ownerId, ids, { without: attempt.id }),
      loadProgress(db, attempt.ownerId, ids),
    ]);
    return used
      .map((u) => {
        const b = before.get(u.skillId)!;
        const a = after.get(u.skillId)!;
        return {
          skillId: u.skillId,
          name: u.name,
          before: b.evidence ? b.known : null,
          after: a.known,
          phase: a.phase,
          // Mastered now, and wasn't before this attempt.
          mastered: a.phase !== "learn" && !isMastered(b.phase),
          // A crack repaired: the skill was being learned (or had slipped) before this attempt.
          repaired: a.phase !== "learn" && b.phase === "learn",
          // It had been mastered before, slipped, and is back.
          again: a.timesMastered > 1,
          steps: a.evidence,
          due: a.due,
        };
      })
      .sort((x, y) => x.name.localeCompare(y.name));
  }

  /**
   * For a finished attempt: specific notes on how it went against the
   * student's own history, and how it moved the readiness estimate.
   */
  async function reflection(attempt: Attempt, courseId: string | null) {
    const [records, change] = await Promise.all([
      attemptRecords(db, attempt.ownerId),
      courseId ? readinessChange(db, attempt.ownerId, courseId, attempt.id) : Promise.resolve(null),
    ]);
    const current = records.find((r) => r.id === attempt.id);
    if (!current) return { highlights: [], readiness: change };
    const skillIds = [...new Set(records.flatMap((r) => [...r.steps.flatMap((s) => s.skillIds), ...r.smallerSkillIds]))];
    const [names, progress] = await Promise.all([
      skillIds.length
        ? db.select({ id: skills.id, name: skills.name }).from(skills).where(inArray(skills.id, skillIds))
        : Promise.resolve([]),
      loadProgress(db, attempt.ownerId, [...new Set(current.steps.flatMap((s) => s.skillIds))]),
    ]);
    return {
      highlights: highlights(
        current,
        records,
        new Map(names.map((n) => [n.id, n.name])),
        (id) => progress.get(id)?.phase ?? "new",
      ),
      readiness: change,
    };
  }

  /**
   * The notation symbols in the question for the optional part of unpack.
   * A symbol the student defined in this attempt comes with their words, the
   * reference meaning and their mark. Any other symbol comes bare (the meaning
   * stays hidden until they've written theirs), and is left out if they
   * already know it from earlier attempts (see `knowsSymbol`).
   */
  async function symbolList(attempt: Attempt, prompt: string) {
    const found = findSymbols(prompt);
    if (!found.length) return [];
    const rows = await db
      .select()
      .from(symbolDefinitions)
      .where(
        and(
          eq(symbolDefinitions.ownerId, attempt.ownerId),
          inArray(symbolDefinitions.symbol, found.map((s) => s.key)),
        ),
      )
      .orderBy(desc(symbolDefinitions.createdAt));
    const mine = new Map(rows.filter((r) => r.attemptId === attempt.id).map((r) => [r.symbol, r]));
    const earlier = groupBy(
      rows.filter((r) => r.attemptId !== attempt.id && r.matched !== null),
      (r) => r.symbol,
    );
    const now = new Date();
    type Item = { key: string; glyph: string; definition: string | null; meaning: string | null; matched: boolean | null };
    return found.flatMap((s): Item[] => {
      const def = mine.get(s.key);
      if (def) return [{ key: s.key, glyph: s.glyph, definition: def.text, meaning: s.meaning, matched: def.matched }];
      const marks = (earlier.get(s.key) ?? []).map((r) => ({ matched: r.matched!, at: r.createdAt }));
      return knowsSymbol(marks, now) ? [] : [{ key: s.key, glyph: s.glyph, definition: null, meaning: null, matched: null }];
    });
  }

  /** Matches the `practicable` SQL in queries.ts. */
  const canPractice = (q: Question) => q.status === "reviewed" || q.origin === "practice";

  async function view(attempt: Attempt) {
    const detail = await attemptDetail(attempt);
    if (!detail) return null;
    // These don't depend on each other, so they run at the same time.
    const [responses, children, [focus]] = await Promise.all([
      db
        .select()
        .from(stageResponses)
        .where(eq(stageResponses.attemptId, attempt.id))
        .orderBy(asc(stageResponses.createdAt)),
      db
        .select({ attempt: attempts, label: questions.label })
        .from(attempts)
        .innerJoin(questions, eq(questions.id, attempts.questionId))
        .where(eq(attempts.parentAttemptId, attempt.id))
        .orderBy(asc(attempts.createdAt)),
      attempt.focusSkillId
        ? db.select({ name: skills.name }).from(skills).where(eq(skills.id, attempt.focusSkillId))
        : Promise.resolve([]),
    ]);
    const q = detail.question;
    const [unit, symbols] = await Promise.all([unitQuestion(attempt, detail), symbolList(attempt, q.prompt)]);
    const unitPick = responses.find((r) => r.stage === "unit" && r.kind === "submit");
    return {
      attempt: {
        id: attempt.id,
        stage: attempt.stage,
        unitPending: attempt.unitPending,
        depth: attempt.depth,
        parentAttemptId: attempt.parentAttemptId,
        parentStep: attempt.parentStep,
        focusSkill: focus?.name ?? null,
        goalNote: attempt.goalNote,
        givensNote: attempt.givensNote,
        outlineDone: attempt.outlineDone,
        outlineRevealed: attempt.outlineRevealed,
        // Whether some lines in the outline bank don't belong (never which ones).
        withDecoys: detail.decoys.length > 0,
        confidence: attempt.confidence,
        createdAt: attempt.createdAt,
        finishedAt: attempt.finishedAt,
      },
      question: {
        id: q.id,
        label: q.label,
        prompt: q.prompt,
        points: q.points,
        topic: q.topic,
        origin: q.origin,
        status: q.status,
        // Whether the final answer is checked exactly by code. The key itself stays on the server.
        answerKind: q.answerKind,
        stepCount: detail.real.length,
      },
      // The unit step: the units to pick from, and the right ones only once the student has answered.
      unit:
        unit && (attempt.unitPending || unitPick)
          ? {
              choices: unit.choices,
              picked: unitPick ? (JSON.parse(unitPick.text) as string[]) : null,
              answer: unitPick ? unit.answer : null,
              verdict: unitPick?.verdict ?? null,
              feedback: unitPick?.feedback ?? null,
            }
          : null,
      // Notation to define in the optional part of unpack.
      symbols,
      // Real steps and decoys, shuffled the same way every time for this attempt.
      outlineBank: shuffle(
        [...detail.real, ...detail.decoys].map((s) => ({ id: s.id, outline: s.outline })),
        attempt.id,
        detail.real.map((s) => s.id),
      ),
      // The ordered outline, once the student has earned it. Never the work.
      outline: attempt.outlineDone
        ? detail.real.map((s) => ({ outline: s.outline, skills: s.skills.map((t) => ({ id: t.skillId, name: t.name })) }))
        : null,
      // The unit pick is shown through `unit` above, not as a response.
      responses: await Promise.all(responses.filter((r) => r.stage !== "unit").map(publicResponse)),
      children: children.map((c) => ({
        id: c.attempt.id,
        label: c.label,
        stage: c.attempt.stage,
        parentStep: c.attempt.parentStep,
        finishedAt: c.attempt.finishedAt,
      })),
      tutorAvailable: tutor !== null,
      // Once finished: how mastery of each skill moved, and when it's next reviewed.
      skillResults: attempt.finishedAt ? await skillResults(attempt) : null,
      // Once finished: specific notes on how it went, and the readiness estimate before and after.
      reflection: attempt.finishedAt ? await reflection(attempt, detail.courseId) : null,
    };
  }

  async function publicResponse(r: schema.StageResponse) {
    return {
      id: r.id,
      stage: r.stage,
      step: r.stepPosition,
      kind: r.kind,
      text: r.text,
      photoUrl: r.photoKey ? await storage.signedUrl(r.photoKey) : null,
      verdict: r.verdict,
      feedback: r.feedback,
      createdAt: r.createdAt,
    };
  }

  /**
   * Saves a stage response, with any changes to its attempt. Pass a transaction
   * so both are saved or neither is, along with any evidence.
   */
  async function saveResponse(tx: Db, values: typeof stageResponses.$inferInsert, changes: Partial<Attempt> = {}) {
    const [row] = await tx.insert(stageResponses).values(values).returning();
    await tx.update(attempts).set({ ...changes, updatedAt: new Date() }).where(eq(attempts.id, values.attemptId));
    return row!;
  }

  /** Runs an AI check, turning a failure into feedback so the student's work is never lost. */
  async function aiFeedback(run: (t: Tutor) => Promise<Feedback>) {
    if (!tutor) {
      return { verdict: "unchecked" as const, feedback: "The AI tutor isn't set up on this server, so this wasn't checked." };
    }
    try {
      const result = await run(tutor);
      return {
        verdict: result.verdict === "unreadable" ? ("unchecked" as const) : result.verdict,
        feedback:
          result.verdict === "unreadable" && !result.feedback
            ? "The photo couldn't be read. Try a sharper, well-lit photo."
            : result.feedback,
      };
    } catch (err) {
      if (err instanceof TutorError) return { verdict: "unchecked" as const, feedback: `Not checked: ${err.message}` };
      throw err;
    }
  }

  // ---------------------------------------------------------------------------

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
    const detail = await questionDetail(question.id);
    if (!detail?.real.length) return c.json({ error: "This question has no solution steps yet. Add them under Review." }, 409);

    if (!input.data?.fresh) {
      const open = await openAttempt(user.id, eq(attempts.questionId, question.id));
      if (open) return c.json(await view(open));
    }
    return c.json(await startAttempt({ ownerId: user.id, questionId: question.id }), 201);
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
    const found = await ownedAttempt(c.get("authUserId"), c.req.param("id"));
    if (!found) return c.json({ error: "Not found" }, 404);
    const result = await view(found.attempt);
    if (!result) return c.json({ error: "Not found" }, 404);
    return c.json(result);
  });

  app.delete("/attempts/:id", async (c) => {
    const found = await ownedAttempt(c.get("authUserId"), c.req.param("id"));
    if (!found) return c.json({ error: "Not found" }, 404);
    const keys = await photoKeys(db, { attemptIds: [found.attempt.id] });
    await db.delete(attempts).where(eq(attempts.id, found.attempt.id));
    await deletePhotos(storage, keys);
    return c.json({ deleted: true });
  });

  /** Loads an attempt that can still be worked on, with its question. */
  async function workable(authUserId: string, id: string) {
    const found = await ownedAttempt(authUserId, id);
    if (!found) return { error: "Not found", status: 404 as const };
    if (found.attempt.finishedAt) return { error: "This attempt is finished. Start a new one to practice again.", status: 409 as const };
    const detail = await attemptDetail(found.attempt);
    if (!detail) return { error: "Not found", status: 404 as const };
    return { ...found, detail };
  }

  // The unit step: which units of the course the question uses. Checked
  // exactly against the units of the skills its steps use, no AI. One try,
  // then the answer is shown, so it stays a quick warm-up rather than a gate.
  app.post("/attempts/:id/unit", async (c) => {
    const w = await workable(c.get("authUserId"), c.req.param("id"));
    if ("error" in w) return c.json({ error: w.error }, w.status);
    if (!w.attempt.unitPending) return c.json({ error: "The unit step is already done." }, 409);
    const input = await readJson(c, z.object({ units: z.array(z.string().max(200)).max(50) }));
    if (!input.ok) return input.response;
    const unit = await unitQuestion(w.attempt, w.detail);
    if (!unit) {
      // The question's skills changed since the attempt started; nothing to ask now.
      const updated = await updateAttempt(w.attempt.id, { unitPending: false, stage: "unpack" });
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
  app.post("/attempts/:id/unpack", async (c) => {
    const w = await workable(c.get("authUserId"), c.req.param("id"));
    if ("error" in w) return c.json({ error: w.error }, w.status);
    const input = await readJson(c, z.object({ goal: z.string().trim().min(1).max(4000), givens: z.string().trim().min(1).max(4000) }));
    if (!input.ok) return input.response;
    const { goal, givens } = input.data;
    await db.update(attempts).set({ goalNote: goal, givensNote: givens }).where(eq(attempts.id, w.attempt.id));
    const result = await aiFeedback((t) =>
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
    return c.json({ response: await publicResponse(saved) });
  });

  // The optional part of unpack: define a notation symbol from the question in
  // your own words. Writing it again replaces the earlier words and clears the mark.
  app.post("/attempts/:id/symbols", async (c) => {
    const w = await workable(c.get("authUserId"), c.req.param("id"));
    if ("error" in w) return c.json({ error: w.error }, w.status);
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
  app.post("/attempts/:id/symbols/:symbol/mark", async (c) => {
    const w = await workable(c.get("authUserId"), c.req.param("id"));
    if ("error" in w) return c.json({ error: w.error }, w.status);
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
  app.post("/attempts/:id/stage", async (c) => {
    const w = await workable(c.get("authUserId"), c.req.param("id"));
    if ("error" in w) return c.json({ error: w.error }, w.status);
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
    return c.json(await view(await updateAttempt(attempt.id, { stage, updatedAt: new Date() })));
  });

  // Stage 2: the student's order for the outline. Checked exactly, no AI.
  app.post("/attempts/:id/outline", async (c) => {
    const w = await workable(c.get("authUserId"), c.req.param("id"));
    if ("error" in w) return c.json({ error: w.error }, w.status);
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
    return c.json({ response: await publicResponse(saved), marks: result.marks, correct: result.correct });
  });

  // Stage 2, when stuck: show the outline. Recorded, since it's a big hint.
  app.post("/attempts/:id/outline/reveal", async (c) => {
    const w = await workable(c.get("authUserId"), c.req.param("id"));
    if ("error" in w) return c.json({ error: w.error }, w.status);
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
  app.post("/attempts/:id/work", async (c) => {
    const w = await workable(c.get("authUserId"), c.req.param("id"));
    if ("error" in w) return c.json({ error: w.error }, w.status);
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
    let result: { verdict: schema.StageResponse["verdict"]; feedback: string };
    if (stage === "check" && q.answerKind !== "none" && text) {
      // Automata and regexes are checked exactly by code.
      const check = checkAnswer(q.answerKind as AnswerKind, q.answerKey, text);
      result = {
        verdict: check.result === "equivalent" ? "correct" : check.result === "different" ? "incorrect" : "unchecked",
        feedback: describeCheck(check),
      };
    } else {
      result = await aiFeedback(async (t) =>
        t.checkWork({
          courseName: w.detail.courseName,
          prompt: q.prompt,
          solution: w.detail.real.map((s) => ({ outline: s.outline, work: s.work })),
          stage: stage as WorkStage,
          step,
          goal: w.attempt.goalNote,
          givens: w.attempt.givensNote,
          text,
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
    return c.json({ response: await publicResponse(saved) });
  });

  // A hint for the current stage or step, more direct each time it's asked.
  app.post("/attempts/:id/hint", async (c) => {
    const w = await workable(c.get("authUserId"), c.req.param("id"));
    if ("error" in w) return c.json({ error: w.error }, w.status);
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
    return c.json({ response: await publicResponse(saved), hintsLeft: MAX_HINTS - level });
  });

  // Stuck on a step: practice a smaller problem for its skill, then come back.
  // Uses a smaller question from the bank if there is one, else has the AI write one.
  app.post("/attempts/:id/smaller", async (c) => {
    const w = await workable(c.get("authUserId"), c.req.param("id"));
    if ("error" in w) return c.json({ error: w.error }, w.status);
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
      ? await smallerFromBank(w.user.id, w.detail.courseId, skillIds, exclude, w.detail.real.length)
      : null;
    let generated = false;
    if (!questionId) {
      if (!tutor) {
        return c.json({ error: "No smaller question in your bank uses this step's skill yet." }, 404);
      }
      questionId = await writePractice(
        w.detail.question,
        step,
        w.detail.courseName,
        step.skills.map((s) => ({ id: s.skillId, name: s.name })),
      );
      generated = true;
    }

    const child = await startAttempt(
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
    return c.json({ ...child, generated }, 201);
  });

  // Drill one skill: the bank's smallest question using it that wasn't
  // practiced in the last day, or else a short problem the AI writes, based on
  // a step that uses the skill. Starts (or picks up) an attempt focused on it.
  app.post("/skills/:id/practice", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const skill = await ownedSkill(db, user.id, c.req.param("id"));
    if (!skill) return c.json({ error: "Not found" }, 404);

    // Pick up an unfinished drill on this skill first.
    const open = await openAttempt(user.id, eq(attempts.focusSkillId, skill.id));
    if (open) return c.json({ ...(await view(open)), generated: false });

    const candidates = await practiceCandidates(db, user.id, skill.courseId);
    let questionId = pickForSkill(candidates, skill.id)?.id ?? null;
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
      const detail = (await questionDetail(source.id))!;
      const step = detail.real.find((s) => s.skills.some((t) => t.skillId === skill.id))!;
      questionId = await writePractice(detail.question, step, detail.courseName, [skill]);
      generated = true;
    }
    const created = await startAttempt({ ownerId: user.id, questionId, focusSkillId: skill.id });
    return c.json({ ...created, generated }, 201);
  });

  /** The smallest practicable question in the course that uses one of these skills. */
  async function smallerFromBank(userId: string, courseId: string, skillIds: string[], exclude: string[], maxSteps: number) {
    const triedBefore = sql<number>`(select count(*)::int from ${attempts} where ${attempts.questionId} = ${questions.id})`;
    const rows = await db
      .select({ id: questions.id, realSteps: realStepCount, triedBefore })
      .from(questions)
      .innerJoin(documents, eq(documents.id, questions.documentId))
      .where(
        and(
          eq(questions.ownerId, userId),
          eq(documents.courseId, courseId),
          notInArray(questions.id, exclude),
          practicable,
          sql`exists (select 1 from ${steps} join ${stepSkills} on ${stepSkills.stepId} = ${steps.id}
                      where ${steps.questionId} = ${questions.id} and not ${steps.isDecoy}
                      and ${inArray(stepSkills.skillId, skillIds)})`,
        ),
      );
    // Smaller means fewer steps. Prefer ones not tried yet, then the fewest steps.
    const smaller = rows.filter((r) => r.realSteps > 0 && r.realSteps < maxSteps);
    smaller.sort((a, b) => Number(a.triedBefore > 0) - Number(b.triedBefore > 0) || a.realSteps - b.realSteps);
    return smaller[0]?.id ?? null;
  }

  /** Saves an AI-written practice problem next to the question it helps with. */
  async function savePractice(
    source: Question,
    problem: { prompt: string; steps: { outline: string; work: string }[]; decoys: string[] },
    skillIds: string[],
  ) {
    return db.transaction(async (tx) => {
      const [{ last }] = (await tx
        .select({ last: sql<number>`coalesce(max(${questions.position}), -1)::int` })
        .from(questions)
        .where(eq(questions.documentId, source.documentId))) as [{ last: number }];
      const [question] = await tx
        .insert(questions)
        .values({
          ownerId: source.ownerId,
          documentId: source.documentId,
          position: last + 1,
          label: `${source.label} practice`.slice(0, 40),
          prompt: problem.prompt,
          topic: source.topic,
          origin: "practice",
          sourceQuestionId: source.id,
        })
        .returning();
      const lines = [
        ...problem.steps.map((s) => ({ outline: s.outline.slice(0, 500), work: s.work, isDecoy: false, skillIds })),
        ...problem.decoys.slice(0, 3).map((d) => ({ outline: d.slice(0, 500), work: "", isDecoy: true, skillIds: [] })),
      ];
      await insertSteps(tx, [{ questionId: question!.id, lines }]);
      return question!.id;
    });
  }

  // Stage 5 done: how sure the student felt, then the attempt is finished.
  app.post("/attempts/:id/finish", async (c) => {
    const w = await workable(c.get("authUserId"), c.req.param("id"));
    if ("error" in w) return c.json({ error: w.error }, w.status);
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
    const updated = await updateAttempt(w.attempt.id, { stage: "done", confidence: input.data.confidence, finishedAt: now, updatedAt: now });
    return c.json(await view(updated));
  });
}

/**
 * Grades the unit step: right if the student checked exactly the units the
 * question uses, partly if they found some of them, wrong otherwise. The
 * feedback names the right units, since there's only one try.
 */
export function gradeUnits(picked: string[], answer: string[]) {
  const right = picked.filter((u) => answer.includes(u));
  const extra = picked.filter((u) => !answer.includes(u));
  const missed = answer.filter((u) => !picked.includes(u));
  const uses = `This question uses ${nameList(answer)}.`;
  if (!extra.length && !missed.length) return { verdict: "correct" as const, feedback: `Right: it uses ${nameList(answer)}.` };
  const notes = [
    missed.length ? `You missed ${nameList(missed)}.` : "",
    extra.length ? `${nameList(extra)} ${extra.length > 1 ? "aren't" : "isn't"} part of it.` : "",
  ].filter(Boolean);
  return { verdict: right.length ? ("partly" as const) : ("incorrect" as const), feedback: `${uses} ${notes.join(" ")}` };
}

/**
 * Grades an outline order. Feedback gets more specific with each try:
 * first only counts, then which lines are in place, then which lines don't belong.
 */
export function gradeOutline(stepIds: string[], realIds: string[], decoyIds: Set<string>, attempt: number) {
  const correct = stepIds.length === realIds.length && stepIds.every((id, i) => id === realIds[i]);
  if (correct) {
    return {
      correct,
      verdict: "correct" as const,
      feedback: "That's the right order.",
      marks: stepIds.map(() => "right" as const),
    };
  }
  const inPlace = stepIds.filter((id, i) => id === realIds[i]).length;
  const extra = stepIds.filter((id) => decoyIds.has(id)).length;
  const missing = realIds.filter((id) => !stepIds.includes(id)).length;
  const parts = [`${inPlace} of ${realIds.length} steps ${inPlace === 1 ? "is" : "are"} in the right place.`];
  if (extra) parts.push(`${extra === 1 ? "One line you used doesn't" : `${extra} lines you used don't`} belong in this solution.`);
  if (missing) parts.push(`${missing === 1 ? "One step is" : `${missing} steps are`} missing.`);
  if (attempt === 2) parts.push("Lines in the right place are now marked.");
  if (attempt >= 3) parts.push("Lines that don't belong are now marked too.");
  const marks =
    attempt < 2
      ? null
      : stepIds.map((id, i) => (id === realIds[i] ? "right" : attempt >= 3 && decoyIds.has(id) ? "extra" : "wrong"));
  return { correct, verdict: inPlace > 0 ? ("partly" as const) : ("incorrect" as const), feedback: parts.join(" "), marks };
}

/** Shuffles lines the same way every time for one attempt, never leaving the answer in order. */
function shuffle<T extends { id: string }>(items: T[], seed: string, answer: string[]) {
  const hash = (s: string) => {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return h >>> 0;
  };
  const out = [...items].sort((a, b) => hash(seed + a.id) - hash(seed + b.id));
  const realOrder = out.filter((x) => answer.includes(x.id)).map((x) => x.id);
  if (answer.length > 1 && realOrder.every((id, i) => id === answer[i])) out.push(out.shift()!);
  return out;
}

/** Storage keys of photos under these attempts or questions, collected before the rows are deleted. */
export async function photoKeys(db: Db, where: { attemptIds?: string[]; questionIds?: string[] }) {
  const attemptIds = new Set(where.attemptIds ?? []);
  if (where.questionIds?.length) {
    const rows = await db.select({ id: attempts.id }).from(attempts).where(inArray(attempts.questionId, where.questionIds));
    rows.forEach((r) => attemptIds.add(r.id));
  }
  // Smaller-problem attempts are deleted with their parent, two levels at most.
  let frontier = [...attemptIds];
  for (let i = 0; i < MAX_DEPTH && frontier.length; i++) {
    const rows = await db.select({ id: attempts.id }).from(attempts).where(inArray(attempts.parentAttemptId, frontier));
    frontier = rows.map((r) => r.id).filter((id) => !attemptIds.has(id));
    frontier.forEach((id) => attemptIds.add(id));
  }
  if (!attemptIds.size) return [];
  const rows = await db
    .select({ key: stageResponses.photoKey })
    .from(stageResponses)
    .where(and(inArray(stageResponses.attemptId, [...attemptIds]), sql`${stageResponses.photoKey} is not null`));
  return rows.map((r) => r.key!);
}

export async function deletePhotos(storage: FileStorage, keys: string[]) {
  await Promise.all(keys.map((k) => storage.delete(k).catch(() => {})));
}
