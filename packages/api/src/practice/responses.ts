import { eq } from "drizzle-orm";
import { schema, type Db } from "../db";
import type { FileStorage } from "../storage";
import type { Attempt } from "./attempts";

// Stage responses: what the student did at a stage, and the feedback on it.

const { attempts, stageResponses } = schema;

/**
 * Saves a stage response, with any changes to its attempt. Pass a transaction
 * so both are saved or neither is, along with any evidence.
 */
export async function saveResponse(tx: Db, values: typeof stageResponses.$inferInsert, changes: Partial<Attempt> = {}) {
  const [row] = await tx.insert(stageResponses).values(values).returning();
  await tx.update(attempts).set({ ...changes, updatedAt: new Date() }).where(eq(attempts.id, values.attemptId));
  return row!;
}

/** What the API sends back for a stage response, with a short-lived link to its photo. */
export async function publicResponse(storage: FileStorage, r: schema.StageResponse) {
  return {
    id: r.id,
    stage: r.stage,
    step: r.stepPosition,
    kind: r.kind,
    text: r.text,
    photoUrl: r.photoKey ? await storage.signedUrl(r.photoKey) : null,
    verdict: r.verdict,
    feedback: r.feedback,
    createdAt: r.createdAt,
  };
}
