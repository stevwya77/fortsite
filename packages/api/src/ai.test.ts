import { describe, expect, test } from "bun:test";
import { AiError, createAi, type Ask, type AskRequest } from "./ai";
import { ExtractionError, extractorOn } from "./extract";
import { TutorError, tutorOn } from "./tutor";

/** An Ask that records each request and then fails or answers as told. */
function fakeAsk(result: AiError | unknown) {
  const requests: AskRequest<any>[] = [];
  const ask = (async (request: AskRequest<any>) => {
    requests.push(request);
    if (result instanceof AiError) throw result;
    return result;
  }) as Ask;
  return { ask, requests };
}

const file = { bytes: new Uint8Array([1, 2, 3]), contentType: "application/pdf" };
const extractInput = { file, kind: "exam", courseName: "CS103", existingSkills: [] };

describe("choosing the AI", () => {
  test("returns nothing without a key", () => {
    const options = { label: "Test", timeoutMs: 1000 };
    expect(createAi({}, options)).toBeNull();
    expect(createAi({ anthropic: " ", gemini: "" }, options)).toBeNull();
    expect(createAi({ gemini: "g-key" }, options)).not.toBeNull();
    expect(createAi({ anthropic: "a-key" }, options)).not.toBeNull();
  });
});

describe("extractor on the shared AI call", () => {
  test("sends the file and instructions, and returns the parsed exam", async () => {
    const exam = { questions: [], newSkills: [] };
    const { ask, requests } = fakeAsk(exam);
    const saved: unknown[] = [];
    await extractorOn(ask).extract(extractInput, async (part) => void saved.push(part));
    expect(saved).toEqual([exam]);
    expect(requests[0]!.parts[0]).toEqual({ file });
    expect(requests[0]!.effort).toBe("high");
  });

  test("rejects file types the AI can't read without calling it", async () => {
    const { ask, requests } = fakeAsk({});
    const heic = { ...extractInput, file: { ...file, contentType: "image/heic" } };
    await expect(extractorOn(ask).extract(heic, async () => {})).rejects.toThrow(ExtractionError);
    expect(requests).toHaveLength(0);
  });

  test("words each failure for the student", async () => {
    const cases = [
      ["rate_limit", "The free AI's daily or per-minute limit is used up. Try again later."],
      ["too_long", "This document is too long to split in one go. Try uploading fewer pages."],
      ["refused", "The AI declined to process this document."],
    ] as const;
    for (const [reason, message] of cases) {
      const { ask } = fakeAsk(new AiError(reason));
      const err = await extractorOn(ask).extract(extractInput, async () => {}).catch((e) => e);
      expect(err).toBeInstanceOf(ExtractionError);
      expect(err.message).toBe(message);
    }
  });
});

describe("tutor on the shared AI call", () => {
  test("returns the feedback and words failures for the student", async () => {
    const unpack = { courseName: "CS103", prompt: "Prove it.", goal: "g", givens: "x" };
    const feedback = { verdict: "correct", feedback: "Both notes are complete." };
    expect(await tutorOn(fakeAsk(feedback).ask).checkUnpack(unpack)).toEqual(feedback as any);

    const err = await tutorOn(fakeAsk(new AiError("busy")).ask).checkUnpack(unpack).catch((e) => e);
    expect(err).toBeInstanceOf(TutorError);
    expect(err.message).toBe("The AI tutor is busy. Try again in a minute.");
  });

  test("sends the photo of the student's work as a file", async () => {
    const { ask, requests } = fakeAsk({ verdict: "partly", feedback: "Step 2 is missing a case." });
    const photo = { bytes: new Uint8Array([9]), contentType: "image/jpeg" };
    await tutorOn(ask).checkWork({
      courseName: "CS103",
      prompt: "Prove it.",
      solution: [{ outline: "Induct on n", work: "..." }],
      stage: "solve",
      step: 0,
      goal: "g",
      givens: "x",
      text: "",
      photo,
    });
    expect(requests[0]!.parts).toContainEqual({ file: photo });
  });

  test("asks which listed mistake it was only when there's a list, and turns \"none\" into nothing", async () => {
    const work = {
      courseName: "CS103",
      prompt: "Prove it.",
      solution: [{ outline: "Induct on n", work: "..." }],
      stage: "solve" as const,
      step: 0,
      goal: "g",
      givens: "x",
      text: "Assume P(k+1).",
      photo: null,
    };
    const mistakes = [{ key: "assumes_next_case", looksLike: "Assumes P(k+1).", notThis: "Assuming P(k)." }];
    const named = { verdict: "incorrect", feedback: "What did you assume?", mistake: "assumes_next_case" };

    const listed = fakeAsk(named);
    expect(await tutorOn(listed.ask).checkWork({ ...work, mistakes })).toEqual(named as any);
    expect(JSON.stringify(listed.requests[0]!.parts)).toContain("assumes_next_case: Assumes P(k+1).");
    // The AI can only answer with a key from the list.
    expect(listed.requests[0]!.schema.safeParse(named).success).toBe(true);
    expect(listed.requests[0]!.schema.safeParse({ ...named, mistake: "made_up" }).success).toBe(false);

    const none = await tutorOn(fakeAsk({ ...named, mistake: "none" }).ask).checkWork({ ...work, mistakes });
    expect(none.mistake).toBeNull();

    const without = fakeAsk({ verdict: "incorrect", feedback: "What did you assume?" });
    await tutorOn(without.ask).checkWork(work);
    expect(JSON.stringify(without.requests[0]!.parts)).not.toContain("list of common ones");
  });
});
