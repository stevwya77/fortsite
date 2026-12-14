import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { ApiError as GeminiApiError, FinishReason, GoogleGenAI, ThinkingLevel } from "@google/genai";
import { z } from "zod";

/**
 * The one place that talks to an AI. The extractor (extract.ts) and the tutor
 * (tutor.ts) both ask for structured output through `createAi`, which uses
 * Claude when ANTHROPIC_API_KEY is set, else Gemini's free tier.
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
 * busy (overloaded or down), rate_limit (the free tier's quota is used up),
 * rejected (bad key or request), refused (the model declined), too_long
 * (hit the output limit), unreadable (the answer didn't match the schema).
 */
export type AiFailure = "busy" | "rate_limit" | "rejected" | "refused" | "too_long" | "unreadable";

export class AiError extends Error {
  constructor(readonly reason: AiFailure) {
    super(`AI call failed: ${reason}`);
  }
}

const CLAUDE_MODEL = "claude-opus-5-5";
// Google's free tier covers this model. Free-tier content may be used by Google to improve its products.
const GEMINI_MODEL = "gemini-3.8-flash";

/**
 * Picks the AI from whichever key is set, or returns null when neither is.
 * Claude wins when both are, since Anthropic doesn't train on API content;
 * Gemini's free tier is the no-cost option. `label` names the caller in logs.
 */
export function createAi(
  keys: { anthropic?: string; gemini?: string },
  options: { label: string; timeoutMs: number },
): Ask | null {
  const anthropic = keys.anthropic?.trim();
  const gemini = keys.gemini?.trim();
  if (anthropic) return claudeAsk(anthropic, options);
  if (gemini) return geminiAsk(gemini, options);
  return null;
}

function claudeAsk(apiKey: string, { label, timeoutMs }: { label: string; timeoutMs: number }): Ask {
  // The SDK retries rate limits and network errors itself.
  const client = new Anthropic({ apiKey, timeout: timeoutMs, maxRetries: 1 });

  return async ({ schema, system, parts, effort, maxTokens }) => {
    const content: Anthropic.Beta.BetaContentBlockParam[] = parts.map((p) => {
      if ("text" in p) return { type: "text", text: p.text };
      const data = Buffer.from(p.file.bytes).toString("base64");
      return p.file.contentType === "application/pdf"
        ? { type: "document", source: { type: "base64", media_type: "application/pdf", data } }
        : {
            type: "image",
            source: { type: "base64", media_type: p.file.contentType as "image/png" | "image/jpeg" | "image/webp", data },
          };
    });

    let message;
    try {
      // Streaming, because long outputs (a whole exam) can take minutes.
      message = await client.beta.messages
        .stream({
          model: CLAUDE_MODEL,
          max_tokens: maxTokens,
          // If the model declines, the API retries on a fallback model it picks.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          output_config: { effort, format: betaZodOutputFormat(schema) },
          system,
          messages: [{ role: "user", content }],
        })
        .finalMessage();
    } catch (err) {
      if (err instanceof Anthropic.APIError) {
        console.error(`${label} API error ${err.status ?? ""}: ${err.message}`);
        throw new AiError(err.status === 429 || (err.status ?? 0) >= 500 ? "busy" : "rejected");
      }
      throw err;
    }

    if (message.stop_reason === "refusal") throw new AiError("refused");
    if (message.stop_reason === "max_tokens") throw new AiError("too_long");
    if (!message.parsed_output) throw new AiError("unreadable");
    console.log(`${label}: ${message.usage.input_tokens} input and ${message.usage.output_tokens} output tokens`);
    return message.parsed_output;
  };
}

const THINKING: Record<Effort, ThinkingLevel> = {
  low: ThinkingLevel.LOW,
  medium: ThinkingLevel.MEDIUM,
  high: ThinkingLevel.HIGH,
};

function geminiAsk(apiKey: string, { label, timeoutMs }: { label: string; timeoutMs: number }): Ask {
  const ai = new GoogleGenAI({ apiKey });

  return async ({ schema, system, parts, effort }) => {
    // Gemini takes plain JSON Schema; the "$schema" version marker isn't needed.
    const { $schema: _version, ...jsonSchema } = z.toJSONSchema(schema);

    let response;
    try {
      response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: parts.map((p) =>
          "text" in p
            ? { text: p.text }
            : { inlineData: { mimeType: p.file.contentType, data: Buffer.from(p.file.bytes).toString("base64") } },
        ),
        config: {
          systemInstruction: system,
          responseMimeType: "application/json",
          responseJsonSchema: jsonSchema,
          thinkingConfig: { thinkingLevel: THINKING[effort] },
          maxOutputTokens: 65536,
          // Google's free tier often answers "overloaded" (503) for a moment.
          // Retry those, and per-minute limits, a few times before giving up.
          httpOptions: { timeout: timeoutMs, retryOptions: { attempts: 4, initialDelay: 2, maxDelay: 20 } },
        },
      });
    } catch (err) {
      if (err instanceof GeminiApiError) {
        console.error(`${label} API error ${err.status}: ${err.message}`);
        throw new AiError(err.status === 429 ? "rate_limit" : err.status >= 500 ? "busy" : "rejected");
      }
      throw err;
    }

    if (response.candidates?.[0]?.finishReason === FinishReason.MAX_TOKENS) throw new AiError("too_long");
    if (!response.text) throw new AiError("refused");
    let parsed;
    try {
      parsed = schema.safeParse(JSON.parse(response.text));
    } catch {
      parsed = null;
    }
    if (!parsed?.success) throw new AiError("unreadable");
    const usage = response.usageMetadata;
    console.log(
      `${label} (Gemini): ${usage?.promptTokenCount ?? "?"} input and ${usage?.candidatesTokenCount ?? "?"} output tokens`,
    );
    return parsed.data;
  };
}
