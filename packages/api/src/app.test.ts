import { describe, expect, test } from "bun:test";
import { createApp } from "./app";
import type { FileStorage } from "./storage";

// A fake storage so tests never touch AWS or the disk.
function fakeStorage() {
  const uploaded: File[] = [];
  const storage: FileStorage = {
    async upload(file) {
      uploaded.push(file);
      return { key: `exams/test-${file.name}`, url: `https://example.test/${file.name}` };
    },
  };
  return { storage, uploaded };
}

describe("GET /health", () => {
  test("returns ok", async () => {
    const app = createApp(fakeStorage().storage);
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });
});

describe("POST /exams with a file upload", () => {
  test("stores the file and returns the exam", async () => {
    const { storage, uploaded } = fakeStorage();
    const app = createApp(storage);
    const form = new FormData();
    form.append("file", new File(["question 1"], "midterm.pdf", { type: "application/pdf" }));
    form.append("title", "Midterm");
    form.append("description", "Chapters 1 to 4");

    const res = await app.request("/exams", { method: "POST", body: form });
    expect(res.status).toBe(200);
    const { exam } = await res.json();
    expect(exam.title).toBe("Midterm");
    expect(exam.description).toBe("Chapters 1 to 4");
    expect(exam.fileUrl).toBe("https://example.test/midterm.pdf");
    expect(typeof exam.id).toBe("string");
    expect(uploaded).toHaveLength(1);
  });

  test("defaults the title to Untitled", async () => {
    const app = createApp(fakeStorage().storage);
    const form = new FormData();
    form.append("file", new File(["x"], "quiz.pdf", { type: "application/pdf" }));

    const res = await app.request("/exams", { method: "POST", body: form });
    const { exam } = await res.json();
    expect(exam.title).toBe("Untitled");
  });

  test("returns 400 when the file is missing", async () => {
    const { storage, uploaded } = fakeStorage();
    const app = createApp(storage);
    const form = new FormData();
    form.append("title", "No file");

    const res = await app.request("/exams", { method: "POST", body: form });
    expect(res.status).toBe(400);
    expect(uploaded).toHaveLength(0);
  });
});

describe("POST /exams with JSON", () => {
  test("accepts an existing fileUrl", async () => {
    const app = createApp(fakeStorage().storage);
    const res = await app.request("/exams", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Final", fileUrl: "https://example.test/final.pdf" }),
    });
    expect(res.status).toBe(200);
    const { exam } = await res.json();
    expect(exam.fileUrl).toBe("https://example.test/final.pdf");
  });

  test("returns 400 without a fileUrl", async () => {
    const app = createApp(fakeStorage().storage);
    const res = await app.request("/exams", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Final" }),
    });
    expect(res.status).toBe(400);
  });
});

test("returns 415 for an unsupported content type", async () => {
  const app = createApp(fakeStorage().storage);
  const res = await app.request("/exams", {
    method: "POST",
    headers: { "content-type": "text/plain" },
    body: "hello",
  });
  expect(res.status).toBe(415);
});
