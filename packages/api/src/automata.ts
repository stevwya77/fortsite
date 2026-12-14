/**
 * Exact answer checks for DFAs, NFAs and regular expressions, with no AI.
 *
 * Two answers are equivalent when they accept exactly the same strings. If
 * they differ, the check finds the shortest string they disagree on, which
 * the student can trace by hand. That's a counterexample, not the answer.
 *
 * Automata are written as text, one fact per line:
 *
 *   alphabet: a b        (optional for students; the answer key's is used)
 *   start: q0
 *   accept: q1 q2
 *   q0 a -> q1
 *   q0 b -> q0
 *   q1 a, b -> q1        (several symbols at once)
 *   q1 ε -> q2           (NFAs only; "eps" works too)
 *
 * Regexes use CS103's syntax: ∪ or | for union, * + ? after a part, ( ),
 * ε for the empty string, Ø for the empty language and Σ for any symbol.
 * Spaces are ignored.
 */

export type AnswerKind = "dfa" | "nfa" | "regex";

/** An NFA. Symbol "" is an ε-move. A DFA is an NFA with one move per symbol. */
type Machine = {
  start: number;
  accept: Set<number>;
  /** moves[state] maps a symbol to the states it can move to. */
  moves: Map<string, number[]>[];
};

export type CheckResult =
  | { result: "equivalent" }
  | {
      result: "different";
      /** The shortest string the two answers disagree on ("" is the empty string). */
      example: string;
      /** True if the student's answer accepts the example and the key doesn't. */
      studentAccepts: boolean;
    }
  | { result: "invalid"; error: string };

/** Thrown with a message that's safe and useful to show the student. */
export class AnswerFormatError extends Error {}

const EPSILON_WORDS = new Set(["ε", "eps", "epsilon", "λ"]);

/** Compares a student's answer with the answer key. */
export function checkAnswer(kind: AnswerKind, key: string, student: string): CheckResult {
  let keyed: { machine: Machine; alphabet: string[] };
  try {
    keyed = parseAnswer(kind, key, null);
  } catch (err) {
    if (err instanceof AnswerFormatError) {
      return { result: "invalid", error: `The answer key can't be read: ${err.message}` };
    }
    throw err;
  }
  try {
    const mine = parseAnswer(kind, student, keyed.alphabet);
    return compare(keyed.machine, mine.machine, keyed.alphabet);
  } catch (err) {
    if (err instanceof AnswerFormatError) return { result: "invalid", error: err.message };
    throw err;
  }
}

/** Checks that an answer key can be read, returning an error message if not. */
export function answerKeyError(kind: AnswerKind, key: string): string | null {
  try {
    parseAnswer(kind, key, null);
    return null;
  } catch (err) {
    if (err instanceof AnswerFormatError) return err.message;
    throw err;
  }
}

/**
 * Reads an answer. With `alphabet` null this is the answer key, which sets
 * the alphabet; a student's answer must stay within the key's alphabet.
 */
function parseAnswer(kind: AnswerKind, text: string, alphabet: string[] | null) {
  if (!text.trim()) throw new AnswerFormatError("The answer is empty.");
  return kind === "regex" ? parseRegexAnswer(text, alphabet) : parseAutomaton(text, kind, alphabet);
}

// ---------------------------------------------------------------------------
// Automata

function parseAutomaton(text: string, kind: "dfa" | "nfa", fixedAlphabet: string[] | null) {
  const ids = new Map<string, number>();
  const names: string[] = [];
  const id = (name: string) => {
    let n = ids.get(name);
    if (n === undefined) {
      n = names.length;
      ids.set(name, n);
      names.push(name);
    }
    return n;
  };
  let start: number | null = null;
  const accept = new Set<number>();
  let declared: string[] | null = null;
  const edges: { from: number; symbol: string; to: number; line: number }[] = [];

  for (const [i, raw] of text.split("\n").entries()) {
    const line = raw.replace(/#.*$/, "").replace(/->|→/g, " -> ").trim();
    if (!line) continue;
    const lineNo = i + 1;
    const header = line.includes("->")
      ? null
      : /^(alphabet|start|accept|accepting|final|states)(?:\s*:\s*|\s+)(.*)$/i.exec(line);
    if (header) {
      const word = header[1]!.toLowerCase();
      const items = splitList(header[2]!);
      if (word === "alphabet") declared = items;
      else if (word === "start") {
        if (items.length !== 1) throw new AnswerFormatError(`Line ${lineNo}: name exactly one start state.`);
        start = id(items[0]!);
      } else if (word === "states") items.forEach(id);
      else items.forEach((s) => accept.add(id(s)));
      continue;
    }
    // "from symbols -> to", where symbols may be a comma-separated list.
    const move = /^(\S+)\s+(.+?)\s+(?:->\s+)?(\S+)$/.exec(line);
    if (!move) {
      throw new AnswerFormatError(`Line ${lineNo} isn't a move. Write moves like "q0 a -> q1".`);
    }
    const from = id(move[1]!);
    const to = id(move[3]!);
    const symbols = splitList(move[2]!);
    if (!symbols.length) throw new AnswerFormatError(`Line ${lineNo} has no symbol.`);
    for (const s of symbols) {
      const symbol = EPSILON_WORDS.has(s.toLowerCase()) ? "" : s;
      if (symbol === "" && kind === "dfa") {
        throw new AnswerFormatError(`Line ${lineNo}: a DFA can't have ε-moves.`);
      }
      edges.push({ from, symbol, to, line: lineNo });
    }
  }

  if (start === null) throw new AnswerFormatError('Name the start state, like "start: q0".');
  const used = [...new Set(edges.map((e) => e.symbol).filter((s) => s !== ""))].sort();
  const alphabet = fixedAlphabet ?? (declared ? [...new Set(declared)].sort() : used);
  if (!alphabet.length) throw new AnswerFormatError('Give the alphabet, like "alphabet: a b".');
  const outside = used.filter((s) => !alphabet.includes(s));
  if (outside.length) {
    throw new AnswerFormatError(
      `"${outside[0]}" isn't in the alphabet {${alphabet.join(", ")}}.`,
    );
  }

  const moves = names.map(() => new Map<string, number[]>());
  for (const e of edges) {
    const list = moves[e.from]!.get(e.symbol) ?? [];
    if (!list.includes(e.to)) list.push(e.to);
    moves[e.from]!.set(e.symbol, list);
  }

  if (kind === "dfa") {
    for (const [state, map] of moves.entries()) {
      for (const symbol of alphabet) {
        const targets = map.get(symbol) ?? [];
        if (targets.length === 0) {
          throw new AnswerFormatError(
            `Not a DFA yet: state ${names[state]} has no move on "${symbol}". Every state needs exactly one move per symbol.`,
          );
        }
        if (targets.length > 1) {
          throw new AnswerFormatError(
            `Not a DFA: state ${names[state]} has ${targets.length} moves on "${symbol}". A DFA has exactly one.`,
          );
        }
      }
    }
  }
  return { machine: { start, accept, moves } satisfies Machine, alphabet };
}

const splitList = (s: string) =>
  s
    .split(/[\s,{}]+/)
    .map((x) => x.trim())
    .filter(Boolean);

// ---------------------------------------------------------------------------
// Regular expressions, turned into an NFA (Thompson's construction).

type Fragment = { start: number; end: number };

function parseRegexAnswer(text: string, fixedAlphabet: string[] | null) {
  let alphabet = fixedAlphabet;
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const header = lines.length ? /^alphabet\s*:?\s*(.*)$/i.exec(lines[0]!) : null;
  if (header) {
    if (!fixedAlphabet) alphabet = [...new Set(splitList(header[1]!))].sort();
    lines.shift();
  }
  if (lines.length !== 1) throw new AnswerFormatError("Write the regex on one line.");
  const source = [...lines[0]!.replace(/\s+/g, "")];
  if (!source.length) throw new AnswerFormatError("The regex is empty.");
  const symbolsUsed = source.filter((ch) => !"()|∪*+?εØ∅Σ".includes(ch));
  alphabet ??= [...new Set(symbolsUsed)].sort();
  if (!alphabet.length) throw new AnswerFormatError('Give the alphabet, like "alphabet: a b".');
  const sigma = alphabet;

  const moves: Map<string, number[]>[] = [];
  const state = () => (moves.push(new Map()), moves.length - 1);
  const link = (from: number, symbol: string, to: number) => {
    const list = moves[from]!.get(symbol) ?? [];
    list.push(to);
    moves[from]!.set(symbol, list);
  };
  const single = (symbols: string[]): Fragment => {
    const start = state();
    const end = state();
    for (const s of symbols) link(start, s, end);
    return { start, end };
  };

  let pos = 0;
  const peek = () => source[pos];
  const fail = (what: string): never => {
    throw new AnswerFormatError(`${what} at position ${pos + 1} of the regex.`);
  };

  const union = (): Fragment => {
    let left = concat();
    while (peek() === "|" || peek() === "∪") {
      pos++;
      const right = concat();
      const start = state();
      const end = state();
      link(start, "", left.start);
      link(start, "", right.start);
      link(left.end, "", end);
      link(right.end, "", end);
      left = { start, end };
    }
    return left;
  };

  const concat = (): Fragment => {
    const parts: Fragment[] = [];
    while (pos < source.length && peek() !== ")" && peek() !== "|" && peek() !== "∪") parts.push(postfix());
    if (!parts.length) fail("Something is missing");
    return parts.reduce((a, b) => (link(a.end, "", b.start), { start: a.start, end: b.end }));
  };

  const postfix = (): Fragment => {
    let frag = atom();
    while (peek() === "*" || peek() === "+" || peek() === "?") {
      const op = source[pos++];
      const start = state();
      const end = state();
      link(start, "", frag.start);
      link(frag.end, "", end);
      if (op !== "+") link(start, "", end); // * and ? allow zero copies
      if (op !== "?") link(frag.end, "", frag.start); // * and + allow repeats
      frag = { start, end };
    }
    return frag;
  };

  const atom = (): Fragment => {
    const ch = peek();
    if (ch === undefined) return fail("The regex ends too early");
    pos++;
    if (ch === "(") {
      if (peek() === ")") {
        pos++;
        return single([""]); // () is ε
      }
      const inner = union();
      if (peek() !== ")") fail("A closing parenthesis is missing");
      pos++;
      return inner;
    }
    if (ch === "ε") return single([""]);
    if (ch === "Ø" || ch === "∅") return single([]);
    if (ch === "Σ") return single(sigma);
    if ("*+?)|∪".includes(ch)) return fail(`"${ch}" is in an unexpected place`);
    if (!sigma.includes(ch)) {
      throw new AnswerFormatError(`"${ch}" isn't in the alphabet {${sigma.join(", ")}}.`);
    }
    return single([ch]);
  };

  const frag = union();
  if (pos < source.length) fail(`"${source[pos]}" is in an unexpected place`);
  return { machine: { start: frag.start, accept: new Set([frag.end]), moves } satisfies Machine, alphabet };
}

// ---------------------------------------------------------------------------
// Equivalence: run both machines side by side on every string, shortest
// first (breadth-first search over pairs of state sets).

/** Stops runaway searches on huge machines. Real exam answers are far smaller. */
const MAX_PAIRS = 200_000;

function closure(m: Machine, states: Iterable<number>) {
  const seen = new Set<number>(states);
  const stack = [...seen];
  while (stack.length) {
    const s = stack.pop()!;
    for (const t of m.moves[s]?.get("") ?? []) {
      if (!seen.has(t)) {
        seen.add(t);
        stack.push(t);
      }
    }
  }
  return [...seen].sort((a, b) => a - b);
}

function step(m: Machine, states: number[], symbol: string) {
  const next = new Set<number>();
  for (const s of states) for (const t of m.moves[s]?.get(symbol) ?? []) next.add(t);
  return closure(m, next);
}

const accepts = (m: Machine, states: number[]) => states.some((s) => m.accept.has(s));

function compare(key: Machine, student: Machine, alphabet: string[]): CheckResult {
  const startPair = [closure(key, [key.start]), closure(student, [student.start])] as const;
  const keyOf = (a: number[], b: number[]) => `${a.join(",")}|${b.join(",")}`;
  const seen = new Set([keyOf(...startPair)]);
  const queue: { a: number[]; b: number[]; path: string[] }[] = [{ a: startPair[0], b: startPair[1], path: [] }];
  for (let i = 0; i < queue.length; i++) {
    const { a, b, path } = queue[i]!;
    const keyAccepts = accepts(key, a);
    const studentAccepts = accepts(student, b);
    if (keyAccepts !== studentAccepts) return { result: "different", example: path.join(""), studentAccepts };
    for (const symbol of alphabet) {
      const na = step(key, a, symbol);
      const nb = step(student, b, symbol);
      const k = keyOf(na, nb);
      if (seen.has(k)) continue;
      if (seen.size >= MAX_PAIRS) {
        return { result: "invalid", error: "This answer is too large to check exactly." };
      }
      seen.add(k);
      queue.push({ a: na, b: nb, path: [...path, symbol] });
    }
  }
  return { result: "equivalent" };
}

/** Explains a result in one or two sentences for the student. */
export function describeCheck(result: CheckResult): string {
  if (result.result === "equivalent") return "Exactly right: your answer accepts the same strings as the answer key.";
  if (result.result === "invalid") return result.error;
  const shown = result.example === "" ? "the empty string ε" : `"${result.example}"`;
  return result.studentAccepts
    ? `Not quite: your answer accepts ${shown}, which it shouldn't. Trace that string through your answer to see why.`
    : `Not quite: your answer rejects ${shown}, which it should accept. Trace that string through your answer to see why.`;
}
