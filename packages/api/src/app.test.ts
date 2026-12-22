import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import type { Db } from "./db";
import { createLocalDb } from "./db/local";
import { MAX_UPLOAD_BYTES } from "./routes/documents";
import { body, pdf, setup } from "./test-helpers";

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
    ["GET", "/me/ai"],
    ["PUT", "/me/ai"],
    ["DELETE", "/me/ai"],
    ["GET", "/documents"],
    ["POST", "/documents"],
    ["GET", "/documents/00000000-0000-0000-0000-000000000000"],
    ["DELETE", "/documents/00000000-0000-0000-0000-000000000000"],
    ["PATCH", "/documents/00000000-0000-0000-0000-000000000000"],
    ["POST", "/documents/00000000-0000-0000-0000-000000000000/extract"],
    ["GET", "/documents/00000000-0000-0000-0000-000000000000/questions"],
    ["GET", "/courses"],
    ["POST", "/courses"],
    ["GET", "/courses/00000000-0000-0000-0000-000000000000"],
    ["DELETE", "/courses/00000000-0000-0000-0000-000000000000"],
    ["POST", "/courses/00000000-0000-0000-0000-000000000000/skills"],
    ["GET", "/courses/00000000-0000-0000-0000-000000000000/questions"],
    ["PATCH", "/skills/00000000-0000-0000-0000-000000000000"],
    ["DELETE", "/skills/00000000-0000-0000-0000-000000000000"],
    ["GET", "/questions/00000000-0000-0000-0000-000000000000"],
    ["PUT", "/questions/00000000-0000-0000-0000-000000000000"],
    ["DELETE", "/questions/00000000-0000-0000-0000-000000000000"],
    ["POST", "/questions/00000000-0000-0000-0000-000000000000/attempts"],
    ["GET", "/questions/00000000-0000-0000-0000-000000000000/attempts"],
    ["GET", "/attempts/00000000-0000-0000-0000-000000000000"],
    ["DELETE", "/attempts/00000000-0000-0000-0000-000000000000"],
    ["POST", "/attempts/00000000-0000-0000-0000-000000000000/unit"],
    ["POST", "/attempts/00000000-0000-0000-0000-000000000000/unpack"],
    ["POST", "/attempts/00000000-0000-0000-0000-000000000000/stage"],
    ["POST", "/attempts/00000000-0000-0000-0000-000000000000/outline"],
    ["POST", "/attempts/00000000-0000-0000-0000-000000000000/outline/reveal"],
    ["POST", "/attempts/00000000-0000-0000-0000-000000000000/symbols"],
    ["POST", "/attempts/00000000-0000-0000-0000-000000000000/symbols/in/mark"],
    ["POST", "/attempts/00000000-0000-0000-0000-000000000000/work"],
    ["POST", "/attempts/00000000-0000-0000-0000-000000000000/hint"],
    ["POST", "/attempts/00000000-0000-0000-0000-000000000000/smaller"],
    ["POST", "/attempts/00000000-0000-0000-0000-000000000000/finish"],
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
    const first = await body(await app.request("/me", { headers: as("token-alex") }));
    const again = await body(await app.request("/me", { headers: as("token-alex") }));
    expect(first.user.id).toBe(again.user.id);
  });
});

describe("uploading documents", () => {
  test("stores the file under the student's own folder", async () => {
    const { upload, files } = setup(db);
    const res = await upload("token-alex", {
      file: pdf("Alex Rivera midterm.pdf"),
      title: "CS103 Midterm",
      kind: "exam",
      season: "fall",
      year: "2025",
    });
    expect(res.status).toBe(201);
    const { document } = await body(res);
    expect(document).toMatchObject({ title: "CS103 Midterm", kind: "exam", season: "fall", year: 2025 });
    expect(document.fileKey).toBeUndefined();
    const [key] = [...files.keys()];
    expect(key).toMatch(/^users\/[0-9a-f-]+\/documents\/[0-9a-f-]+$/);
    expect(key).not.toContain("Rivera");
  });

  test("defaults the title to Untitled and the kind to exam", async () => {
    const { upload } = setup(db);
    const { document } = await body(await upload("token-alex", { file: pdf() }));
    expect(document.title).toBe("Untitled");
    expect(document.kind).toBe("exam");
  });

  test("rejects a missing file, wrong type, unknown kind, bad year, bad season and oversize file", async () => {
    const { upload, files } = setup(db);
    expect((await upload("token-alex", { title: "x" })).status).toBe(400);
    const exe = new File(["x"], "a.exe", { type: "application/octet-stream" });
    expect((await upload("token-alex", { file: exe })).status).toBe(415);
    expect((await upload("token-alex", { file: pdf(), kind: "diary" })).status).toBe(400);
    expect((await upload("token-alex", { file: pdf(), year: "twenty" })).status).toBe(400);
    expect((await upload("token-alex", { file: pdf(), season: "monsoon" })).status).toBe(400);
    const big = new File([new Uint8Array(MAX_UPLOAD_BYTES + 1)], "big.pdf", { type: "application/pdf" });
    expect((await upload("token-alex", { file: big })).status).toBe(413);
    expect(files.size).toBe(0);
  });

  test("no longer accepts a JSON fileUrl", async () => {
    const { app, as } = setup(db);
    const res = await app.request("/documents", {
      method: "POST",
      headers: { ...as("token-alex"), "content-type": "application/json" },
      body: JSON.stringify({ fileUrl: "https://example.test/final.pdf" }),
    });
    expect(res.status).toBe(415);
  });
});

describe("privacy between students", () => {
  test("each student sees only their own documents", async () => {
    const { app, as, upload } = setup(db);
    await upload("token-alex", { file: pdf(), title: "Alex's exam" });
    await upload("token-sam", { file: pdf(), title: "Sam's exam" });

    const alex = await body(await app.request("/documents", { headers: as("token-alex") }));
    expect(alex.documents.map((d: any) => d.title)).toEqual(["Alex's exam"]);
    const sam = await body(await app.request("/documents", { headers: as("token-sam") }));
    expect(sam.documents.map((d: any) => d.title)).toEqual(["Sam's exam"]);
  });

  test("owner gets a short-lived link; others get 404", async () => {
    const { app, as, upload } = setup(db);
    const { document } = await body(await upload("token-alex", { file: pdf() }));

    const mine = await app.request(`/documents/${document.id}`, { headers: as("token-alex") });
    expect(mine.status).toBe(200);
    expect((await body(mine)).document.fileUrl).toContain("expires=300");

    const theirs = await app.request(`/documents/${document.id}`, { headers: as("token-sam") });
    expect(theirs.status).toBe(404);
    const del = await app.request(`/documents/${document.id}`, { method: "DELETE", headers: as("token-sam") });
    expect(del.status).toBe(404);
  });

  test("owner can delete a document and its file", async () => {
    const { app, as, upload, files } = setup(db);
    const { document } = await body(await upload("token-alex", { file: pdf() }));
    const res = await app.request(`/documents/${document.id}`, { method: "DELETE", headers: as("token-alex") });
    expect(res.status).toBe(200);
    expect(files.size).toBe(0);
    const list = await body(await app.request("/documents", { headers: as("token-alex") }));
    expect(list.documents).toHaveLength(0);
  });

  test("deleting my account removes my files, rows and sign-in account, and nobody else's", async () => {
    const { app, as, upload, files, deletedAccounts } = setup(db);
    await upload("token-alex", { file: pdf() });
    await upload("token-alex", { file: pdf() });
    await upload("token-sam", { file: pdf() });

    const res = await app.request("/me", { method: "DELETE", headers: as("token-alex") });
    expect(res.status).toBe(200);
    expect(files.size).toBe(1);
    expect(deletedAccounts).toEqual(["clerk_alex"]);
    const sam = await body(await app.request("/documents", { headers: as("token-sam") }));
    expect(sam.documents).toHaveLength(1);
  });

  test("a malformed id is a 404, not an error", async () => {
    const { app, as } = setup(db);
    const res = await app.request("/documents/not-a-uuid", { headers: as("token-alex") });
    expect(res.status).toBe(404);
  });
});
