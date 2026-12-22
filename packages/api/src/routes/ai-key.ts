import type { Hono } from "hono";
import { z } from "zod";
import type { KeyVault } from "../ai/key-vault";
import type { AiProvider, CheckKey } from "../ai/resolve";
import { ownKey, PROVIDER_NAMES, removeKey, saveKey } from "../ai/student-keys";
import type { Db } from "../db";
import { readJson, type CurrentUser, type Env } from "../http";

// The student's own AI key, on the Settings page. No route ever returns a key.

export type AiKeyDeps = {
  /** Encrypts keys. Null when the server has no secret for it, so students can't add one. */
  vault: KeyVault | null;
  /** Asks the provider whether a key works. */
  checkKey: CheckKey;
  /** The AI students without their own key use, so Settings can name it. Null when there is none. */
  serverProvider: AiProvider | null;
};

type Deps = AiKeyDeps & { db: Db; currentUser: CurrentUser };

const KeyInput = z.object({
  provider: z.enum(["claude", "gemini"]),
  // Printable characters only: an odd one would fail inside the HTTP client,
  // whose error message quotes the key.
  apiKey: z
    .string()
    .trim()
    .regex(/^[\x21-\x7e]{20,300}$/, "That doesn't look like an API key."),
});

/** Catches a key pasted for the wrong provider before it's sent there. */
function wrongKind(provider: AiProvider, apiKey: string) {
  if (apiKey.startsWith("sk-ant-oat")) {
    return "That's a Claude subscription token, which Anthropic doesn't allow in other apps. Create an API key instead.";
  }
  const looksClaude = apiKey.startsWith("sk-ant-");
  if (provider === "claude" && !looksClaude) return "Claude API keys start with sk-ant-. Check that you copied the whole key.";
  if (provider === "gemini" && looksClaude) return "That's a Claude key. Choose Claude, or paste a Gemini key.";
  return null;
}

export function aiKeyRoutes(app: Hono<Env>, { db, vault, checkKey, serverProvider, currentUser }: Deps) {
  const status = async (userId: string) => ({ own: await ownKey(db, userId), server: serverProvider, canAdd: vault !== null });

  app.get("/me/ai", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    return c.json(await status(user.id));
  });

  // Checks the key with its provider, then saves it, replacing any earlier one.
  app.put("/me/ai", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    if (!vault) return c.json({ error: "This server isn't set up to store AI keys yet." }, 503);
    const input = await readJson(c, KeyInput);
    if (!input.ok) return input.response;
    const { provider, apiKey } = input.data;
    const mistake = wrongKind(provider, apiKey);
    if (mistake) return c.json({ error: mistake }, 400);
    const result = await checkKey({ provider, apiKey });
    const name = PROVIDER_NAMES[provider];
    if (result === "rejected") return c.json({ error: `${name} didn't accept that key. Check it and try again.` }, 400);
    if (result === "unreachable") return c.json({ error: `${name} couldn't be reached to check the key. Try again in a minute.` }, 502);
    await saveKey(db, vault, user.id, { provider, apiKey });
    return c.json(await status(user.id));
  });

  app.delete("/me/ai", async (c) => {
    const user = await currentUser(c.get("authUserId"));
    await removeKey(db, user.id);
    return c.json(await status(user.id));
  });
}
