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
import { aiOn, checkKey, sameAiForAll } from "./ai/resolve";
import { createApp } from "./app";
import type { AuthProvider } from "./auth";
import type { Db } from "./db";
import { createLocalDb } from "./db/local";
import * as schema from "./db/schema";
import { DEV_STUDENT } from "./dev-auth";
import { DAY_MS, type Outcome } from "./learning/mastery";
import { isoDay } from "./learning/scheduling";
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
      { outline: "Decide what each state must remember about the $a$'s read so far", work: "Only whether the number of $a$'s read so far is even or odd.", skills: ["DFAs", "Reading definitions"] },
      { outline: "Make one state for each case and name them", work: "Two states: *even* and *odd*.", skills: ["DFAs"] },
      { outline: "Pick the start state from the count before any input", work: "No $a$'s yet, and zero is even, so *even* is the start state.", skills: ["DFAs"] },
      { outline: "Mark the accepting states using the language's condition", work: "Only *even* accepts.", skills: ["DFAs", "Set notation"] },
      { outline: "Give each state its transition on $a$", work: "Reading $a$ changes the count's parity: *even* goes to *odd* and *odd* goes to *even*.", skills: ["DFAs"] },
      { outline: "Give each state its transition on $b$", work: "Reading $b$ leaves the count alone: each state loops to itself.", skills: ["DFAs"] },
      { outline: "Trace $aab$ and $ab$ through the DFA to check it", work: "$aab$: *even*, *odd*, *even*, *even*, accepted (two $a$'s). $ab$: *even*, *odd*, *odd*, rejected (one $a$).", skills: ["DFAs"] },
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
      { outline: "Decide what each state must remember: how much of $ab$ the input just ended with", work: "The longest ending that is a start of $ab$: nothing, $a$, or all of $ab$.", skills: ["DFAs", "Reading definitions"] },
      { outline: "Make one state for each case and name them", work: "$q_0$ (nothing useful), $q_1$ (ends in $a$), $q_2$ (ends in $ab$).", skills: ["DFAs"] },
      { outline: "Pick the start state for the empty input", work: "$q_0$: the empty string ends in nothing useful.", skills: ["DFAs"] },
      { outline: "Mark the state for a finished $ab$ as accepting", work: "$q_2$ is the only accepting state.", skills: ["DFAs"] },
      { outline: "Fill in the transitions out of $q_0$", work: "On $a$ to $q_1$; on $b$ stay in $q_0$.", skills: ["DFAs"] },
      { outline: "Fill in the transitions out of $q_1$", work: "On $a$ stay in $q_1$ (the input still ends in $a$); on $b$ to $q_2$.", skills: ["DFAs"] },
      { outline: "Fill in the transitions out of $q_2$ by finding the new ending", work: "On $a$ to $q_1$; on $b$ back to $q_0$, since $abb$ ends in nothing useful.", skills: ["DFAs", "Reading definitions"] },
      { outline: "Trace $aab$ and $abb$ through the DFA to check it", work: "$aab$: $q_0, q_1, q_1, q_2$, accepted. $abb$: $q_0, q_1, q_2, q_0$, rejected.", skills: ["DFAs"] },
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
      { outline: "Describe each string as three parts around one copy of $bb$", work: "Anything, then $bb$, then anything.", skills: ["Regular expressions", "Reading definitions"] },
      { outline: "Write a regex for any single symbol", work: "$a \\cup b$", skills: ["Regular expressions", "Set notation"] },
      { outline: "Star it to match any string, including the empty one", work: "$(a \\cup b)^*$", skills: ["Regular expressions"] },
      { outline: "Concatenate the three parts in order", work: "$(a \\cup b)^* bb (a \\cup b)^*$", skills: ["Regular expressions"] },
      { outline: "Test the regex on $bb$, $abba$ and $bab$", work: "$bb$ and $abba$ match. $bab$ doesn't: its $b$'s aren't next to each other.", skills: ["Regular expressions"] },
      { outline: "Star $bb$ to allow any number of copies", decoy: true },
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
      { outline: "Restate the condition as what can come right after each $a$", work: "Right after every $a$ comes a $b$, so no string ends in $a$ or contains $aa$.", skills: ["Regular expressions", "Reading definitions"] },
      { outline: "List the blocks every such string can be cut into", work: "A lone $b$, or the pair $ab$.", skills: ["Regular expressions", "Reading definitions"] },
      { outline: "Join the blocks with a union", work: "$b \\cup ab$", skills: ["Regular expressions"] },
      { outline: "Star the union to allow any number of blocks", work: "$(b \\cup ab)^*$", skills: ["Regular expressions"] },
      { outline: "Check the empty string and strings with no $a$", work: "Both are in $L$, and the star allows them.", skills: ["Regular expressions"] },
      { outline: "Test the regex on $abab$, $bab$ and $aab$", work: "$abab$ and $bab$ match. $aab$ doesn't: its first $a$ is followed by $a$.", skills: ["Regular expressions"] },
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
      { outline: "Restate the language as a prefix, then $a$, then exactly two symbols", work: "Any string, then $a$, then two more symbols of any kind.", skills: ["NFAs", "Reading definitions"] },
      { outline: "Make a start state $s$ that loops on $a$ and $b$ to skip any prefix", work: "$s$ moves to itself on $a$ and $b$.", skills: ["NFAs"] },
      { outline: "Add a move on $a$ from $s$ to a new state that guesses the third-to-last symbol", work: "$s$ also moves to $x$ on $a$.", skills: ["NFAs"] },
      { outline: "Add a state reached from $x$ on either symbol", work: "$x$ moves to $y$ on $a$ and $b$.", skills: ["NFAs"] },
      { outline: "Add a state reached from $y$ on either symbol", work: "$y$ moves to $f$ on $a$ and $b$.", skills: ["NFAs"] },
      { outline: "Mark the last state accepting and give it no moves out", work: "$f$ accepts. With no moves out, a guess that leaves extra symbols dies.", skills: ["NFAs", "DFAs"] },
      { outline: "Trace $abb$ and $bab$ through the NFA to check it", work: "$abb$: $s, x, y, f$, accepted. $bab$: guessing its only $a$ leaves one symbol and ends in $y$, so it's rejected.", skills: ["NFAs"] },
      { outline: "Make the start state accepting so short strings pass", decoy: true },
    ],
  },
  {
    label: "6",
    topic: "Proof techniques",
    points: 12,
    prompt: "Prove that for every integer $n$, if $n^2$ is even, then $n$ is even.",
    steps: [
      { outline: "Write the contrapositive: if $n$ is odd, then $n^2$ is odd", work: "Prove: for every integer $n$, if $n$ is odd then $n^2$ is odd.", skills: ["Proof by contrapositive", "Propositional logic"] },
      { outline: "Take an arbitrary integer $n$ and assume $n$ is odd", work: "Let $n$ be any integer, and assume $n$ is odd.", skills: ["Universal and existential claims", "Proof by contrapositive"] },
      { outline: "Write $n$ as $2k + 1$ using the definition of odd", work: "$n = 2k + 1$ for some integer $k$.", skills: ["Reading definitions", "Direct proof"] },
      { outline: "Square $2k + 1$ and expand it", work: "$n^2 = (2k + 1)^2 = 4k^2 + 4k + 1$.", skills: ["Direct proof"] },
      { outline: "Factor a 2 out of the first two terms to reach the form $2m + 1$", work: "$n^2 = 2(2k^2 + 2k) + 1$, and $m = 2k^2 + 2k$ is an integer.", skills: ["Direct proof", "Reading definitions"] },
      { outline: "Conclude $n^2$ is odd, which proves the original statement", work: "$n^2$ is odd. The contrapositive is equivalent to the original, so if $n^2$ is even then $n$ is even.", skills: ["Proof by contrapositive"] },
      { outline: "Assume $n$ is even and show $n^2$ is even", decoy: true },
    ],
  },
  {
    label: "7",
    topic: "Sets",
    points: 8,
    prompt: "Prove that for all sets $A$, $B$ and $C$, if $A \\subseteq B$ and $B \\subseteq C$, then $A \\subseteq C$.",
    steps: [
      { outline: "Take arbitrary sets $A$, $B$, $C$ and assume $A \\subseteq B$ and $B \\subseteq C$", work: "Let $A$, $B$, $C$ be arbitrary sets where $A \\subseteq B$ and $B \\subseteq C$.", skills: ["Universal and existential claims"] },
      { outline: "Unfold the definition of $A \\subseteq C$ to see what to show", work: "Every element of $A$ must be an element of $C$.", skills: ["Reading definitions", "Set notation"] },
      { outline: "Take an arbitrary $x \\in A$", work: "Consider any $x \\in A$.", skills: ["Proving set relationships"] },
      { outline: "Use $A \\subseteq B$ to place $x$ in $B$", work: "Since $x \\in A$ and $A \\subseteq B$, $x \\in B$.", skills: ["Proving set relationships", "Set notation"] },
      { outline: "Use $B \\subseteq C$ to place $x$ in $C$", work: "Since $x \\in B$ and $B \\subseteq C$, $x \\in C$.", skills: ["Proving set relationships"] },
      { outline: "Conclude $A \\subseteq C$ because $x$ was arbitrary", work: "Every element of $A$ is in $C$, so $A \\subseteq C$.", skills: ["Universal and existential claims", "Proving set relationships"] },
      { outline: "Pick a specific example for $A$, $B$ and $C$", decoy: true },
    ],
  },
  {
    label: "8",
    topic: "Induction",
    points: 12,
    prompt: "Prove by induction that for every natural number $n \\ge 1$, the sum of the first $n$ odd numbers is $n^2$.",
    steps: [
      { outline: "Define $P(n)$ as the claim for a single $n$", work: "$P(n)$: $1 + 3 + \\dots + (2n - 1) = n^2$.", skills: ["Mathematical induction"] },
      { outline: "Check the base case $n = 1$", work: "The first odd number is $1$, and $1 = 1^2$.", skills: ["Mathematical induction"] },
      { outline: "Take an arbitrary $k \\ge 1$ and assume $P(k)$", work: "Assume $1 + 3 + \\dots + (2k - 1) = k^2$.", skills: ["Mathematical induction", "Universal and existential claims"] },
      { outline: "Write the sum of the first $k + 1$ odd numbers with its last term shown", work: "$1 + 3 + \\dots + (2k - 1) + (2k + 1)$.", skills: ["Mathematical induction", "Reading definitions"] },
      { outline: "Replace the first $k$ terms using the inductive hypothesis", work: "The sum is $k^2 + (2k + 1)$.", skills: ["Mathematical induction", "Direct proof"] },
      { outline: "Factor the result as a perfect square", work: "$k^2 + 2k + 1 = (k + 1)^2$.", skills: ["Direct proof"] },
      { outline: "Conclude $P(k + 1)$, then $P(n)$ for every $n \\ge 1$ by induction", work: "$P(k + 1)$ holds, so by induction $P(n)$ holds for all $n \\ge 1$.", skills: ["Mathematical induction"] },
      { outline: "Assume $P(k+1)$ and work backwards to $P(k)$", decoy: true },
    ],
  },
  {
    label: "9",
    topic: "Logic",
    points: 6,
    prompt: "Using the predicates $\\text{Person}(x)$ and $\\text{Trusts}(x, y)$, translate into first-order logic: *every person trusts at least one person other than themselves.*",
    steps: [
      { outline: "Name the variables: one person who trusts and one who is trusted", work: "$x$ trusts, $y$ is trusted.", skills: ["First-order logic", "Reading definitions"] },
      { outline: "Quantify over every $x$ with $\\forall$, restricted to people with $\\to$", work: "$\\forall x. (\\text{Person}(x) \\to \\dots)$", skills: ["First-order logic"] },
      { outline: "Inside, introduce $y$ with $\\exists$, restricted to people with $\\land$", work: "$\\exists y. (\\text{Person}(y) \\land \\dots)$", skills: ["First-order logic", "Propositional logic"] },
      { outline: "Add a condition that rules out $y$ being $x$", work: "$y \\ne x$", skills: ["First-order logic"] },
      { outline: "Add the $\\text{Trusts}$ atom with its arguments in the right order", work: "$\\text{Trusts}(x, y)$: $x$ is the one who trusts.", skills: ["First-order logic", "Reading definitions"] },
      { outline: "Assemble the formula and check every variable is bound", work: "$\\forall x. (\\text{Person}(x) \\to \\exists y. (\\text{Person}(y) \\land y \\ne x \\land \\text{Trusts}(x, y)))$", skills: ["First-order logic"] },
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
      { outline: "State the generalized pigeonhole principle for $n$ pigeons in $k$ holes", work: "Some hole holds at least $\\lceil n / k \\rceil$ pigeons.", skills: ["Pigeonhole principle", "Reading definitions"] },
      { outline: "Put in 9 socks and 3 colors and work out the bound", work: "$\\lceil 9 / 3 \\rceil = 3$.", skills: ["Pigeonhole principle"] },
      { outline: "Conclude that some color has at least 3 socks", work: "At least 3 socks share a color.", skills: ["Pigeonhole principle"] },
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
  { q: "1", daysAgo: 24, steps: "cpccccc", confidence: 2 },
  { q: "7", daysAgo: 23, steps: "cccccc", confidence: 3 },
  { q: "1", daysAgo: 20, steps: "ccccccc", confidence: 3 },
  { q: "6", daysAgo: 19, steps: "iccccc", confidence: 3, revealed: true },
  { q: "3", daysAgo: 17, steps: "ccicc", confidence: 2 },
  { q: "2", daysAgo: 15, steps: "ccccpcpc", confidence: 2 },
  { q: "7", daysAgo: 14, steps: "cccccc", confidence: 4 },
  { q: "9", daysAgo: 12, steps: "ccpcpc", confidence: 3 },
  { q: "2", daysAgo: 10, steps: "cccccccc", confidence: 4 },
  { q: "4", daysAgo: 9, steps: "ipicpi", confidence: 3 },
  { q: "5", daysAgo: 8, steps: "cciiici", confidence: 1 },
  { q: "6", daysAgo: 7, steps: "pccccc", confidence: 2 },
  { q: "1", daysAgo: 5, steps: "ccccccc", confidence: 4 },
  { q: "3", daysAgo: 4, steps: "ccccc", confidence: 3 },
  { q: "4", daysAgo: 2, steps: "ccpccc", confidence: 2 },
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
  const app = createApp({ db, storage, auth, resolveAi: sameAiForAll(aiOn(null)), aiKeys: { vault: null, checkKey, serverProvider: null } });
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
