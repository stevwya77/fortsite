import { eq } from "drizzle-orm";
import { schema, type Db } from "../db";
import type { KeyVault } from "./key-vault";
import { AiError, type AiFailure, type Ask } from "./provider";
import { aiOn, askOn, type AiConnection, type AiProvider, type ResolveAi } from "./resolve";

// Students' own AI keys: saving one, and using it for that student's work.
// A key only ever leaves this file decrypted inside an AiConnection.

const { studentAiKeys } = schema;

export const PROVIDER_NAMES: Record<AiProvider, string> = { claude: "Claude", gemini: "Gemini" };

const context = (userId: string, provider: AiProvider) => `${userId}:${provider}`;

/** Which provider the student's own key is for, never the key itself. Null when they haven't added one. */
export async function ownKey(db: Db, userId: string) {
  const [row] = await db
    .select({ provider: studentAiKeys.provider, addedAt: studentAiKeys.addedAt })
    .from(studentAiKeys)
    .where(eq(studentAiKeys.userId, userId));
  return row ?? null;
}

/** Saves a student's key, replacing the one they had. */
export async function saveKey(db: Db, vault: KeyVault, userId: string, { provider, apiKey }: AiConnection) {
  const row = { provider, sealedKey: vault.seal(apiKey, context(userId, provider)), addedAt: new Date() };
  await db
    .insert(studentAiKeys)
    .values({ userId, ...row })
    .onConflictDoUpdate({ target: studentAiKeys.userId, set: row });
}

export async function removeKey(db: Db, userId: string) {
  await db.delete(studentAiKeys).where(eq(studentAiKeys.userId, userId));
}

/**
 * Uses a student's own key if they added one, else the server's AI. A key
 * that stops working never falls back to the server's AI: that would send
 * the student's files to a company they didn't choose.
 */
export function studentAi(deps: {
  db: Db;
  vault: KeyVault | null;
  server: AiConnection | null;
  /** Tests pass a fake, so they never call an AI. */
  connect?: typeof askOn;
}): ResolveAi {
  const { db, vault, server, connect = askOn } = deps;
  const serverAi = aiOn(server && ((options) => connect(server, options)));
  return async (userId) => {
    const [row] = await db.select().from(studentAiKeys).where(eq(studentAiKeys.userId, userId));
    if (!row) return serverAi;
    const { provider } = row;
    let apiKey: string;
    try {
      if (!vault) throw new Error("no key secret is set");
      apiKey = vault.open(row.sealedKey, context(userId, provider));
    } catch (err) {
      console.error(`A student's AI key couldn't be decrypted: ${err instanceof Error ? err.message : "unknown error"}`);
      return aiOn(() => async () => {
        throw new AiError("bad_key", "Your saved AI key can't be read any more. Add it again in Settings.");
      });
    }
    return aiOn((options) => onOwnKey(connect({ provider, apiKey }, options), PROVIDER_NAMES[provider]));
  };
}

/** Words the failures a student can fix themselves, since it's their key and their account. */
function onOwnKey(ask: Ask, name: string): Ask {
  const messages: Partial<Record<AiFailure, string>> = {
    bad_key: `${name} didn't accept your key. Check it in Settings.`,
    no_credit: `Your ${name} account is out of credit or at its spend limit. Add credit there, or change the key in Settings.`,
    rate_limit: `Your ${name} key has reached its usage limit. Try again later.`,
  };
  return async (request) => {
    try {
      return await ask(request);
    } catch (err) {
      if (err instanceof AiError && messages[err.reason]) throw new AiError(err.reason, messages[err.reason]);
      throw err;
    }
  };
}
