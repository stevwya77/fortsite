import { checkAnswer, describeCheck, type AnswerKind } from "../automata";
import { nameList } from "../learning/engagement";
import { TutorError, type Feedback, type Tutor } from "../tutor";

// Grading each stage. Units, outlines and automata are checked exactly by
// code; everything else goes to the AI tutor.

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

/** Checks a final answer that's a DFA, NFA or regex exactly against the answer key. */
export function gradeExactAnswer(kind: AnswerKind, key: string, text: string) {
  const check = checkAnswer(kind, key, text);
  const verdict =
    check.result === "equivalent"
      ? ("correct" as const)
      : check.result === "different"
        ? ("incorrect" as const)
        : ("unchecked" as const);
  return { verdict, feedback: describeCheck(check) };
}

export type Graded = { verdict: "correct" | "partly" | "incorrect" | "unchecked"; feedback: string; mistake?: string | null };

/** Runs an AI check, turning a failure into feedback so the student's work is never lost. */
export async function aiFeedback(tutor: Tutor | null, run: (t: Tutor) => Promise<Feedback>): Promise<Graded> {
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
      // Only work that isn't right has a mistake behind it.
      mistake: result.verdict === "partly" || result.verdict === "incorrect" ? (result.mistake ?? null) : null,
    };
  } catch (err) {
    if (err instanceof TutorError) return { verdict: "unchecked" as const, feedback: `Not checked: ${err.message}` };
    throw err;
  }
}
