import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { createApp, MAX_UPLOAD_BYTES } from "./app";
import type { AuthProvider } from "./auth";
import type { Db } from "./db";
import { createLocalDb } from "./db/local";
import type { FileStorage } from "./storage";

// Tests run against a real (embedded) Postgres, fake storage and fake sign-in,
// so they need no AWS, no Clerk and no network.

const TOKENS: Record<string, string> = {
  "token-steph": "clerk_steph",
  "token-sam": "clerk_sam",
};

function setup(db: Db) {
  const files = new Map<string, File>();
  const deletedAccounts: string[] = [];
  const storage: FileStorage = {
    async put(key, file) {
      files.set(key, file);
    },
    async signedUrl(key) {
      return `https://files.test/${key}?expires=300`;
    },
    async delete(key) {
      files.delete(key);
    },
    async deletePrefix(prefix) {
      for (const key of [...files.keys()]) if (key.startsWith(prefix)) files.delete(key);
    },
  };
  const auth: AuthProvider = {
    async verify(token) {
      return TOKENS[token] ?? null;
    },
    async deleteAccount(id) {
      deletedAccounts.push(id);
    },
  };
  const app = createApp({ db, storage, auth });

  const as = (token: string) => ({ authorization: `Bearer ${token}` });
  const upload = (token: string, fields: Record<string, string | File>) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    return app.request("/documents", { method: "POST", body: form, headers: as(token) });
  };
  return { app, files, deletedAccounts, as, upload };
}

// Response bodies are loosely typed in tests.
const body = (res: Response): Promise<any> => res.json();

const pdf = (name = "midterm.pdf") => new File(["question 1"], name, { type: "application/pdf" });

// One embedded database for the file, emptied before each test.
let db: Db;
beforeAll(async () => {
  db = await createLocalDb();
});
beforeEach(async () => {
  await db.execute(sql`truncate table users cascade`);
});

describe("sign-in check", () => {
  test("health works without signing in", async () => {
    const { app } = setup(db);
    const res = await app.request("/health");
    expect(res.status).toBe(200);
  });

  for (const [method, path] of [
    ["GET", "/me"],
    ["DELETE", "/me"],
    ["GET", "/documents"],
    ["POST", "/documents"],
    ["GET", "/documents/00000000-0000-0000-0000-000000000000"],
    ["DELETE", "/documents/00000000-0000-0000-0000-000000000000"],
    ["GET", "/anything-else"],
  ] as const) {
    test(`${method} ${path} needs a valid token`, async () => {
      const { app } = setup(db);
      expect((await app.request(path, { method })).status).toBe(401);
      const forged = await app.request(path, { method, headers: { authorization: "Bearer forged" } });
      expect(forged.status).toBe(401);
    });
  }

  test("creates the student's row on first visit, once", async () => {
    const { app, as } = setup(db);
    const first = await body(await app.request("/me", { headers: as("token-steph") }));
    const again = await body(await app.request("/me", { headers: as("token-steph") }));
    expect(first.user.id).toBe(again.user.id);
  });
});

describe("uploading documents", () => {
  test("stores the file under the student's own folder", async () => {
    const { upload, files } = setup(db);
    const res = await upload("token-steph", {
      file: pdf("Steph Wyatt midterm.pdf"),
      title: "CS103 Midterm",
      kind: "exam",
      year: "2025",
    });
    expect(res.status).toBe(201);
    const { document } = await body(res);
    expect(document).toMatchObject({ title: "CS103 Midterm", kind: "exam", year: 2025 });
    expect(document.fileKey).toBeUndefined();
    const [key] = [...files.keys()];
    expect(key).toMatch(/^users\/[0-9a-f-]+\/documents\/[0-9a-f-]+$/);
    expect(key).not.toContain("Wyatt");
  });

  test("defaults the title to Untitled and the kind to exam", async () => {
    const { upload } = setup(db);
    const { document } = await body(await upload("token-steph", { file: pdf() }));
    expect(document.title).toBe("Untitled");
    expect(document.kind).toBe("exam");
  });

  test("rejects a missing file, wrong type, unknown kind, bad year and oversize file", async () => {
    const { upload, files } = setup(db);
    expect((await upload("token-steph", { title: "x" })).status).toBe(400);
    const exe = new File(["x"], "a.exe", { type: "application/octet-stream" });
    expect((await upload("token-steph", { file: exe })).status).toBe(415);
    expect((await upload("token-steph", { file: pdf(), kind: "diary" })).status).toBe(400);
    expect((await upload("token-steph", { file: pdf(), year: "twenty" })).status).toBe(400);
    const big = new File([new Uint8Array(MAX_UPLOAD_BYTES + 1)], "big.pdf", { type: "application/pdf" });
    expect((await upload("token-steph", { file: big })).status).toBe(413);
    expect(files.size).toBe(0);
  });

  test("no longer accepts a JSON fileUrl", async () => {
    const { app, as } = setup(db);
    const res = await app.request("/documents", {
      method: "POST",
      headers: { ...as("token-steph"), "content-type": "application/json" },
      body: JSON.stringify({ fileUrl: "https://example.test/final.pdf" }),
    });
    expect(res.status).toBe(415);
  });
});

describe("privacy between students", () => {
  test("each student sees only their own documents", async () => {
    const { app, as, upload } = setup(db);
    await upload("token-steph", { file: pdf(), title: "Steph's exam" });
    await upload("token-sam", { file: pdf(), title: "Sam's exam" });

    const steph = await body(await app.request("/documents", { headers: as("token-steph") }));
    expect(steph.documents.map((d: any) => d.title)).toEqual(["Steph's exam"]);
    const sam = await body(await app.request("/documents", { headers: as("token-sam") }));
    expect(sam.documents.map((d: any) => d.title)).toEqual(["Sam's exam"]);
  });

  test("owner gets a short-lived link; others get 404", async () => {
    const { app, as, upload } = setup(db);
    const { document } = await body(await upload("token-steph", { file: pdf() }));

    const mine = await app.request(`/documents/${document.id}`, { headers: as("token-steph") });
    expect(mine.status).toBe(200);
    expect((await body(mine)).document.fileUrl).toContain("expires=300");

    const theirs = await app.request(`/documents/${document.id}`, { headers: as("token-sam") });
    expect(theirs.status).toBe(404);
    const del = await app.request(`/documents/${document.id}`, { method: "DELETE", headers: as("token-sam") });
    expect(del.status).toBe(404);
  });

  test("owner can delete a document and its file", async () => {
    const { app, as, upload, files } = setup(db);
    const { document } = await body(await upload("token-steph", { file: pdf() }));
    const res = await app.request(`/documents/${document.id}`, { method: "DELETE", headers: as("token-steph") });
    expect(res.status).toBe(200);
    expect(files.size).toBe(0);
    const list = await body(await app.request("/documents", { headers: as("token-steph") }));
    expect(list.documents).toHaveLength(0);
  });

  test("deleting my account removes my files, rows and sign-in account, and nobody else's", async () => {
    const { app, as, upload, files, deletedAccounts } = setup(db);
    await upload("token-steph", { file: pdf() });
    await upload("token-steph", { file: pdf() });
    await upload("token-sam", { file: pdf() });

    const res = await app.request("/me", { method: "DELETE", headers: as("token-steph") });
    expect(res.status).toBe(200);
    expect(files.size).toBe(1);
    expect(deletedAccounts).toEqual(["clerk_steph"]);
    const sam = await body(await app.request("/documents", { headers: as("token-sam") }));
    expect(sam.documents).toHaveLength(1);
  });

  test("a malformed id is a 404, not an error", async () => {
    const { app, as } = setup(db);
    const res = await app.request("/documents/not-a-uuid", { headers: as("token-steph") });
    expect(res.status).toBe(404);
  });
});
