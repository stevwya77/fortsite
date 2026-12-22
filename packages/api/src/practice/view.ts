import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { schema, type Db } from "../db";
import { groupBy } from "../queries";
import type { FileStorage } from "../storage";
import { findSymbols, knowsSymbol } from "../symbols";
import type { Tutor } from "../tutor";
import { attemptDetail, unitQuestion, type Attempt } from "./attempts";
import { reflection, skillResults } from "./evidence";
import { publicResponse } from "./responses";

// What the browser gets for an attempt. It must never include the solution's
// work, the answer key, or which outline lines are decoys.

const { attempts, focusSessions, stageResponses, questions, skills, symbolDefinitions } = schema;

type Deps = { db: Db; storage: FileStorage; tutor: Tutor | null };

/** Everything the practice screen shows for one attempt, or null if its question is gone. */
export async function attemptView({ db, storage, tutor }: Deps, attempt: Attempt) {
  const detail = await attemptDetail(db, attempt);
  if (!detail) return null;
  // These don't depend on each other, so they run at the same time.
  const [responses, children, lessons, [focus]] = await Promise.all([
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
    db
      .select({ mistake: focusSessions.mistake, passed: focusSessions.passed, finishedAt: focusSessions.finishedAt })
      .from(focusSessions)
      .where(eq(focusSessions.attemptId, attempt.id)),
    attempt.focusSkillId
      ? db.select({ name: skills.name }).from(skills).where(eq(skills.id, attempt.focusSkillId))
      : Promise.resolve([]),
  ]);
  const q = detail.question;
  const [unit, symbols] = await Promise.all([unitQuestion(db, attempt, detail), symbolList(db, attempt, q.prompt)]);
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
    responses: await Promise.all(responses.filter((r) => r.stage !== "unit").map((r) => publicResponse(storage, r))),
    children: children.map((c) => ({
      id: c.attempt.id,
      label: c.label,
      stage: c.attempt.stage,
      parentStep: c.attempt.parentStep,
      finishedAt: c.attempt.finishedAt,
    })),
    // The Focus Mode lessons opened in this attempt, and how each ended if it's finished.
    lessons,
    tutorAvailable: tutor !== null,
    // Once finished: how mastery of each skill moved, and when it's next reviewed.
    skillResults: attempt.finishedAt ? await skillResults(db, attempt) : null,
    // Once finished: specific notes on how it went, and the readiness estimate before and after.
    reflection: attempt.finishedAt ? await reflection(db, attempt, detail.courseId) : null,
  };
}

/**
 * The notation symbols in the question for the optional part of unpack.
 * A symbol the student defined in this attempt comes with their words, the
 * reference meaning and their mark. Any other symbol comes bare (the meaning
 * stays hidden until they've written theirs), and is left out if they
 * already know it from earlier attempts (see `knowsSymbol`).
 */
async function symbolList(db: Db, attempt: Attempt, prompt: string) {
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
