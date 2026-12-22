import { beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { schema, type Db } from "../db";
import { createLocalDb } from "../db/local";
import { body, setup, testVault } from "../test-helpers";
import { createKeyVault } from "./key-vault";
import { AiError, type Ask, type KeyCheck } from "./provider";
import type { AiConnection } from "./resolve";
import { saveKey, studentAi } from "./student-keys";

let db: Db;
beforeAll(async () => {
  db = await createLocalDb();
});
beforeEach(async () => {
  await db.execute(sql`truncate table users cascade`);
});

const CLAUDE_KEY = "sk-ant-api03-made-up-key-for-tests";
const GEMINI_KEY = "AIza-made-up-key-for-tests-only";
const SERVER: AiConnection = { provider: "gemini", apiKey: "the-server-key" };
const unpack = { courseName: "CS103", prompt: "Prove it.", goal: "g", givens: "x" };

/** Records which connection each call used, and answers or fails as told. */
function fakeConnect(fail?: AiError) {
  const used: AiConnection[] = [];
  const connect = (connection: AiConnection) =>
    (async () => {
      used.push(connection);
      if (fail) throw fail;
      return { verdict: "correct", feedback: "Yes." };
    }) as unknown as Ask;
  return { used, connect };
}

const userId = async (clerkId: string) =>
  (await db.select().from(schema.users).where(eq(schema.users.authUserId, clerkId)))[0]!.id;

describe("the key vault", () => {
  test("opens what it sealed, differently each time, only for the same student and provider", () => {
    const sealed = testVault.seal(CLAUDE_KEY, "alex:claude");
    expect(sealed).not.toContain(CLAUDE_KEY);
    expect(testVault.seal(CLAUDE_KEY, "alex:claude")).not.toBe(sealed);
    expect(testVault.open(sealed, "alex:claude")).toBe(CLAUDE_KEY);
    expect(() => testVault.open(sealed, "sam:claude")).toThrow();
    const other = createKeyVault(Buffer.alloc(32, 8).toString("base64"))!;
    expect(() => other.open(sealed, "alex:claude")).toThrow();
  });

  test("is off without a proper secret", () => {
    const log = spyOn(console, "error").mockImplementation(() => {});
    expect(createKeyVault(undefined)).toBeNull();
    expect(createKeyVault(" ")).toBeNull();
    expect(createKeyVault("too-short")).toBeNull();
    log.mockRestore();
  });
});

describe("adding a key in Settings", () => {
  test("saves it encrypted, never returns it, and keeps it to its owner", async () => {
    const { send } = setup(db);
    expect(await body(await send("token-alex", "GET", "/me/ai"))).toEqual({ own: null, server: "gemini", canAdd: true });

    const res = await send("token-alex", "PUT", "/me/ai", { provider: "claude", apiKey: `  ${CLAUDE_KEY}\n` });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text).own.provider).toBe("claude");
    expect(text).not.toContain(CLAUDE_KEY);
    const read = await (await send("token-alex", "GET", "/me/ai")).text();
    expect(Object.keys(JSON.parse(read).own).sort()).toEqual(["addedAt", "provider"]);

    const [row] = await db.select().from(schema.studentAiKeys);
    expect(JSON.stringify(row)).not.toContain(CLAUDE_KEY);
    expect(testVault.open(row!.sealedKey, `${row!.userId}:claude`)).toBe(CLAUDE_KEY);

    // Sam doesn't see Alex's key, and removing Sam's leaves it alone.
    expect((await body(await send("token-sam", "GET", "/me/ai"))).own).toBeNull();
    expect((await send("token-sam", "DELETE", "/me/ai")).status).toBe(200);
    expect((await body(await send("token-alex", "GET", "/me/ai"))).own.provider).toBe("claude");
  });

  test("a new key replaces the old one, and it can be removed", async () => {
    const { send } = setup(db);
    await send("token-alex", "PUT", "/me/ai", { provider: "claude", apiKey: CLAUDE_KEY });
    await send("token-alex", "PUT", "/me/ai", { provider: "gemini", apiKey: GEMINI_KEY });
    const rows = await db.select().from(schema.studentAiKeys);
    expect(rows.map((r) => r.provider)).toEqual(["gemini"]);
    expect((await body(await send("token-alex", "DELETE", "/me/ai"))).own).toBeNull();
    expect(await db.select().from(schema.studentAiKeys)).toHaveLength(0);
  });

  test("Delete my data removes it", async () => {
    const { send } = setup(db);
    await send("token-alex", "PUT", "/me/ai", { provider: "claude", apiKey: CLAUDE_KEY });
    expect((await send("token-alex", "DELETE", "/me")).status).toBe(200);
    expect(await db.select().from(schema.studentAiKeys)).toHaveLength(0);
  });

  test("obvious mistakes are caught before the key goes anywhere", async () => {
    const checked: AiConnection[] = [];
    const { send } = setup(db, { aiKeys: { checkKey: async (c) => (checked.push(c), "ok") } });
    for (const input of [
      { provider: "claude", apiKey: "short" },
      { provider: "claude", apiKey: `${CLAUDE_KEY} with spaces` },
      { provider: "claude", apiKey: GEMINI_KEY },
      { provider: "gemini", apiKey: CLAUDE_KEY },
      { provider: "claude", apiKey: "sk-ant-oat01-made-up-subscription-token" },
      { provider: "openai", apiKey: GEMINI_KEY },
    ]) {
      const res = await send("token-alex", "PUT", "/me/ai", input);
      expect(res.status).toBe(400);
      expect(await res.text()).not.toContain(input.apiKey);
    }
    expect(checked).toHaveLength(0);
    expect(await db.select().from(schema.studentAiKeys)).toHaveLength(0);
  });

  test("a key the provider won't confirm isn't saved, and the old one stays", async () => {
    let answer: KeyCheck = "ok";
    const { send } = setup(db, { aiKeys: { checkKey: async () => answer } });
    await send("token-alex", "PUT", "/me/ai", { provider: "claude", apiKey: CLAUDE_KEY });
    answer = "rejected";
    expect((await send("token-alex", "PUT", "/me/ai", { provider: "gemini", apiKey: GEMINI_KEY })).status).toBe(400);
    answer = "unreachable";
    expect((await send("token-alex", "PUT", "/me/ai", { provider: "gemini", apiKey: GEMINI_KEY })).status).toBe(502);
    expect((await body(await send("token-alex", "GET", "/me/ai"))).own.provider).toBe("claude");
  });

  test("is off when the server can't encrypt", async () => {
    const { send } = setup(db, { aiKeys: { vault: null } });
    expect((await body(await send("token-alex", "GET", "/me/ai"))).canAdd).toBe(false);
    expect((await send("token-alex", "PUT", "/me/ai", { provider: "claude", apiKey: CLAUDE_KEY })).status).toBe(503);
  });
});

describe("whose key does the work", () => {
  /** Alex has a Claude key; Sam has none. */
  async function students() {
    const { send } = setup(db);
    for (const token of ["token-alex", "token-sam"]) await send(token, "GET", "/me");
    const alex = await userId("clerk_alex");
    const sam = await userId("clerk_sam");
    await saveKey(db, testVault, alex, { provider: "claude", apiKey: CLAUDE_KEY });
    return { alex, sam };
  }

  test("a student's own key, or the server's when they have none", async () => {
    const { alex, sam } = await students();
    const { used, connect } = fakeConnect();
    const resolve = studentAi({ db, vault: testVault, server: SERVER, connect });
    await (await resolve(alex)).tutor!.checkUnpack(unpack);
    await (await resolve(sam)).tutor!.checkUnpack(unpack);
    expect(used).toEqual([{ provider: "claude", apiKey: CLAUDE_KEY }, SERVER]);
  });

  test("a student's own key works on a server with no AI, and only for them", async () => {
    const { alex, sam } = await students();
    const resolve = studentAi({ db, vault: testVault, server: null, connect: fakeConnect().connect });
    expect((await resolve(alex)).extractor).not.toBeNull();
    expect(await resolve(sam)).toEqual({ extractor: null, tutor: null });
  });

  test("a key that stops working says so, and never falls back to the server's AI", async () => {
    const { alex, sam } = await students();
    const { used, connect } = fakeConnect(new AiError("bad_key"));
    const resolve = studentAi({ db, vault: testVault, server: SERVER, connect });
    await expect((await resolve(alex)).tutor!.checkUnpack(unpack)).rejects.toThrow("Claude didn't accept your key. Check it in Settings.");
    expect(used.map((c) => c.apiKey)).toEqual([CLAUDE_KEY]);
    // The server's own key failing isn't blamed on the student.
    await expect((await resolve(sam)).tutor!.checkUnpack(unpack)).rejects.toThrow("The AI service rejected the app's key.");
  });

  test("a key that can't be decrypted asks for it again, and sends nothing", async () => {
    const { alex, sam } = await students();
    const log = spyOn(console, "error").mockImplementation(() => {});
    const { used, connect } = fakeConnect();
    const again = "Your saved AI key can't be read any more. Add it again in Settings.";
    const lost = studentAi({ db, vault: null, server: SERVER, connect });
    await expect((await lost(alex)).tutor!.checkUnpack(unpack)).rejects.toThrow(again);
    // Alex's row copied onto Sam.
    const [row] = await db.select().from(schema.studentAiKeys);
    await db.insert(schema.studentAiKeys).values({ ...row!, userId: sam });
    const resolve = studentAi({ db, vault: testVault, server: SERVER, connect });
    await expect((await resolve(sam)).tutor!.checkUnpack(unpack)).rejects.toThrow(again);
    expect(used).toHaveLength(0);
    expect(log.mock.calls.flat().join(" ")).not.toContain(CLAUDE_KEY);
    log.mockRestore();
  });
});
