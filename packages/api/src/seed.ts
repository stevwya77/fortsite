// Made-up practice data for local, offline work: a CS103-style course with
// reviewed questions (some with exact DFA, NFA and regex answer keys) and a
// few weeks of a made-up student's practice history. No AI and no network.
//
//   bun run seed            adds the data for the dev student, once
//   bun run seed --reset    deletes that student's data and adds it again
//
// Stop the local API first: the embedded database allows one process at a time.
// Every question here was written for this file. None comes from a real exam.
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { createApp } from "./app";
import type { AuthProvider } from "./auth";
import type { Db } from "./db";
import { createLocalDb } from "./db/local";
import * as schema from "./db/schema";
import { DEV_STUDENT } from "./dev-auth";
import { DAY_MS, type Outcome } from "./mastery";
import { insertSteps } from "./queries";
import { createLocalStorage, type FileStorage } from "./storage";

const { users, courses, questions, attempts, skillEvidence } = schema;

export const DEMO_COURSE = "CS103 (made-up practice data)";

type Line = { outline: string; work?: string; skills?: string[]; decoy?: true };

type DemoQuestion = {
  label: string;
  topic: string;
  points: number;
  prompt: string;
  answerKind?: "dfa" | "nfa" | "regex";
  answerKey?: string;
  /** Left as a draft, to show the review step. */
  draft?: true;
  steps: Line[];
};

export const DEMO_QUESTIONS: DemoQuestion[] = [
  {
    label: "1",
    topic: "DFAs",
    points: 10,
    prompt: "Let $\\Sigma = \\{a, b\\}$. Design a DFA for $L = \\{ w \\in \\Sigma^* \\mid w \\text{ has an even number of } a\\text{'s} \\}$.",
    answerKind: "dfa",
    answerKey: "alphabet: a b\nstart: even\naccept: even\neven a -> odd\neven b -> even\nodd a -> even\nodd b -> odd",
    steps: [
      { outline: "Decide what each state must remember about the input so far", work: "Only whether the number of $a$'s read so far is even or odd.", skills: ["DFAs", "Set notation"] },
      { outline: "Make one state per case and pick the start and accepting states", work: "States *even* (start, accepting) and *odd*.", skills: ["DFAs"] },
      { outline: "Fill in a transition for every state and every symbol", work: "$a$ swaps *even* and *odd*; $b$ stays put.", skills: ["DFAs"] },
      { outline: "Count the $b$'s as well as the $a$'s", decoy: true },
    ],
  },
  {
    label: "2",
    topic: "DFAs",
    points: 10,
    prompt: "Let $\\Sigma = \\{a, b\\}$. Design a DFA for the strings that end in $ab$.",
    answerKind: "dfa",
    answerKey: "alphabet: a b\nstart: q0\naccept: q2\nq0 a -> q1\nq0 b -> q0\nq1 a -> q1\nq1 b -> q2\nq2 a -> q1\nq2 b -> q0",
    steps: [
      { outline: "Track the longest suffix that could still grow into $ab$", work: "Nothing useful ($q_0$), just read $a$ ($q_1$), just read $ab$ ($q_2$).", skills: ["DFAs"] },
      { outline: "Accept only in the state for a finished $ab$", work: "$q_2$ is the only accepting state.", skills: ["DFAs"] },
      { outline: "From each state, follow where the new suffix lands", work: "From $q_2$, an $a$ goes to $q_1$ and a $b$ back to $q_0$.", skills: ["DFAs", "Reading definitions"] },
      { outline: "Go back to the start state after any accepted string", decoy: true },
    ],
  },
  {
    label: "3",
    topic: "Regular expressions",
    points: 6,
    prompt: "Let $\\Sigma = \\{a, b\\}$. Write a regular expression for the strings that contain $bb$ as a substring.",
    answerKind: "regex",
    answerKey: "(a ∪ b)* bb (a ∪ b)*",
    steps: [
      { outline: "Split each string around one copy of $bb$", work: "Anything, then $bb$, then anything.", skills: ["Regular expressions"] },
      { outline: "Write \"anything\" as a starred union", work: "$(a \\cup b)^*$", skills: ["Regular expressions", "Set notation"] },
      { outline: "Concatenate the three parts", work: "$(a \\cup b)^* bb (a \\cup b)^*$", skills: ["Regular expressions"] },
    ],
  },
  {
    label: "4",
    topic: "Regular expressions",
    points: 8,
    prompt: "Let $\\Sigma = \\{a, b\\}$. Write a regular expression for the strings in which every $a$ is immediately followed by a $b$.",
    answerKind: "regex",
    answerKey: "(b ∪ ab)*",
    steps: [
      { outline: "Find the blocks every such string is built from", work: "A lone $b$, or the pair $ab$.", skills: ["Regular expressions", "Reading definitions"] },
      { outline: "Check the empty string and strings with no $a$", work: "Both are in $L$, and a star allows them.", skills: ["Regular expressions"] },
      { outline: "Star the union of the blocks", work: "$(b \\cup ab)^*$", skills: ["Regular expressions"] },
      { outline: "End every string with $b$", decoy: true },
    ],
  },
  {
    label: "5",
    topic: "NFAs",
    points: 10,
    prompt: "Let $\\Sigma = \\{a, b\\}$. Design an NFA for the strings whose third-to-last symbol is $a$.",
    answerKind: "nfa",
    answerKey: "alphabet: a b\nstart: s\naccept: f\ns a, b -> s\ns a -> x\nx a, b -> y\ny a, b -> f",
    steps: [
      { outline: "Loop on the start state to skip any prefix", work: "$s$ moves to itself on $a$ and $b$.", skills: ["NFAs"] },
      { outline: "Guess the $a$ that is third from the end", work: "$s$ also moves to $x$ on $a$.", skills: ["NFAs"] },
      { outline: "Count exactly two more symbols, then accept", work: "$x \\to y \\to f$ on either symbol; $f$ accepts and has no moves out.", skills: ["NFAs", "DFAs"] },
    ],
  },
  {
    label: "6",
    topic: "Proof techniques",
    points: 12,
    prompt: "Prove that for every integer $n$, if $n^2$ is even, then $n$ is even.",
    steps: [
      { outline: "State the contrapositive: if $n$ is odd, then $n^2$ is odd", work: "Prove: for every integer $n$, if $n$ is odd then $n^2$ is odd.", skills: ["Proof by contrapositive", "Propositional logic"] },
      { outline: "Write $n$ with the definition of odd", work: "$n = 2k + 1$ for some integer $k$.", skills: ["Reading definitions", "Direct proof"] },
      { outline: "Expand $n^2$ into the form $2m + 1$", work: "$n^2 = 4k^2 + 4k + 1 = 2(2k^2 + 2k) + 1$, so $n^2$ is odd.", skills: ["Direct proof"] },
      { outline: "Assume $n$ is even and show $n^2$ is even", decoy: true },
    ],
  },
  {
    label: "7",
    topic: "Sets",
    points: 8,
    prompt: "Prove that for all sets $A$, $B$ and $C$, if $A \\subseteq B$ and $B \\subseteq C$, then $A \\subseteq C$.",
    steps: [
      { outline: "Take arbitrary sets with $A \\subseteq B$ and $B \\subseteq C$", work: "Let $A$, $B$, $C$ be arbitrary sets where $A \\subseteq B$ and $B \\subseteq C$.", skills: ["Universal and existential claims"] },
      { outline: "Take an arbitrary $x \\in A$", work: "To show $A \\subseteq C$, consider any $x \\in A$.", skills: ["Proving set relationships", "Reading definitions"] },
      { outline: "Chase $x$ through $B$ into $C$", work: "Since $A \\subseteq B$, $x \\in B$. Since $B \\subseteq C$, $x \\in C$.", skills: ["Proving set relationships", "Set notation"] },
      { outline: "Pick a specific example for $A$, $B$ and $C$", decoy: true },
    ],
  },
  {
    label: "8",
    topic: "Induction",
    points: 12,
    prompt: "Prove by induction that for every natural number $n \\ge 1$, the sum of the first $n$ odd numbers is $n^2$.",
    steps: [
      { outline: "Define $P(n)$ and check the base case $n = 1$", work: "$P(n)$: $1 + 3 + \\dots + (2n - 1) = n^2$. For $n = 1$: $1 = 1^2$.", skills: ["Mathematical induction"] },
      { outline: "Assume $P(k)$ for an arbitrary $k \\ge 1$", work: "Assume $1 + 3 + \\dots + (2k - 1) = k^2$.", skills: ["Mathematical induction", "Universal and existential claims"] },
      { outline: "Add the next odd number and simplify", work: "$k^2 + (2k + 1) = (k + 1)^2$, so $P(k + 1)$ holds.", skills: ["Mathematical induction", "Direct proof"] },
      { outline: "Assume $P(k+1)$ and work backwards to $P(k)$", decoy: true },
    ],
  },
  {
    label: "9",
    topic: "Logic",
    points: 6,
    prompt: "Using the predicates $\\text{Person}(x)$ and $\\text{Trusts}(x, y)$, translate into first-order logic: *every person trusts at least one person other than themselves.*",
    steps: [
      { outline: "Start with a universal quantifier restricted to people", work: "$\\forall x. (\\text{Person}(x) \\to \\dots)$", skills: ["First-order logic"] },
      { outline: "Inside, use an existential quantifier joined with \"and\"", work: "$\\exists y. (\\text{Person}(y) \\land y \\ne x \\land \\text{Trusts}(x, y))$", skills: ["First-order logic", "Propositional logic"] },
      { outline: "Use $\\to$ inside the existential", decoy: true },
    ],
  },
  {
    label: "10",
    topic: "Pigeonhole principle",
    points: 8,
    draft: true,
    prompt: "A drawer holds 9 socks, each red, blue or green. Prove that at least 3 of the socks are the same color.",
    steps: [
      { outline: "Name the pigeons and the holes", work: "Pigeons: the 9 socks. Holes: the 3 colors.", skills: ["Pigeonhole principle"] },
      { outline: "Apply the generalized pigeonhole principle", work: "Some color holds at least $\\lceil 9 / 3 \\rceil = 3$ socks.", skills: ["Pigeonhole principle"] },
    ],
  },
];

/**
 * The made-up student's history: which question, how many days ago, how each
 * real step went (c correct, p partly, i incorrect), and how sure they felt.
 * Shaped so the Study tab has something to show: DFAs and sets solid,
 * regular expressions and NFAs shaky, contrapositive slipping, induction new.
 */
const HISTORY: { q: string; daysAgo: number; steps: string; confidence: number; revealed?: true }[] = [
  { q: "1", daysAgo: 24, steps: "pcc", confidence: 2 },
  { q: "7", daysAgo: 23, steps: "ccc", confidence: 3 },
  { q: "1", daysAgo: 20, steps: "ccc", confidence: 3 },
  { q: "6", daysAgo: 19, steps: "icc", confidence: 3, revealed: true },
  { q: "3", daysAgo: 17, steps: "cic", confidence: 2 },
  { q: "2", daysAgo: 15, steps: "cpc", confidence: 2 },
  { q: "7", daysAgo: 14, steps: "ccc", confidence: 4 },
  { q: "9", daysAgo: 12, steps: "cp", confidence: 3 },
  { q: "2", daysAgo: 10, steps: "ccc", confidence: 4 },
  { q: "4", daysAgo: 9, steps: "ipi", confidence: 3 },
  { q: "5", daysAgo: 8, steps: "cii", confidence: 1 },
  { q: "6", daysAgo: 7, steps: "pcc", confidence: 2 },
  { q: "1", daysAgo: 5, steps: "ccc", confidence: 4 },
  { q: "3", daysAgo: 4, steps: "ccc", confidence: 3 },
  { q: "4", daysAgo: 2, steps: "cpc", confidence: 2 },
];

const OUTCOME: Record<string, Outcome> = { c: "correct", p: "partly", i: "incorrect" };

/** One cover page, so the questions have a document to belong to. Plain ASCII: the built-in PDF font has no math symbols. */
async function coverPdf(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([612, 792]);
  const lines = [
    "Made-up CS103-style practice set",
    "",
    "Written for local development of Fortsite. Not from any real exam.",
    `${DEMO_QUESTIONS.length} questions: DFAs, NFAs, regular expressions, proofs, logic.`,
    "The questions themselves are in the bank, already reviewed.",
  ];
  lines.forEach((text, i) => page.drawText(text, { x: 72, y: 700 - i * 22, size: i ? 12 : 18, font }));
  return pdf.save();
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Adds the made-up course, questions and history for one student. Uses the
 * app's own routes where there are any (course, upload, plan), so the rows
 * look exactly like the app's, and writes questions and history directly.
 */
export async function seedDemo(db: Db, storage: FileStorage, authUserId: string, now = new Date()) {
  const auth: AuthProvider = {
    async verify(token) {
      return token === "seed" ? authUserId : null;
    },
    async deleteAccount() {},
  };
  const app = createApp({ db, storage, auth, extractor: null, tutor: null });
  const call = async (method: string, path: string, body?: unknown) => {
    const isForm = body instanceof FormData;
    const res = await app.request(path, {
      method,
      headers: { authorization: "Bearer seed", ...(isForm || body === undefined ? {} : { "content-type": "application/json" }) },
      body: isForm ? body : body === undefined ? undefined : JSON.stringify(body),
    });
    const json: any = await res.json();
    if (!res.ok) throw new Error(`${method} ${path} failed (${res.status}): ${json.error ?? "unknown"}`);
    return json;
  };

  const { course } = await call("POST", "/courses", { name: DEMO_COURSE, starter: "cs103" });
  const { skills } = await call("GET", `/courses/${course.id}`);
  const skillId = new Map<string, string>(skills.map((s: { name: string; id: string }) => [s.name, s.id]));
  const idOf = (name: string) => {
    const id = skillId.get(name);
    if (!id) throw new Error(`Seed names a skill the starter graph doesn't have: ${name}`);
    return id;
  };

  const form = new FormData();
  form.append("file", new File([await coverPdf()], "practice-set.pdf", { type: "application/pdf" }));
  form.append("title", "Made-up practice set");
  form.append("kind", "practice_exam");
  form.append("season", "fall");
  form.append("year", String(now.getUTCFullYear()));
  form.append("courseId", course.id);
  const { document } = await call("POST", "/documents", form);

  // A syllabus of five taught weeks and one still to come, and a midterm ahead.
  const week = (n: number, title: string, names: string[]) => ({
    week: n,
    startsOn: isoDay(new Date(now.getTime() - (6 - n) * 7 * DAY_MS)),
    title,
    topics: "",
    skillIds: names.map(idOf),
  });
  await call("PUT", `/courses/${course.id}/weeks`, {
    weeks: [
      week(1, "Sets and proofs", ["Set notation", "Reading definitions", "Direct proof", "Proving set relationships"]),
      week(2, "Logic", ["Propositional logic", "First-order logic", "Universal and existential claims"]),
      week(3, "Indirect proofs and induction", ["Proof by contradiction", "Proof by contrapositive", "Mathematical induction", "Pigeonhole principle"]),
      week(4, "DFAs", ["DFAs"]),
      week(5, "NFAs and regular expressions", ["NFAs", "Regular expressions"]),
      week(7, "Turing machines", ["Turing machines"]),
    ],
  });
  await call("POST", `/courses/${course.id}/exams`, {
    name: "Midterm (made-up)",
    date: isoDay(new Date(now.getTime() + 18 * DAY_MS)),
    throughWeek: 5,
  });

  const [user] = await db.select().from(users).where(eq(users.authUserId, authUserId));
  const ownerId = user!.id;
  const saved = await db
    .insert(questions)
    .values(
      DEMO_QUESTIONS.map((q, position) => ({
        ownerId,
        documentId: document.id,
        position,
        label: q.label,
        prompt: q.prompt,
        points: q.points,
        topic: q.topic,
        status: q.draft ? ("draft" as const) : ("reviewed" as const),
        answerKind: q.answerKind ?? ("none" as const),
        answerKey: q.answerKey ?? "",
      })),
    )
    .returning({ id: questions.id, label: questions.label });
  const questionId = new Map(saved.map((q) => [q.label, q.id]));
  await insertSteps(
    db,
    DEMO_QUESTIONS.map((q) => ({
      questionId: questionId.get(q.label)!,
      lines: q.steps.map((s) => ({ outline: s.outline, work: s.work ?? "", isDecoy: !!s.decoy, skillIds: (s.skills ?? []).map(idOf) })),
    })),
  );

  // Finished attempts and the evidence each checked step left, back-dated.
  const seen = new Set<string>();
  for (const h of HISTORY) {
    const q = DEMO_QUESTIONS.find((x) => x.label === h.q)!;
    const real = q.steps.filter((s) => !s.decoy);
    if (h.steps.length !== real.length) throw new Error(`History for question ${h.q} needs ${real.length} step results`);
    const startedAt = new Date(now.getTime() - h.daysAgo * DAY_MS);
    const finishedAt = new Date(startedAt.getTime() + 25 * 60 * 1000);
    const [attempt] = await db
      .insert(attempts)
      .values({
        ownerId,
        questionId: questionId.get(h.q)!,
        stage: "done",
        outlineDone: true,
        outlineRevealed: !!h.revealed,
        withDecoys: seen.has(h.q),
        confidence: h.confidence,
        createdAt: startedAt,
        updatedAt: finishedAt,
        finishedAt,
      })
      .returning({ id: attempts.id });
    seen.add(h.q);
    const rows = real.flatMap((step, stepPosition) =>
      (step.skills ?? []).map((name) => ({
        ownerId,
        attemptId: attempt!.id,
        skillId: idOf(name),
        stepPosition,
        outcome: OUTCOME[h.steps[stepPosition]!]!,
        source: "check",
        createdAt: new Date(startedAt.getTime() + (stepPosition + 1) * 5 * 60 * 1000),
      })),
    );
    if (rows.length) await db.insert(skillEvidence).values(rows);
  }

  // One question left open partway, so "pick up where you left off" shows.
  await call("POST", `/questions/${questionId.get("8")}/attempts`);

  return { courseId: course.id as string, questions: saved.length, attempts: HISTORY.length + 1 };
}

/** True if this student already has the made-up course. */
export async function hasDemo(db: Db, authUserId: string) {
  const rows = await db
    .select({ id: courses.id })
    .from(courses)
    .innerJoin(users, eq(users.id, courses.ownerId))
    .where(and(eq(users.authUserId, authUserId), eq(courses.name, DEMO_COURSE)));
  return rows.length > 0;
}

if (import.meta.main) {
  const reset = process.argv.includes("--reset");
  const localDir = join(import.meta.dir, "..", ".local");
  const db = await createLocalDb(join(localDir, "db"));
  const storage = createLocalStorage(join(localDir, "uploads"));

  if (reset) {
    const [user] = await db.select().from(users).where(eq(users.authUserId, DEV_STUDENT));
    if (user) {
      await storage.deletePrefix(`users/${user.id}/`);
      await db.delete(users).where(eq(users.id, user.id));
      console.log("Deleted the dev student's data.");
    }
  } else if (await hasDemo(db, DEV_STUDENT)) {
    console.log(`The dev student already has "${DEMO_COURSE}". Run with --reset to start over.`);
    process.exit(0);
  }

  const result = await seedDemo(db, storage, DEV_STUDENT);
  console.log(`Added "${DEMO_COURSE}" for the dev student: ${result.questions} questions, ${result.attempts} attempts.`);
  console.log("Start the app with dev sign-in (see docs/setup.md) and sign in as the dev student.");
  process.exit(0);
}
