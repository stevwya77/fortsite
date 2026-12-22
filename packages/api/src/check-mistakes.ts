import { MISTAKES, mistakesFor } from "./mistakes";
import { DEMO_QUESTIONS } from "./seed";
import { createTutor, TutorError, type SolutionStep, type Tutor } from "./tutor";

// Checks how well the real AI names the mistake in a wrong step, on made-up
// answers where the mistake is known: `bun run check:mistakes`. It uses the AI
// key in packages/api/.env and makes one call per answer, slowly, to stay under
// the free tier's per-minute limit. If the daily limit runs out, start again
// where it stopped: `bun run check:mistakes 12`. Run it after changing the
// list in mistakes.ts, the prompt in tutor.ts, or the model in ai.ts.

const PAUSE_MS = 7000;

type Question = { prompt: string; steps: (SolutionStep & { skills: string[] })[] };

const demo = (label: string): Question => {
  const q = DEMO_QUESTIONS.find((x) => x.label === label)!;
  const real = q.steps.filter((s) => !s.decoy);
  return { prompt: q.prompt, steps: real.map(({ outline, work = "", skills = [] }) => ({ outline, work, skills })) };
};

const contrapositive = demo("6");
const subsets = demo("7");
const oddSum = demo("8");

const powers: Question = {
  prompt: "Prove by induction that $2^n > n$ for every natural number $n$.",
  steps: [
    { outline: "Define $P(n)$ as the claim for a single $n$", work: "$P(n)$: $2^n > n$.", skills: ["Mathematical induction"] },
    { outline: "Check the base case", work: "$n = 0$: $2^0 = 1 > 0$.", skills: ["Mathematical induction"] },
    { outline: "State the inductive hypothesis", work: "Let $k \\in \\mathbb{N}$ and assume $2^k > k$.", skills: ["Mathematical induction"] },
    {
      outline: "Prove the next case from the hypothesis",
      work: "$2^{k+1} = 2^k + 2^k > k + 2^k \\ge k + 1$, since $2^k \\ge 1$.",
      skills: ["Mathematical induction", "Direct proof"],
    },
  ],
};

const bijection: Question = {
  prompt: "Let $f : \\mathbb{Z} \\to \\mathbb{Z}$ be $f(n) = n - 4$. Prove that $f$ is a bijection.",
  steps: [
    { outline: "Prove $f$ is injective", work: "Let $f(x_1) = f(x_2)$. Then $x_1 - 4 = x_2 - 4$, so $x_1 = x_2$.", skills: ["Functions"] },
    { outline: "Prove $f$ is surjective", work: "Let $b \\in \\mathbb{Z}$, and pick $a = b + 4$. Then $f(a) = b$.", skills: ["Functions"] },
  ],
};

const congruence: Question = {
  prompt: "Let $aRb$ mean that $a - b$ is a multiple of 5, for integers $a$ and $b$. Prove that $R$ is an equivalence relation.",
  steps: [
    { outline: "Prove $R$ is reflexive", work: "$a - a = 0 = 5 \\cdot 0$.", skills: ["Binary relations"] },
    { outline: "Prove $R$ is symmetric", work: "Let $aRb$, so $a - b = 5k$. Then $b - a = 5(-k)$.", skills: ["Binary relations"] },
    { outline: "Prove $R$ is transitive", work: "Let $a - b = 5k$ and $b - c = 5m$. Then $a - c = 5(k + m)$.", skills: ["Binary relations"] },
  ],
};

const evenProduct: Question = {
  prompt: "Prove by contradiction that for all integers $a$ and $b$, if $ab$ is even, then $a$ is even or $b$ is even.",
  steps: [
    { outline: "Write what you assume for a contradiction", work: "There are integers $a$, $b$ where $ab$ is even, and $a$ and $b$ are both odd.", skills: ["Proof by contradiction"] },
    { outline: "Multiply out $ab$ and find the contradiction", work: "$ab = (2k+1)(2m+1) = 2(2km + k + m) + 1$ is odd.", skills: ["Direct proof"] },
  ],
};

const negation: Question = {
  prompt: "Write the negation of $\\forall x \\in \\mathbb{R}.\\, \\exists y \\in \\mathbb{R}.\\, y^2 > x$, with no $\\neg$ in your answer.",
  steps: [
    { outline: "Push the negation inward through the whole statement", work: "$\\exists x \\in \\mathbb{R}.\\, \\forall y \\in \\mathbb{R}.\\, y^2 \\le x$", skills: ["First-order logic"] },
  ],
};

const distribute: Question = {
  prompt: "Prove that $A \\cup (B \\cap C) = (A \\cup B) \\cap (A \\cup C)$ for all sets $A$, $B$ and $C$.",
  steps: [
    { outline: "Write what has to be shown for the two sets to be equal", work: "Each side is a subset of the other.", skills: ["Proving set relationships", "Set notation"] },
    {
      outline: "Prove the sets are equal",
      work: "If $x \\in A$, then $x$ is in both unions; if $x \\in B \\cap C$, also both. Conversely, if $x$ is in both unions and not in $A$, then it's in $B$ and in $C$.",
      skills: ["Proving set relationships"],
    },
  ],
};

/** A student's work on one step, and the mistake in it: null when it's right, or wrong in a way that isn't on the list. */
type Case = { question: Question; step: number; text: string; mistake: string | null };

export const CASES: Case[] = [
  // Two answers for each mistake.
  { question: oddSum, step: 2, mistake: "assumes_next_case", text: "Assume P(k+1) is true, so 1 + 3 + ... + (2k+1) = (k+1)^2." },
  { question: powers, step: 3, mistake: "assumes_next_case", text: "We have 2^(k+1) > k+1. That means 2 * 2^k > k + 1, and that gives 2^k > k, which is our hypothesis, so it's true." },
  { question: oddSum, step: 0, mistake: "predicate_as_number", text: "Let P(n) = 1 + 3 + 5 + ... + (2n - 1)." },
  { question: powers, step: 0, mistake: "predicate_as_number", text: "P(n) = 2^n" },
  { question: oddSum, step: 0, mistake: "for_all_inside_predicate", text: "P(n): for all n >= 1, the sum of the first n odd numbers is n^2" },
  { question: powers, step: 0, mistake: "for_all_inside_predicate", text: "Let P(n) be the statement that 2^n > n for every natural number n." },
  { question: powers, step: 1, mistake: "base_case_too_late", text: "Base case n = 1: 2^1 = 2 and 2 > 1, so P(1) is true." },
  { question: powers, step: 1, mistake: "base_case_too_late", text: "We start at n = 2. 2^2 = 4 > 2. The base case holds." },
  { question: subsets, step: 2, mistake: "for_all_assume_or_prove", text: "Let A = {1, 2}, B = {1, 2, 3}, C = {1, 2, 3, 4}. 1 and 2 are both in C, so it holds." },
  { question: contrapositive, step: 1, mistake: "for_all_assume_or_prove", text: "Take n = 3, which is odd. 9 is odd. Also n = 5 gives 25, odd. So it works for odd numbers." },
  { question: bijection, step: 1, mistake: "proof_shape", text: "Take x1 and x2 with f(x1) = f(x2). Then x1 - 4 = x2 - 4, so x1 = x2, and f is surjective." },
  { question: congruence, step: 1, mistake: "proof_shape", text: "Let a be any integer. a - a = 0, which is a multiple of 5, so aRa. So R is symmetric." },
  { question: negation, step: 0, mistake: "quantifier_not_flipped", text: "for all x in R, there exists y in R, y^2 <= x" },
  { question: negation, step: 0, mistake: "quantifier_not_flipped", text: "$\\exists x \\in \\mathbb{R}.\\, \\exists y \\in \\mathbb{R}.\\, y^2 \\le x$" },
  { question: contrapositive, step: 0, mistake: "proves_reverse", text: "Contrapositive: if n is even, then n^2 is even." },
  { question: contrapositive, step: 1, mistake: "proves_reverse", text: "Let n be any integer and assume n^2 is odd. We'll show that n is odd." },
  { question: evenProduct, step: 0, mistake: "partial_negation", text: "Suppose that if ab is even, then a is odd and b is odd." },
  { question: evenProduct, step: 0, mistake: "partial_negation", text: "Assume there are integers a and b with ab even, and a is odd or b is odd." },
  { question: distribute, step: 0, mistake: "one_inclusion", text: "We have to show that every x in A ∪ (B ∩ C) is also in (A ∪ B) ∩ (A ∪ C)." },
  { question: distribute, step: 1, mistake: "one_inclusion", text: "Let x be in A ∪ (B ∩ C). If x is in A, it's in A ∪ B and in A ∪ C. If x is in B ∩ C, it's in B and in C, so it's in both unions too. So the two sets are equal." },
  // Right answers, some of which look like a mistake.
  { question: oddSum, step: 2, mistake: null, text: "Pick any k >= 1 and assume P(1), P(2), ..., P(k) are all true." },
  { question: oddSum, step: 1, mistake: null, text: "n = 1: the first odd number is 1 and 1^2 = 1, so P(1) is true." },
  { question: powers, step: 0, mistake: null, text: "P(n) is the statement 2^n > n. We'll show P(n) is true for all natural numbers n." },
  { question: powers, step: 3, mistake: null, text: "We want 2^(k+1) > k+1. 2^(k+1) = 2^k + 2^k > k + 2^k by the hypothesis, and 2^k >= 1, so it's more than k + 1." },
  { question: bijection, step: 0, mistake: null, text: "Take x1 ≠ x2. Then x1 - 4 ≠ x2 - 4, so f(x1) ≠ f(x2). So f is injective." },
  { question: evenProduct, step: 0, mistake: null, text: "Assume for contradiction there are integers a, b where ab is even but both a and b are odd." },
  { question: negation, step: 0, mistake: null, text: "there is an x in R so that for all y in R, y^2 <= x" },
  // Wrong, but not in a way that's on the list.
  { question: oddSum, step: 5, mistake: null, text: "k^2 + 2k + 1 = (k + 2)^2" },
  { question: congruence, step: 2, mistake: null, text: "Say aRb and bRc. a - b = 5k and b - c = 5m, so a - c = 5(k - m), a multiple of 5." },
  { question: powers, step: 3, mistake: null, text: "It follows from the hypothesis." },
];

type Outcome = "ok" | "missed" | "wrong lesson";

const MEANING: Record<Outcome, string> = {
  ok: "right mistake named, or rightly none",
  missed: "no lesson offered for a listed mistake",
  "wrong lesson": "a lesson offered that doesn't fit",
};

export function outcome(expected: string | null, named: string | null): Outcome {
  if (named === expected) return "ok";
  return named === null ? "missed" : "wrong lesson";
}

async function check(tutor: Tutor, { question, step, text }: Case) {
  const { verdict, mistake } = await tutor.checkWork({
    courseName: "CS103",
    prompt: question.prompt,
    solution: question.steps.map(({ outline, work }) => ({ outline, work })),
    stage: "solve",
    step,
    goal: "",
    givens: "",
    text,
    photo: null,
    mistakes: mistakesFor(question.steps.flatMap((s) => s.skills)),
  });
  // As in practice/grading.ts: only work that isn't right gets a lesson.
  return { verdict, named: verdict === "partly" || verdict === "incorrect" ? (mistake ?? null) : null };
}

async function main(first: number) {
  const tutor = createTutor({ anthropic: process.env.ANTHROPIC_API_KEY, gemini: process.env.GEMINI_API_KEY });
  if (!tutor) {
    console.error("No AI key found. Add GEMINI_API_KEY to packages/api/.env first.");
    process.exit(1);
  }
  const counts: Record<Outcome, number> = { ok: 0, missed: 0, "wrong lesson": 0 };
  let done = 0;
  for (const [i, c] of CASES.entries()) {
    if (i + 1 < first) continue;
    if (done) await Bun.sleep(PAUSE_MS);
    try {
      const { verdict, named } = await check(tutor, c);
      const result = outcome(c.mistake, named);
      counts[result]++;
      done++;
      console.log(`${i + 1}. ${result === "ok" ? "ok" : result.toUpperCase()}: ${c.text}`);
      console.log(`   expected ${c.mistake ?? "no lesson"}, got ${named ?? "no lesson"} (marked ${verdict})\n`);
    } catch (err) {
      if (!(err instanceof TutorError)) throw err;
      console.log(`${i + 1}. Stopped: ${err.message} To go on from here later: bun run check:mistakes ${i + 1}\n`);
      break;
    }
  }
  console.log(`${done} answers checked, ${MISTAKES.length} mistakes on the list`);
  for (const [result, n] of Object.entries(counts)) console.log(`${String(n).padStart(3)} ${result}: ${MEANING[result as Outcome]}`);
}

if (import.meta.main) await main(Number(process.argv[2] ?? 1) || 1);
