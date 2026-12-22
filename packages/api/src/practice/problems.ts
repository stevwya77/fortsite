import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { schema, type Db } from "../db";
import { insertSteps, practicable, realStepCount } from "../queries";
import { TutorError, type Tutor } from "../tutor";
import type { Question } from "./attempts";

// Problems for one skill: finding a smaller one in the bank, or having the AI write one.

const { attempts, questions, steps, stepSkills, documents } = schema;

/** The smallest practicable question in the course that uses one of these skills. */
export async function smallerFromBank(
  db: Db,
  userId: string,
  courseId: string,
  skillIds: string[],
  exclude: string[],
  maxSteps: number,
) {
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

/**
 * Has the AI write a short problem on one step's skills, and saves it in the
 * bank next to the question the step came from. Returns its ID.
 */
export async function writePractice(
  db: Db,
  tutor: Tutor,
  source: Question,
  step: { outline: string; work: string },
  courseName: string,
  skillList: { id: string; name: string }[],
) {
  const problem = await tutor.smallerProblem({
    courseName,
    prompt: source.prompt,
    step: { outline: step.outline, work: step.work },
    skills: skillList.map((s) => s.name),
  });
  if (!problem.steps.length) throw new TutorError("The AI couldn't write a practice problem. Try again.");
  return savePractice(db, source, problem, skillList.map((s) => s.id));
}

/** Saves an AI-written practice problem next to the question it helps with. */
async function savePractice(
  db: Db,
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
