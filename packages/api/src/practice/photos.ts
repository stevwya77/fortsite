import { and, inArray, sql } from "drizzle-orm";
import { schema, type Db } from "../db";
import type { FileStorage } from "../storage";
import { MAX_DEPTH } from "./attempts";

// Photos of handwritten work, which are deleted with the attempts they belong to.

const { attempts, stageResponses } = schema;

/** Storage keys of photos under these attempts or questions, collected before the rows are deleted. */
export async function photoKeys(db: Db, where: { attemptIds?: string[]; questionIds?: string[] }) {
  const attemptIds = new Set(where.attemptIds ?? []);
  if (where.questionIds?.length) {
    const rows = await db.select({ id: attempts.id }).from(attempts).where(inArray(attempts.questionId, where.questionIds));
    rows.forEach((r) => attemptIds.add(r.id));
  }
  // Smaller-problem attempts are deleted with their parent, two levels at most.
  let frontier = [...attemptIds];
  for (let i = 0; i < MAX_DEPTH && frontier.length; i++) {
    const rows = await db.select({ id: attempts.id }).from(attempts).where(inArray(attempts.parentAttemptId, frontier));
    frontier = rows.map((r) => r.id).filter((id) => !attemptIds.has(id));
    frontier.forEach((id) => attemptIds.add(id));
  }
  if (!attemptIds.size) return [];
  const rows = await db
    .select({ key: stageResponses.photoKey })
    .from(stageResponses)
    .where(and(inArray(stageResponses.attemptId, [...attemptIds]), sql`${stageResponses.photoKey} is not null`));
  return rows.map((r) => r.key!);
}

export async function deletePhotos(storage: FileStorage, keys: string[]) {
  await Promise.all(keys.map((k) => storage.delete(k).catch(() => {})));
}
