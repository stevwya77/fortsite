import { DAY_MS } from "./mastery";

/**
 * Notation symbols, found in a question's text by plain pattern matching (no
 * AI). During unpack the student can define each one in their own words, then
 * compare with the meaning here and mark whether theirs matched. Questions are
 * stored with LaTeX math, so each symbol is matched by its LaTeX commands and
 * by its Unicode character, in case the text has either.
 *
 * Only standard notation is listed. Letters a question defines for itself
 * (L, M, f) belong with the givens, not here.
 */
export type NotationSymbol = { key: string; glyph: string; meaning: string };

// `latex`: command names without the backslash. `mathbb`: a blackboard-bold letter, as \mathbb{N} or \mathbb N.
type Entry = NotationSymbol & { latex: string[]; unicode: string[]; mathbb?: string };

// A LaTeX command matches only as a whole word, so \in doesn't match \infty.
const SYMBOLS: Entry[] = [
  { key: "forall", glyph: "∀", latex: ["forall"], unicode: ["∀"], meaning: "For all: the statement after it holds for every object in the domain." },
  { key: "exists", glyph: "∃", latex: ["exists"], unicode: ["∃"], meaning: "There exists: the statement after it holds for at least one object." },
  { key: "not", glyph: "¬", latex: ["neg", "lnot"], unicode: ["¬"], meaning: "Not: true exactly when the statement after it is false." },
  { key: "and", glyph: "∧", latex: ["land", "wedge"], unicode: ["∧"], meaning: "And: true when both sides are true." },
  { key: "or", glyph: "∨", latex: ["lor", "vee"], unicode: ["∨"], meaning: "Or (inclusive): true when at least one side is true." },
  { key: "implies", glyph: "→", latex: ["to", "rightarrow", "implies", "Rightarrow"], unicode: ["→", "⇒"], meaning: "Implies: false only when the left side is true and the right side is false. In f : A → B it means f maps elements of A to elements of B." },
  { key: "iff", glyph: "↔", latex: ["leftrightarrow", "iff", "Leftrightarrow"], unicode: ["↔", "⇔"], meaning: "If and only if: true when both sides have the same truth value." },
  { key: "top", glyph: "⊤", latex: ["top"], unicode: ["⊤"], meaning: "True: the statement that is always true." },
  { key: "bot", glyph: "⊥", latex: ["bot"], unicode: ["⊥"], meaning: "False: the statement that is always false." },
  { key: "in", glyph: "∈", latex: ["in"], unicode: ["∈"], meaning: "Is an element of: x ∈ S means x is one of the members of the set S." },
  { key: "notin", glyph: "∉", latex: ["notin"], unicode: ["∉"], meaning: "Is not an element of: x ∉ S means x is not a member of S." },
  { key: "subseteq", glyph: "⊆", latex: ["subseteq"], unicode: ["⊆"], meaning: "Is a subset of: A ⊆ B means every element of A is also an element of B." },
  { key: "subset", glyph: "⊊", latex: ["subset", "subsetneq"], unicode: ["⊂", "⊊"], meaning: "Is a strict subset of: A ⊊ B means A ⊆ B and A ≠ B." },
  { key: "cup", glyph: "∪", latex: ["cup"], unicode: ["∪"], meaning: "Union: A ∪ B is the set of elements in A, in B, or in both." },
  { key: "cap", glyph: "∩", latex: ["cap"], unicode: ["∩"], meaning: "Intersection: A ∩ B is the set of elements in both A and B." },
  { key: "setminus", glyph: "∖", latex: ["setminus"], unicode: ["∖"], meaning: "Set difference: A ∖ B is the set of elements in A that are not in B." },
  { key: "emptyset", glyph: "∅", latex: ["emptyset", "varnothing"], unicode: ["∅"], meaning: "The empty set: the set with no elements." },
  { key: "powerset", glyph: "℘", latex: ["wp"], unicode: ["℘"], meaning: "Power set: ℘(S) is the set of all subsets of S." },
  { key: "times", glyph: "×", latex: ["times"], unicode: ["×"], meaning: "Cartesian product: A × B is the set of all ordered pairs (a, b) with a ∈ A and b ∈ B." },
  { key: "circ", glyph: "∘", latex: ["circ"], unicode: ["∘"], meaning: "Composition: (g ∘ f)(x) = g(f(x)), so f is applied first." },
  { key: "naturals", glyph: "ℕ", latex: [], mathbb: "N", unicode: ["ℕ"], meaning: "The natural numbers: 0, 1, 2, 3, … (CS103 includes 0)." },
  { key: "integers", glyph: "ℤ", latex: [], mathbb: "Z", unicode: ["ℤ"], meaning: "The integers: …, −2, −1, 0, 1, 2, …" },
  { key: "reals", glyph: "ℝ", latex: [], mathbb: "R", unicode: ["ℝ"], meaning: "The real numbers." },
  { key: "aleph0", glyph: "ℵ₀", latex: ["aleph"], unicode: ["ℵ"], meaning: "Aleph-zero: the cardinality of ℕ, the size of every countably infinite set." },
  { key: "sigma", glyph: "Σ", latex: ["Sigma"], unicode: ["Σ"], meaning: "The alphabet: the finite set of characters strings are made from." },
  { key: "delta", glyph: "δ", latex: ["delta"], unicode: ["δ"], meaning: "The transition function: δ(q, a) is where the machine goes from state q on reading a." },
  { key: "epsilon", glyph: "ε", latex: ["varepsilon", "epsilon"], unicode: ["ε"], meaning: "The empty string: the string with no characters." },
  { key: "equiv", glyph: "≡", latex: ["equiv"], unicode: ["≡"], meaning: "Equivalent: both sides always have the same truth value, or (with mod) leave the same remainder." },
  { key: "reduces", glyph: "≤ₚ", latex: ["le_p", "leq_p", "le_{p}", "leq_{p}", "le_P", "leq_P"], unicode: ["≤ₚ"], meaning: "Polynomial-time reduces to: A ≤ₚ B means A can be solved in polynomial time using a solver for B." },
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** One pattern per symbol: any of its LaTeX commands (as a whole word) or Unicode characters. */
const PATTERNS = SYMBOLS.map((s) => {
  const parts = [
    ...s.latex.map((cmd) => `\\\\${escape(cmd)}(?![a-zA-Z])`),
    ...(s.mathbb ? [`\\\\mathbb\\s*(?:\\{\\s*${s.mathbb}\\s*\\}|${s.mathbb}(?![a-zA-Z]))`] : []),
    ...s.unicode.map(escape),
  ];
  return { symbol: s, re: new RegExp(parts.join("|")) };
});

const BY_KEY = new Map(SYMBOLS.map((s) => [s.key, s]));

/** The listed symbol with this key, without its patterns, or null. */
export function notationSymbol(key: string): NotationSymbol | null {
  const s = BY_KEY.get(key);
  return s ? { key: s.key, glyph: s.glyph, meaning: s.meaning } : null;
}

/** The notation symbols in a question's text, in the order they first appear. */
export function findSymbols(text: string): NotationSymbol[] {
  // \not\in is ∉, not ¬ and ∈.
  const t = text.replace(/\\not\s*\\in(?![a-zA-Z])/g, "∉");
  return PATTERNS.map(({ symbol, re }) => ({ symbol, at: t.search(re) }))
    .filter((m) => m.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map(({ symbol: s }) => ({ key: s.key, glyph: s.glyph, meaning: s.meaning }));
}

/** Right twice in a row means the student knows a symbol... */
const KNOWN_AFTER = 2;
/** ...until this long after the last time, when it's asked again as a review. */
const REVIEW_AFTER_DAYS = 30;

/**
 * Whether a student knows a symbol well enough to hide it: their last two
 * self-marks were both matches and the latest is under a month old.
 * `marks` are the student's self-marks for one symbol, newest first.
 */
export function knowsSymbol(marks: { matched: boolean; at: Date }[], now: Date): boolean {
  const recent = marks.slice(0, KNOWN_AFTER);
  return (
    recent.length === KNOWN_AFTER &&
    recent.every((m) => m.matched) &&
    now.getTime() - recent[0]!.at.getTime() < REVIEW_AFTER_DAYS * DAY_MS
  );
}
