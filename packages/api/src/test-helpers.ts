import { sameAiForAll, type ResolveAi } from "./ai/resolve";
import { createApp } from "./app";
import { createKeyVault } from "./ai/key-vault";
import type { AiKeyDeps } from "./routes/ai-key";
import type { AuthProvider } from "./auth";
import type { Db } from "./db";
import type { CourseDocInput, ExtractedRubric, ExtractedSyllabus } from "./course-docs";
import type { ExtractedExam, ExtractInput, QuestionExtractor } from "./extract";
import type { FileStorage } from "./storage";
import type { Feedback, PracticeProblem, Tutor } from "./tutor";

// Tests run against a real (embedded) Postgres, fake storage, fake sign-in and
// a fake AI, so they need no AWS, no Clerk, no Anthropic and no network.

const TOKENS: Record<string, string> = {
  "token-alex": "clerk_alex",
  "token-sam": "clerk_sam",
};

/** Encrypts keys in tests, with a fixed made-up secret. */
export const testVault = createKeyVault(Buffer.alloc(32, 7).toString("base64"))!;

/**
 * `next` is what the fake AI returns: one exam, an error, or a list of
 * batches, each saved in turn until one is an error.
 */
export type FakeExtractor = QuestionExtractor & {
  calls: ExtractInput[];
  next: ExtractedExam | Error | (ExtractedExam | Error)[];
  docCalls: CourseDocInput[];
  syllabus: ExtractedSyllabus | Error;
  rubric: ExtractedRubric | Error;
};

export function fakeExtractor(): FakeExtractor {
  const fake: FakeExtractor = {
    calls: [],
    next: { questions: [], newSkills: [] },
    docCalls: [],
    syllabus: { weeks: [], exams: [], newSkills: [] },
    rubric: { examName: null, items: [] },
    async readSyllabus(input) {
      fake.docCalls.push(input);
      if (fake.syllabus instanceof Error) throw fake.syllabus;
      return fake.syllabus;
    },
    async readRubric(input) {
      fake.docCalls.push(input);
      if (fake.rubric instanceof Error) throw fake.rubric;
      return fake.rubric;
    },
    async extract(input, save) {
      fake.calls.push(input);
      for (const part of Array.isArray(fake.next) ? fake.next : [fake.next]) {
        if (part instanceof Error) throw part;
        await save(part);
      }
    },
  };
  return fake;
}

export type FakeTutor = Tutor & {
  calls: { method: string; input: any }[];
  feedback: Feedback | Error;
  problem: PracticeProblem;
};

export function fakeTutor(): FakeTutor {
  const fake: FakeTutor = {
    calls: [],
    feedback: { verdict: "correct", feedback: "Looks right." },
    problem: {
      prompt: "Prove that the sum of two even numbers is even.",
      steps: [
        { outline: "Write both numbers using the definition of even", work: "$a = 2k$, $b = 2m$" },
        { outline: "Add and factor out 2", work: "$a + b = 2(k + m)$" },
      ],
      decoys: ["Assume the sum is odd"],
    },
    async checkUnpack(input) {
      fake.calls.push({ method: "checkUnpack", input });
      if (fake.feedback instanceof Error) throw fake.feedback;
      return fake.feedback;
    },
    async checkWork(input) {
      fake.calls.push({ method: "checkWork", input });
      if (fake.feedback instanceof Error) throw fake.feedback;
      return fake.feedback;
    },
    async hint(input) {
      fake.calls.push({ method: "hint", input });
      return `Hint level ${input.level}`;
    },
    async smallerProblem(input) {
      fake.calls.push({ method: "smallerProblem", input });
      return fake.problem;
    },
  };
  return fake;
}

/**
 * The app on fakes, plus helpers to call it. Every student gets `extractor`
 * and `tutor`, unless `resolveAi` says which AI each one gets.
 */
export function setup(
  db: Db,
  options: { extractor?: QuestionExtractor | null; tutor?: Tutor | null; resolveAi?: ResolveAi; aiKeys?: Partial<AiKeyDeps> } = {},
) {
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
  const tutor = options.tutor === undefined ? fakeTutor() : options.tutor;
  const resolveAi = options.resolveAi ?? sameAiForAll({ extractor, tutor });
  const aiKeys: AiKeyDeps = { vault: testVault, checkKey: async () => "ok", serverProvider: "gemini", ...options.aiKeys };
  const app = createApp({ db, storage, auth, resolveAi, aiKeys });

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
  /** Sends multipart form data, such as a photo of work. */
  const sendForm = (token: string, path: string, fields: Record<string, string | File>) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    return app.request(path, { method: "POST", body: form, headers: as(token) });
  };
  return { app, files, deletedAccounts, extractor, tutor, as, upload, send, sendForm };
}

// Response bodies are loosely typed in tests.
export const body = (res: Response): Promise<any> => res.json();

export const photo = (type = "image/jpeg") =>
  new File(["handwriting"], `work.${type.split("/")[1]}`, { type });

export const pdf = (name = "midterm.pdf") => new File(["question 1"], name, { type: "application/pdf" });
