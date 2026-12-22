import { describe, expect, test } from "bun:test";
import { CASES, outcome } from "./check-mistakes";
import { MISTAKES, mistakesFor } from "./mistakes";
import { STARTER_GRAPHS } from "./starter-skills";

const keysFor = (...skills: string[]) => mistakesFor(skills).map((m) => m.key);

describe("the list of mistakes", () => {
  test("every key is different and every skill is one the CS103 starter has", () => {
    expect(new Set(MISTAKES.map((m) => m.key)).size).toBe(MISTAKES.length);
    const known = STARTER_GRAPHS["cs103"]!.skills.map((s) => s.name);
    for (const m of MISTAKES) for (const skill of m.skills) expect(known).toContain(skill);
  });

  test("each choice question has exactly one right choice, and a note on every choice", () => {
    for (const { key, lesson } of MISTAKES) {
      for (const q of [lesson.quick, lesson.guided]) {
        expect([key, q.choices.filter((c) => c.right).length]).toEqual([key, 1]);
        expect(q.choices.every((c) => c.text && c.note)).toBe(true);
      }
      expect(lesson.guided.prompt).toContain("____");
    }
  });

  test("explanations stay short: 50 to 100 words, counting each formula as one", () => {
    for (const { key, lesson } of MISTAKES) {
      for (const text of lesson.explanations) {
        const words = text.replace(/\$[^$]*\$/g, "X").split(/\s+/).filter((w) => /\w/.test(w)).length;
        expect([key, words >= 50 && words <= 100]).toEqual([key, true]);
      }
    }
  });

  test("every formula is closed, and no character came out as a code", () => {
    for (const { key, lesson } of MISTAKES) {
      const texts = [
        ...[lesson.quick, lesson.guided].flatMap((q) => [q.prompt, ...q.choices.flatMap((c) => [c.text, c.note])]),
        ...lesson.explanations,
        ...lesson.alone.map((p) => p.prompt),
      ];
      for (const text of texts) {
        expect([key, (text.match(/\$/g) ?? []).length % 2]).toEqual([key, 0]);
        expect(text).not.toMatch(/\\u[0-9a-f]{4}/i);
      }
    }
  });
});

describe("which mistakes to look for", () => {
  test("only those that fit the question's skills, however the names are written", () => {
    expect(keysFor("mathematical induction ")).toEqual([
      "assumes_next_case",
      "predicate_as_number",
      "for_all_inside_predicate",
      "base_case_too_late",
    ]);
    expect(keysFor("Set notation")).toEqual(["one_inclusion"]);
    expect(keysFor("DFAs", "Turing machines")).toEqual([]);
    expect(keysFor()).toEqual([]);
  });
});

describe("the made-up answers for checking the real AI", () => {
  test("cover every mistake twice, on questions whose skills bring that mistake up", () => {
    for (const { key } of MISTAKES) expect([key, CASES.filter((c) => c.mistake === key).length]).toEqual([key, 2]);
    for (const { question, step, mistake } of CASES) {
      expect(question.steps[step]).toBeDefined();
      if (mistake) expect(keysFor(...question.steps.flatMap((s) => s.skills))).toContain(mistake);
    }
  });

  test("tell a missed mistake from a lesson that doesn't fit", () => {
    expect(outcome("proof_shape", "proof_shape")).toBe("ok");
    expect(outcome(null, null)).toBe("ok");
    expect(outcome("proof_shape", null)).toBe("missed");
    expect(outcome("proof_shape", "one_inclusion")).toBe("wrong lesson");
    expect(outcome(null, "one_inclusion")).toBe("wrong lesson");
  });
});
