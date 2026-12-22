import { describe, expect, test } from "bun:test";
import { DAY_MS } from "./learning/mastery";
import { findSymbols, knowsSymbol } from "./symbols";

const keys = (text: string) => findSymbols(text).map((s) => s.key);

describe("finding notation symbols", () => {
  test("finds LaTeX commands and Unicode, in the order they first appear, once each", () => {
    expect(keys("Prove that for all sets $A, B$, if $A \\subseteq B$ then $\\wp(A) \\subseteq \\wp(B)$.")).toEqual([
      "subseteq",
      "powerset",
    ]);
    expect(keys("∀x ∈ S. ∃y ∈ T. x ⊆ y")).toEqual(["forall", "in", "exists", "subseteq"]);
    expect(keys("$L = \\{ w \\in \\Sigma^* \\mid w \\text{ is } \\varepsilon \\}$")).toEqual(["in", "sigma", "epsilon"]);
  });

  test("matches a command only as a whole word", () => {
    expect(keys("$\\infty$, $\\int_0^1 x\\,dx$, $\\inf S$")).toEqual([]);
    expect(keys("$\\top$")).toEqual(["top"]);
    expect(keys("$\\subseteq$")).toEqual(["subseteq"]);
    expect(keys("$x \\notin S$ and $y \\not\\in T$")).toEqual(["notin"]);
  });

  test("reads blackboard-bold sets with or without braces", () => {
    expect(keys("$n \\in \\mathbb{N}$ and $k \\in \\mathbb Z$ and $\\mathbb{ R }$")).toEqual(["in", "naturals", "integers", "reals"]);
    expect(keys("$\\mathbb{NP}$")).toEqual([]);
  });

  test("plain text and letters a question defines itself aren't symbols", () => {
    expect(keys("Prove that if $n^2$ is even, then $n$ is even.")).toEqual([]);
    expect(keys("Let $L$ be a language and $M$ a DFA.")).toEqual([]);
  });
});

describe("knowing a symbol", () => {
  const now = new Date("2026-12-20T12:00:00Z");
  const ago = (days: number) => new Date(now.getTime() - days * DAY_MS);

  test("right twice in a row hides it", () => {
    expect(knowsSymbol([], now)).toBe(false);
    expect(knowsSymbol([{ matched: true, at: ago(1) }], now)).toBe(false);
    expect(knowsSymbol([{ matched: true, at: ago(1) }, { matched: true, at: ago(3) }], now)).toBe(true);
    // The newest miss counts, however many matches came before.
    expect(
      knowsSymbol([{ matched: false, at: ago(1) }, { matched: true, at: ago(3) }, { matched: true, at: ago(4) }], now),
    ).toBe(false);
  });

  test("comes back for review a month after the last time", () => {
    expect(knowsSymbol([{ matched: true, at: ago(29) }, { matched: true, at: ago(40) }], now)).toBe(true);
    expect(knowsSymbol([{ matched: true, at: ago(31) }, { matched: true, at: ago(40) }], now)).toBe(false);
  });
});
