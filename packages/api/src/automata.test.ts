import { describe, expect, test } from "bun:test";
import { answerKeyError, checkAnswer, describeCheck } from "./automata";

// Strings over {a, b} with an even number of a's.
const evenAs = `
alphabet: a b
start: even
accept: even
even a -> odd
even b -> even
odd a -> even
odd b -> odd
`;

describe("DFAs", () => {
  test("a renamed but identical DFA is equivalent", () => {
    const student = "start: s\naccept: s\ns a -> t\ns b -> s\nt a -> s\nt b -> t";
    expect(checkAnswer("dfa", evenAs, student)).toEqual({ result: "equivalent" });
  });

  test("a bigger DFA for the same language is equivalent", () => {
    // Four states that also track b parity, which doesn't matter.
    const student = `start: 00
accept: 00 01
00 a -> 10
00 b -> 01
01 a -> 11
01 b -> 00
10 a -> 00
10 b -> 11
11 a -> 01
11 b -> 10`;
    expect(checkAnswer("dfa", evenAs, student).result).toBe("equivalent");
  });

  test("a wrong DFA gets the shortest counterexample", () => {
    // Accepts an odd number of a's instead.
    const student = "start: e\naccept: o\ne a -> o\ne b -> e\no a -> e\no b -> o";
    const result = checkAnswer("dfa", evenAs, student);
    expect(result).toEqual({ result: "different", example: "", studentAccepts: false });
    expect(describeCheck(result)).toContain("empty string");
  });

  test("a counterexample a few symbols long", () => {
    // Accepts strings with an even number of a's, but rejects anything containing "bb".
    const student = `start: e
accept: e eb
e a -> o
e b -> eb
eb a -> o
eb b -> dead
o a -> e
o b -> ob
ob a -> e
ob b -> dead
dead a, b -> dead`;
    const result = checkAnswer("dfa", evenAs, student);
    expect(result).toEqual({ result: "different", example: "bb", studentAccepts: false });
  });

  test("a DFA missing a move is not a DFA", () => {
    const result = checkAnswer("dfa", evenAs, "start: s\naccept: s\ns a -> t\ns b -> s\nt a -> s");
    expect(result.result).toBe("invalid");
    expect(describeCheck(result)).toContain('no move on "b"');
  });

  test("a DFA can't use ε or symbols outside the alphabet", () => {
    expect(checkAnswer("dfa", evenAs, "start: s\ns ε -> s").result).toBe("invalid");
    const result = checkAnswer("dfa", evenAs, "start: s\naccept: s\ns a, b, c -> s");
    expect(describeCheck(result)).toContain('"c" isn\'t in the alphabet');
  });

  test("arrows are optional, and → works", () => {
    const student = "start s\naccept s\ns a t\ns b→s\nt a->s\nt b t";
    expect(checkAnswer("dfa", evenAs, student).result).toBe("equivalent");
  });

  test("a state may be called start", () => {
    const student = "start: start\naccept: start\nstart a -> t\nstart b -> start\nt a -> start\nt b -> t";
    expect(checkAnswer("dfa", evenAs, student).result).toBe("equivalent");
  });
});

describe("NFAs", () => {
  // Strings over {a, b} that end in "ab".
  const endsInAb = "alphabet: a b\nstart: q0\naccept: q2\nq0 a, b -> q0\nq0 a -> q1\nq1 b -> q2";

  test("an NFA with ε-moves matches an equivalent NFA", () => {
    const student = "start: p\naccept: r\np a b -> p\np ε -> x\nx a -> y\ny b -> r";
    expect(checkAnswer("nfa", endsInAb, student).result).toBe("equivalent");
  });

  test("a wrong NFA gets a counterexample", () => {
    const student = "start: p\naccept: r\np a b -> p\np b -> y\ny a -> r"; // ends in "ba"
    expect(checkAnswer("nfa", endsInAb, student)).toEqual({ result: "different", example: "ab", studentAccepts: false });
  });
});

describe("regexes", () => {
  const key = "alphabet: a b\n(a ∪ b)*ab";

  test("equivalent regexes match", () => {
    expect(checkAnswer("regex", key, "Σ*ab").result).toBe("equivalent");
    expect(checkAnswer("regex", key, "(a|b)*a b").result).toBe("equivalent");
    expect(checkAnswer("regex", key, "b*a(a ∪ bb*a)*b").result).toBe("equivalent");
  });

  test("a wrong regex gets a counterexample", () => {
    expect(checkAnswer("regex", key, "Σ*b")).toEqual({ result: "different", example: "b", studentAccepts: true });
    expect(checkAnswer("regex", key, "a+b")).toEqual({ result: "different", example: "bab", studentAccepts: false });
  });

  test("ε, Ø, ? and + work", () => {
    expect(checkAnswer("regex", "alphabet: a\na*", "ε ∪ a+").result).toBe("equivalent");
    expect(checkAnswer("regex", "alphabet: a\na?", "(ε|a)").result).toBe("equivalent");
    expect(checkAnswer("regex", "alphabet: a\nØ", "aØ").result).toBe("equivalent");
    expect(checkAnswer("regex", "alphabet: a\nØ*", "()").result).toBe("equivalent");
  });

  test("broken regexes explain the problem", () => {
    expect(describeCheck(checkAnswer("regex", key, "(ab"))).toContain("closing parenthesis");
    expect(describeCheck(checkAnswer("regex", key, "a**|"))).toContain("missing");
    expect(describeCheck(checkAnswer("regex", key, "abc"))).toContain('"c" isn\'t in the alphabet');
  });
});

describe("answer keys", () => {
  test("a broken key is reported as the key's problem", () => {
    expect(answerKeyError("dfa", "q0 a -> q1")).toContain("start state");
    expect(answerKeyError("regex", key())).toBeNull();
    expect(checkAnswer("dfa", "nonsense", evenAs).result).toBe("invalid");
  });
});

const key = () => "alphabet: 0 1\n(0 ∪ 1)*1";
