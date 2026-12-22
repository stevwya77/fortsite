import { and, eq } from "drizzle-orm";
import { schema, type Db } from "../db";
import type { FocusAnswer, FocusPart, FocusSession } from "../db/schema";
import { mistakeByKey, type ChoiceQuestion, type Mistake } from "../mistakes";
import type { Tutor } from "../tutor";
import { aiFeedback, type Graded } from "./grading";

// Focus Mode: the short lesson a student can take when a step goes wrong, on
// the mistake behind it. A quick question, the idea explained, a problem with
// help, then one alone, and back to the step. The lessons are in mistakes.ts.
// Only the problem done alone goes to the AI. Nothing here is mastery evidence.

const { focusSessions, stageResponses } = schema;

/** A lesson explains its idea two ways, so it has a first and a second round. */
const LAST_ROUND = 1;

type Place = { part: FocusPart; round: number; passed: boolean | null };

/** Where a lesson goes after an answer. One that couldn't be checked stays put. */
export function afterAnswer({ part, round }: { part: FocusAnswer["part"]; round: number }, verdict: Graded["verdict"]): Place {
  const right = verdict === "correct";
  const to = (next: FocusPart, nextRound = round, passed: boolean | null = null) => ({ part: next, round: nextRound, passed });
  if (verdict === "unchecked") return to(part);
  if (part === "quick") return to(right ? "guided" : "explain");
  if (part === "guided") return to(right ? "alone" : "guided");
  if (right) return to("done", round, true);
  return round < LAST_ROUND ? to("explain", round + 1) : to("done", round, false);
}

/** After the second explanation, the student goes straight to a new problem alone. */
export const afterExplanation = (round: number): FocusPart => (round === 0 ? "guided" : "alone");

/**
 * What the browser gets for a lesson: only the part the student is on. Which
 * choice is right, and the reference answer, stay on the server.
 */
export function focusView(session: FocusSession, { lesson }: Mistake) {
  const { part, round } = session;
  const [first, second] = lesson.explanations;
  const question = part === "quick" ? lesson.quick : part === "guided" ? lesson.guided : null;
  const last = session.answers.at(-1);
  return {
    mistake: session.mistake,
    title: lesson.title,
    part,
    round,
    passed: session.passed,
    question: question && { prompt: question.prompt, choices: question.choices.map((c) => c.text) },
    // The one to read first comes first. Left out where reading it would give the answer away.
    explanations: part === "quick" || part === "alone" ? [] : round === 0 ? [first, second] : [second, first],
    problem: part === "alone" ? aloneProblem(lesson, round).prompt : null,
    // An answer that couldn't be checked, so it can be sent again without retyping it.
    draft: part === "alone" && last?.verdict === "unchecked" && typeof last.answer === "string" ? last.answer : "",
  };
}

const aloneProblem = (lesson: Mistake["lesson"], round: number) => lesson.alone[round === 0 ? 0 : 1];

/** An attempt's lesson on one mistake, with that mistake, if there is one. */
export async function focusOn(db: Db, attemptId: string, key: string) {
  const mistake = mistakeByKey(key);
  if (!mistake) return null;
  const [session] = await db
    .select()
    .from(focusSessions)
    .where(and(eq(focusSessions.attemptId, attemptId), eq(focusSessions.mistake, key)));
  return session ? { session, mistake } : null;
}

/** Opens the lesson for the mistake in a piece of work, or picks it up where the student left it. */
export async function openFocus(db: Db, attemptId: string, responseId: string) {
  const [response] = await db
    .select()
    .from(stageResponses)
    .where(and(eq(stageResponses.id, responseId), eq(stageResponses.attemptId, attemptId)));
  const mistake = mistakeByKey(response?.mistake);
  if (!mistake) return null;
  await db.insert(focusSessions).values({ attemptId, responseId, mistake: mistake.key }).onConflictDoNothing();
  return focusOn(db, attemptId, mistake.key);
}

/** Saves a move, unless the lesson has moved on since it was loaded (null). */
async function move(db: Db, session: FocusSession, changes: Partial<FocusSession>) {
  const [saved] = await db
    .update(focusSessions)
    .set(changes)
    .where(and(eq(focusSessions.id, session.id), eq(focusSessions.part, session.part), eq(focusSessions.round, session.round)))
    .returning();
  return saved ?? null;
}

export const finishExplanation = (db: Db, session: FocusSession) =>
  move(db, session, { part: afterExplanation(session.round) });

/** Checks an answer: a choice by code, a problem done alone by the AI. Then moves the lesson on. */
export async function answerFocus(
  db: Db,
  tutor: Tutor | null,
  { session, mistake }: { session: FocusSession; mistake: Mistake },
  part: FocusAnswer["part"],
  answer: number | string | null,
) {
  const { lesson } = mistake;
  const { round } = session;
  const { verdict, feedback, rightChoice } =
    part === "alone"
      ? {
          ...(await aiFeedback(tutor, (t) => t.checkAlone({ problem: aloneProblem(lesson, round), text: String(answer) }))),
          rightChoice: null,
        }
      : gradeChoice(lesson[part], answer as number | null, part === "quick");
  const place = afterAnswer({ part, round }, verdict);
  const saved = await move(db, session, {
    ...place,
    answers: [...session.answers, { part, round, answer, verdict, feedback }],
    finishedAt: place.part === "done" ? new Date() : null,
  });
  return saved && { session: saved, result: { verdict, feedback, rightChoice } };
}

/** `reveal` says which choice is right even after a wrong one, for a question with one try. */
function gradeChoice({ choices }: ChoiceQuestion, picked: number | null, reveal: boolean): Graded & { rightChoice: number | null } {
  const right = choices.findIndex((c) => c.right);
  const correct = picked === right;
  return {
    verdict: correct ? "correct" : "incorrect",
    feedback: picked === null ? choices[right]!.note : choices[picked]!.note,
    rightChoice: correct || reveal ? right : null,
  };
}
