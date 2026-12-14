import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { schema, type Db } from "./db";
import { UUID } from "./http";

// Database reads and writes shared by the route files (app.ts, practice.ts, progress.ts).

const { courses, questions, skills, skillPrerequisites, steps, stepSkills } = schema;

/** Groups items by a key, keeping their order within each group. */
export function groupBy<T, K>(items: T[], key: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const k = key(item);
    const group = groups.get(k);
    if (group) group.push(item);
    else groups.set(k, [item]);
  }
  return groups;
}

/** A course, only if this student owns it. A malformed ID is the same as a missing one. */
export async function ownedCourse(db: Db, userId: string, id: string) {
  if (!UUID.test(id)) return null;
  const [course] = await db
    .select()
    .from(courses)
    .where(and(eq(courses.id, id), eq(courses.ownerId, userId)));
  return course ?? null;
}

/** A course's skills, foundations first, with the IDs of the skills each one requires. */
export async function courseSkills(db: Db, courseId: string) {
  const rows = await db
    .select()
    .from(skills)
    .where(eq(skills.courseId, courseId))
    .orderBy(asc(skills.layer), asc(skills.name));
  const prereqs = rows.length
    ? await db
        .select()
        .from(skillPrerequisites)
        .where(inArray(skillPrerequisites.skillId, rows.map((r) => r.id)))
    : [];
  const requires = groupBy(prereqs, (p) => p.skillId);
  return rows.map((s) => ({
    id: s.id,
    name: s.name,
    description: s.description,
    layer: s.layer,
    unit: s.unit,
    source: s.source,
    requires: (requires.get(s.id) ?? []).map((p) => p.requiresSkillId),
  }));
}

/** SQL for the number of real (not decoy) steps in the selected question. */
export const realStepCount = sql<number>`(select count(*)::int from ${steps} where ${steps.questionId} = ${questions.id} and not ${steps.isDecoy})`;

export type StepLine = { outline: string; work: string; isDecoy: boolean; skillIds: Iterable<string> };

/**
 * Saves the steps of one or more questions, in order, and their skill tags:
 * two queries however many steps there are. Pass a transaction when it's part
 * of a larger save.
 */
export async function insertSteps(db: Db, entries: { questionId: string; lines: StepLine[] }[]) {
  const rows = entries.flatMap(({ questionId, lines }) =>
    lines.map((line, position) => ({
      row: { id: crypto.randomUUID(), questionId, position, isDecoy: line.isDecoy, outline: line.outline, work: line.work },
      skillIds: new Set(line.skillIds),
    })),
  );
  if (!rows.length) return;
  await db.insert(steps).values(rows.map((r) => r.row));
  const tags = rows.flatMap((r) => [...r.skillIds].map((skillId) => ({ stepId: r.row.id, skillId })));
  if (tags.length) await db.insert(stepSkills).values(tags);
}
