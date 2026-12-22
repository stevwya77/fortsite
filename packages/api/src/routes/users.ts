import { eq } from "drizzle-orm";
import type { Hono } from "hono";
import type { AuthProvider } from "../auth";
import { schema, type Db } from "../db";
import type { CurrentUser, Env } from "../http";
import { userPrefix, type FileStorage } from "../storage";

const { users } = schema;

type Deps = { db: Db; storage: FileStorage; auth: AuthProvider; currentUser: CurrentUser };

export function userRoutes(app: Hono<Env>, { db, storage, auth, currentUser }: Deps) {
  app.get("/me", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    return c.json({ user: { id: user.id, createdAt: user.createdAt } });
  });

  // Deletes everything the app holds about the student: files, database rows,
  // and the sign-in account itself.
  app.delete("/me", async (c) => {
    const authUserId = c.get("authUserId");
    const user = await currentUser(authUserId);
    await storage.deletePrefix(userPrefix(user.id));
    await db.delete(users).where(eq(users.id, user.id));
    await auth.deleteAccount(authUserId);
    return c.json({ deleted: true });
  });
}
