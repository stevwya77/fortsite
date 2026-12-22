import { describe, expect, test } from "bun:test";
import { ExtractionError, extractorOn } from "../extract";
import { TutorError, tutorOn } from "../tutor";
import { AiError, type Ask, type AskRequest } from "./provider";
import { aiOn, askOn, serverConnection } from "./resolve";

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
  test("uses the server's key, preferring Claude", () => {
    expect(serverConnection({})).toBeNull();
    expect(serverConnection({ anthropic: " ", gemini: "" })).toBeNull();
    expect(serverConnection({ gemini: "g-key" })).toEqual({ provider: "gemini", apiKey: "g-key" });
    expect(serverConnection({ anthropic: " a-key ", gemini: "g-key" })).toEqual({ provider: "claude", apiKey: "a-key" });
  });

  test("builds both parts on a connection, and neither without one", () => {
    expect(aiOn(null)).toEqual({ extractor: null, tutor: null });
    for (const provider of ["claude", "gemini"] as const) {
      const ai = aiOn((options) => askOn({ provider, apiKey: "key" }, options));
      expect(ai.extractor).not.toBeNull();
      expect(ai.tutor).not.toBeNull();
    }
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
      ["rate_limit", "The AI's usage limit is used up for now. Try again later."],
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
});
