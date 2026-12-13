import { createApp } from "./app";
import type { AuthProvider } from "./auth";
import type { Db } from "./db";
import type { ExtractedExam, ExtractInput, QuestionExtractor } from "./extract";
import type { FileStorage } from "./storage";

// Tests run against a real (embedded) Postgres, fake storage, fake sign-in and
// a fake AI, so they need no AWS, no Clerk, no Anthropic and no network.

export const TOKENS: Record<string, string> = {
  "token-alex": "clerk_alex",
  "token-sam": "clerk_sam",
};

export type FakeExtractor = QuestionExtractor & { calls: ExtractInput[]; next: ExtractedExam | Error };

export function fakeExtractor(): FakeExtractor {
  const fake: FakeExtractor = {
    calls: [],
    next: { questions: [], newSkills: [] },
    async extract(input) {
      fake.calls.push(input);
      if (fake.next instanceof Error) throw fake.next;
      return fake.next;
    },
  };
  return fake;
}

export function setup(db: Db, options: { extractor?: QuestionExtractor | null } = {}) {
  const files = new Map<string, File>();
  const deletedAccounts: string[] = [];
  const storage: FileStorage = {
    async put(key, file) {
      files.set(key, file);
    },
    async get(key) {
      const file = files.get(key);
      if (!file) throw new Error("No such file");
      return new Uint8Array(await file.arrayBuffer());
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
  const extractor = options.extractor === undefined ? fakeExtractor() : options.extractor;
  const app = createApp({ db, storage, auth, extractor });

  const as = (token: string) => ({ authorization: `Bearer ${token}` });
  const upload = (token: string, fields: Record<string, string | File>) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    return app.request("/documents", { method: "POST", body: form, headers: as(token) });
  };
  const send = (token: string, method: string, path: string, json?: unknown) =>
    app.request(path, {
      method,
      headers: { ...as(token), "content-type": "application/json" },
      body: json === undefined ? undefined : JSON.stringify(json),
    });
  return { app, files, deletedAccounts, extractor, as, upload, send };
}

// Response bodies are loosely typed in tests.
export const body = (res: Response): Promise<any> => res.json();

export const pdf = (name = "midterm.pdf") => new File(["question 1"], name, { type: "application/pdf" });
