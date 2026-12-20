import type { Context } from "hono";
import type { z } from "zod";
import type { schema } from "./db";

/** Hono's per-request variables: the signed-in user's Clerk ID, set by the auth middleware. */
export type Env = { Variables: { authUserId: string } };

/** Finds the signed-in student's row, creating it on first visit (app.ts). */
export type CurrentUser = (authUserId: string) => Promise<schema.User>;

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Parses and validates a JSON body, or returns a 400 response to send instead. */
export async function readJson<T extends z.ZodType>(
  c: Context,
  schema: T,
): Promise<{ ok: true; data: z.infer<T> } | { ok: false; response: Response }> {
  const raw = await c.req.json().catch(() => undefined);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? `${issue.path.join(".")}: ` : "";
    return { ok: false, response: c.json({ error: `Invalid request. ${where}${issue?.message ?? ""}`.trim() }, 400) };
  }
  return { ok: true, data: parsed.data };
}
