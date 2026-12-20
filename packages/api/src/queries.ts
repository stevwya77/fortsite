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

/** Skill names compare without case or extra spaces. */
export const normalizeName = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");
const clampLayer = (layer: number) => Math.min(6, Math.max(1, Math.round(layer) || 1));

export type NewSkill = { name: string; description: string; layer: number; unit: string; requires: string[] };

/**
 * Looks up a course's skills by name for saving the AI's output, after adding
 * the new skills it proposed (marked "ai") and their prerequisites.
 * `idOf` returns null for a name the course doesn't have.
 */
export async function resolveSkills(db: Db, courseId: string, newSkills: NewSkill[]) {
  const existing = await db.select({ id: skills.id, name: skills.name }).from(skills).where(eq(skills.courseId, courseId));
  const idByName = new Map(existing.map((s) => [normalizeName(s.name), s.id]));
  const added = new Map<string, string>();
  for (const s of newSkills) {
    const key = normalizeName(s.name);
    if (!key || idByName.has(key)) continue;
    const [created] = await db
      .insert(skills)
      .values({
        courseId,
        name: s.name.trim().slice(0, 120),
        description: s.description.trim(),
        layer: clampLayer(s.layer),
        unit: s.unit.trim().slice(0, 80),
        source: "ai",
      })
      .onConflictDoNothing()
      .returning({ id: skills.id });
    if (!created) continue;
    idByName.set(key, created.id);
    added.set(key, created.id);
  }
  for (const s of newSkills) {
    const id = added.get(normalizeName(s.name));
    if (!id) continue;
    for (const r of s.requires) {
      const requiredId = idByName.get(normalizeName(r));
      if (requiredId && requiredId !== id) {
        await db.insert(skillPrerequisites).values({ skillId: id, requiresSkillId: requiredId }).onConflictDoNothing();
      }
    }
  }
  return { idOf: (name: string) => idByName.get(normalizeName(name)) ?? null };
}
