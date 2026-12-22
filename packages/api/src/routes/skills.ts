import { eq } from "drizzle-orm";
import type { Hono } from "hono";
import { z } from "zod";
import { schema, type Db } from "../db";
import { readJson, type CurrentUser, type Env } from "../http";
import { courseSkills, ownedCourse, ownedSkill, skillsInCourse } from "../queries";

// The skills in a course and what each one builds on.

const { skills, skillPrerequisites } = schema;

type Deps = { db: Db; currentUser: CurrentUser };

export function skillRoutes(app: Hono<Env>, { db, currentUser }: Deps) {
  /** Checks that every required skill is in the course and not the skill itself. */
  const validRequires = (courseId: string, requires: string[], selfId?: string) =>
    selfId && requires.includes(selfId) ? null : skillsInCourse(db, courseId, requires);

  app.post("/courses/:id/skills", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const course = await ownedCourse(db, user.id, c.req.param("id"));
    if (!course) return c.json({ error: "Not found" }, 404);
    const input = await readJson(c, SkillInput);
    if (!input.ok) return input.response;
    const requires = await validRequires(course.id, input.data.requires ?? []);
    if (!requires) return c.json({ error: "Required skills must be other skills in this course" }, 400);

    const [skill] = await db
      .insert(skills)
      .values({
        courseId: course.id,
        name: input.data.name.trim(),
        description: input.data.description?.trim() ?? "",
        layer: input.data.layer ?? 1,
        unit: input.data.unit?.trim() ?? "",
        source: "student",
      })
      .onConflictDoNothing()
      .returning();
    if (!skill) return c.json({ error: "This course already has a skill with that name" }, 409);
    if (requires.length) {
      await db.insert(skillPrerequisites).values(requires.map((r) => ({ skillId: skill.id, requiresSkillId: r })));
    }
    return c.json({ skill: { ...publicSkill(skill), requires } }, 201);
  });

  app.patch("/skills/:id", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const skill = await ownedSkill(db, user.id, c.req.param("id"));
    if (!skill) return c.json({ error: "Not found" }, 404);
    const input = await readJson(c, SkillInput.partial());
    if (!input.ok) return input.response;
    const requires = input.data.requires
      ? await validRequires(skill.courseId, input.data.requires, skill.id)
      : undefined;
    if (requires === null) return c.json({ error: "Required skills must be other skills in this course" }, 400);

    const changes: Partial<schema.Skill> = {};
    if (input.data.name !== undefined) changes.name = input.data.name.trim();
    if (input.data.description !== undefined) changes.description = input.data.description.trim();
    if (input.data.layer !== undefined) changes.layer = input.data.layer;
    if (input.data.unit !== undefined) changes.unit = input.data.unit.trim();
    try {
      await db.transaction(async (tx) => {
        if (Object.keys(changes).length) await tx.update(skills).set(changes).where(eq(skills.id, skill.id));
        if (requires) {
          await tx.delete(skillPrerequisites).where(eq(skillPrerequisites.skillId, skill.id));
          if (requires.length) {
            await tx
              .insert(skillPrerequisites)
              .values(requires.map((r) => ({ skillId: skill.id, requiresSkillId: r })));
          }
        }
      });
    } catch (err) {
      if (isUniqueViolation(err)) return c.json({ error: "This course already has a skill with that name" }, 409);
      throw err;
    }
    const updated = (await courseSkills(db, skill.courseId)).find((s) => s.id === skill.id);
    return c.json({ skill: updated });
  });

  app.delete("/skills/:id", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const skill = await ownedSkill(db, user.id, c.req.param("id"));
    if (!skill) return c.json({ error: "Not found" }, 404);
    await db.delete(skills).where(eq(skills.id, skill.id));
    return c.json({ deleted: true });
  });
}

function publicSkill(skill: schema.Skill) {
  return {
    id: skill.id,
    name: skill.name,
    description: skill.description,
    layer: skill.layer,
    unit: skill.unit,
    source: skill.source,
  };
}

function isUniqueViolation(err: unknown) {
  const code = (err as { code?: string; cause?: { code?: string } })?.code ?? (err as any)?.cause?.code;
  return code === "23505";
}

const SkillInput = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(1000).optional(),
  layer: z.number().int().min(1).max(6).optional(),
  unit: z.string().max(80).optional(),
  requires: z.array(z.string()).max(50).optional(),
});
