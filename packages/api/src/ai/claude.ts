import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { AiError, type Ask, type AskOptions } from "./provider";

const CLAUDE_MODEL = "claude-opus-5-5";

/** Claude, through the Anthropic API. */
export function claudeAsk(apiKey: string, { label, timeoutMs }: AskOptions): Ask {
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
