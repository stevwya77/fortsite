import type { z } from "zod";

/**
 * What every AI provider offers the rest of the app: one structured-output
 * call (`Ask`) that either returns data matching the schema or throws an
 * AiError with a reason. claude.ts and gemini.ts each build one; the
 * extractor (extract.ts) and the tutor (tutor.ts) only ever see an `Ask`,
 * so prompts and grading rules don't depend on which AI answers.
 */

export type Image = { bytes: Uint8Array; contentType: string };

/** One piece of the request: some text, or a PDF or image file. */
export type Part = { text: string } | { file: Image };

/** How hard the AI should think. Higher is slower and costs more. */
export type Effort = "low" | "medium" | "high";

export type AskRequest<T extends z.ZodType> = {
  schema: T;
  system: string;
  parts: Part[];
  effort: Effort;
  /** Claude's output limit. Gemini always gets its model maximum. */
  maxTokens: number;
};

/** One structured-output call to the AI. Throws AiError when it can't give an answer. */
export type Ask = <T extends z.ZodType>(request: AskRequest<T>) => Promise<z.infer<T>>;

/**
 * Why a call failed, so each caller can word its own message for the student:
 * busy (overloaded or down), rate_limit (too many calls, or a quota is used
 * up), bad_key (the key was turned away), no_credit (the account can't pay),
 * rejected (the request itself was refused), refused (the model declined), too_long
 * (hit the output limit), unreadable (the answer didn't match the schema).
 */
export type AiFailure = "busy" | "rate_limit" | "bad_key" | "no_credit" | "rejected" | "refused" | "too_long" | "unreadable";

export class AiError extends Error {
  constructor(
    readonly reason: AiFailure,
    /** Wording for the student that wins over the caller's own, such as for a problem with their own key. */
    readonly forStudent?: string,
  ) {
    super(`AI call failed: ${reason}`);
  }
}

/** Settings for one caller's calls. `label` names the caller in logs. */
export type AskOptions = { label: string; timeoutMs: number };

/** What a provider said about a key: it works, it was turned away, or the provider couldn't be asked. */
export type KeyCheck = "ok" | "rejected" | "unreachable";
