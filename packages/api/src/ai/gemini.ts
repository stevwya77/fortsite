import { ApiError as GeminiApiError, FinishReason, GoogleGenAI, ThinkingLevel } from "@google/genai";
import { z } from "zod";
import { AiError, type AiFailure, type Ask, type AskOptions, type Effort, type KeyCheck } from "./provider";

// Google's free tier covers this model. Free-tier content may be used by Google to improve its products.
const GEMINI_MODEL = "gemini-3.8-flash";

const THINKING: Record<Effort, ThinkingLevel> = {
  low: ThinkingLevel.LOW,
  medium: ThinkingLevel.MEDIUM,
  high: ThinkingLevel.HIGH,
};

/** Gemini, through the Google AI Studio API. */
export function geminiAsk(apiKey: string, { label, timeoutMs }: AskOptions): Ask {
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
        throw new AiError(failure(err));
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

/** Google answers a mistyped key with a 400 that only its message tells apart from a bad request. */
function failure({ status, message }: { status: number; message: string }): AiFailure {
  if (status >= 500) return "busy";
  if (status === 429) return "rate_limit";
  if (status === 401 || status === 403 || (status === 400 && /api[ _]key/i.test(message))) return "bad_key";
  return "rejected";
}

/** Asks Google whether a key works and can use the app's model. Uses no tokens. */
export async function checkGeminiKey(apiKey: string): Promise<KeyCheck> {
  try {
    await new GoogleGenAI({ apiKey }).models.get({ model: GEMINI_MODEL, config: { httpOptions: { timeout: 15_000 } } });
    return "ok";
  } catch (err) {
    if (err instanceof GeminiApiError && [400, 401, 403, 404].includes(err.status)) return "rejected";
    return "unreachable";
  }
}
