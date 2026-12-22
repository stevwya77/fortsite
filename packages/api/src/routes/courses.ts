import { asc, eq } from "drizzle-orm";
import type { Hono } from "hono";
import { z } from "zod";
import { schema, type Db } from "../db";
import { readJson, type CurrentUser, type Env } from "../http";
import { courseSkills, ownedCourse, publicCourse } from "../queries";
import { STARTER_GRAPHS } from "../starter-skills";

// Courses. A course and its skill graph belong to one student. The study mode
// and course plan are in routes/plan.ts.

const { courses, skills, skillPrerequisites } = schema;

type Deps = { db: Db; currentUser: CurrentUser };

export function courseRoutes(app: Hono<Env>, { db, currentUser }: Deps) {
  app.get("/courses", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const rows = await db
      .select()
      .from(courses)
      .where(eq(courses.ownerId, user.id))
      .orderBy(asc(courses.createdAt));
    return c.json({ courses: rows.map(publicCourse), starters: starterList() });
  });

  app.post("/courses", async (c) => {
    const input = await readJson(c, CourseInput);
    if (!input.ok) return input.response;
    const starter = input.data.starter ? STARTER_GRAPHS[input.data.starter] : undefined;
    if (input.data.starter && !starter) return c.json({ error: "Unknown starter skill graph" }, 400);
    const user = await currentUser(c.get("authUserId"));

    const course = await db.transaction(async (tx) => {
      const [course] = await tx
        .insert(courses)
        .values({ ownerId: user.id, name: input.data.name.trim() })
        .returning();
      if (starter) {
        const created = await tx
          .insert(skills)
          .values(
            starter.skills.map((s) => ({
              courseId: course!.id,
              name: s.name,
              description: s.description,
              layer: s.layer,
              unit: s.unit,
              source: "starter",
            })),
          )
          .returning();
        const idByName = new Map(created.map((s) => [s.name, s.id]));
        const pairs = starter.skills.flatMap((s) =>
          s.requires.map((r) => ({ skillId: idByName.get(s.name)!, requiresSkillId: idByName.get(r)! })),
        );
        if (pairs.length) await tx.insert(skillPrerequisites).values(pairs);
      }
      return course!;
    });
    return c.json({ course: publicCourse(course) }, 201);
  });

  app.get("/courses/:id", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const course = await ownedCourse(db, user.id, c.req.param("id"));
    if (!course) return c.json({ error: "Not found" }, 404);
    return c.json({ course: publicCourse(course), skills: await courseSkills(db, course.id) });
  });

  app.delete("/courses/:id", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    const course = await ownedCourse(db, user.id, c.req.param("id"));
    if (!course) return c.json({ error: "Not found" }, 404);
    // Documents stay (moved out of the course); questions keep their text but
    // lose skill tags, since the skills belonged to the course.
    await db.delete(courses).where(eq(courses.id, course.id));
    return c.json({ deleted: true });
  });
}

function starterList() {
  return Object.entries(STARTER_GRAPHS).map(([id, g]) => ({ id, label: g.label, skillCount: g.skills.length }));
}

const CourseInput = z.object({
  name: z.string().trim().min(1).max(120),
  starter: z.string().max(40).nullish(),
});
