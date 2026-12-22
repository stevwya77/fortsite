import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { schema, type Db } from "./db";
import { UUID } from "./http";

// Database reads and writes shared by the route files. The owned* lookups
// return null for a malformed ID, a missing row, or another student's row
// alike, so routes answer all three with 404.

const { courses, documents, questions, skills, skillPrerequisites, steps, stepSkills, users } = schema;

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

/**
 * Finds the signed-in student's row, creating it on first visit. Every
 * request needs it, so it looks first and writes only when the row is missing.
 */
export async function findOrCreateUser(db: Db, authUserId: string) {
  const find = async () => (await db.select().from(users).where(eq(users.authUserId, authUserId)))[0];
  const existing = await find();
  if (existing) return existing;
  const [created] = await db
    .insert(users)
    .values({ authUserId })
    .onConflictDoNothing({ target: users.authUserId })
    .returning();
  // No row back means a request running at the same moment created it.
  const user = created ?? (await find());
  if (!user) throw new Error("User row missing after insert");
  return user;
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

/** A document, only if this student owns it. */
export async function ownedDocument(db: Db, userId: string, id: string) {
  if (!UUID.test(id)) return null;
  const [doc] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.id, id), eq(documents.ownerId, userId)));
  return doc ?? null;
}

/** A question, only if this student owns it. */
export async function ownedQuestion(db: Db, userId: string, id: string) {
  if (!UUID.test(id)) return null;
  const [question] = await db
    .select()
    .from(questions)
    .where(and(eq(questions.id, id), eq(questions.ownerId, userId)));
  return question ?? null;
}

/** A skill, only if it's in one of this student's courses. */
export async function ownedSkill(db: Db, userId: string, id: string) {
  if (!UUID.test(id)) return null;
  const [row] = await db
    .select({ skill: skills })
    .from(skills)
    .innerJoin(courses, eq(courses.id, skills.courseId))
    .where(and(eq(skills.id, id), eq(courses.ownerId, userId)));
  return row?.skill ?? null;
}

/** What the API sends back for a course. */
export function publicCourse(course: schema.Course) {
  return { id: course.id, name: course.name, mode: course.mode, createdAt: course.createdAt };
}

/** What the API sends back for a document: no storage key, no owner ID. */
export function publicDocument(doc: schema.Document) {
  return {
    id: doc.id,
    courseId: doc.courseId,
    extractionStatus: doc.extractionStatus,
    extractionError: doc.extractionError,
    kind: doc.kind,
    title: doc.title,
    season: doc.season,
    year: doc.year,
    contentType: doc.contentType,
    sizeBytes: doc.sizeBytes,
    createdAt: doc.createdAt,
  };
}

/**
 * Checks that every skill ID is a skill in this course. Returns the IDs
 * without repeats, or null if any is malformed or belongs elsewhere.
 */
export async function skillsInCourse(db: Db, courseId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  if (!unique.every((id) => UUID.test(id))) return null;
  if (!unique.length) return unique;
  const found = await db
    .select({ id: skills.id })
    .from(skills)
    .where(and(eq(skills.courseId, courseId), inArray(skills.id, unique)));
  return found.length === unique.length ? unique : null;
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

/** SQL for whether the selected question can be practiced: reviewed, or a practice problem the AI wrote. */
export const practicable = sql`(${questions.status} = 'reviewed' or ${questions.origin} = 'practice')`;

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

/**
 * A question label reduced to its numbers and letters, so the same question
 * matches however a split writes it: "1.i", "1i", "1(i)" and "Question 1 i"
 * are all "1.i". Digit runs stay apart, so "1.1" and "11" don't match.
 * A label with no letters or digits falls back to its trimmed lowercase text.
 */
export function labelKey(label: string) {
  const parts = label.toLowerCase().match(/\d+|[a-z]+/g) ?? [];
  if (parts.length > 1 && /^(q|question|problem|exercise|part)$/.test(parts[0]!)) parts.shift();
  return parts.join(".") || normalizeName(label);
}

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
