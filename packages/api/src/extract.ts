import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { ApiError as GeminiApiError, FinishReason, GoogleGenAI, ThinkingLevel } from "@google/genai";
import { z } from "zod";

/**
 * Splits an uploaded exam into questions, solution steps and skills, with
 * Claude (paid, preferred) or Gemini's free tier, whichever has a key.
 * The API takes this as a dependency, so tests use a fake and never call the AI.
 */
export type QuestionExtractor = {
  extract(input: ExtractInput): Promise<ExtractedExam>;
};

export type ExtractInput = {
  file: { bytes: Uint8Array; contentType: string };
  /** What the document is, such as "exam" or "practice_exam". */
  kind: string;
  courseName: string;
  /** The course's current skills, so the AI reuses them instead of inventing near-duplicates. */
  existingSkills: { name: string; description: string; layer: number }[];
};

const ExtractedExamSchema = z.object({
  questions: z.array(
    z.object({
      label: z.string().describe('The question number as printed, such as "3" or "2b".'),
      prompt: z.string().describe("The full question text in Markdown, with math in LaTeX between $ signs."),
      points: z.number().nullable().describe("Points the question is worth, or null if not shown."),
      topic: z.string().nullable().describe("A short topic name, such as \"Induction\" or \"DFAs\"."),
      steps: z.array(
        z.object({
          outline: z.string().describe("One short outline line for this step, at most about 20 words."),
          work: z.string().describe("The full work for this step, in Markdown with LaTeX."),
          skills: z.array(z.string()).describe("Names of the skills this step uses."),
        }),
      ),
      decoys: z
        .array(z.string())
        .describe("Two or three plausible but wrong outline lines, reflecting common mistakes."),
      exactAnswer: z
        .object({
          kind: z.enum(["none", "dfa", "nfa", "regex"]),
          key: z.string().describe("The answer in the app's text format, or empty when kind is none."),
        })
        .describe("The final answer, when it is a DFA, NFA or regular expression that code can check exactly."),
    }),
  ),
  newSkills: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
      layer: z.number().int().describe("1 = foundation. Higher layers build on lower ones. 1 to 6."),
      requires: z.array(z.string()).describe("Names of skills this skill directly builds on."),
    }),
  ),
});

export type ExtractedExam = z.infer<typeof ExtractedExamSchema>;

/** File types the AI can read. HEIC photos must be converted to JPEG first. */
export const EXTRACTABLE_TYPES = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp"]);

/** A failure whose message is safe to show the student. */
export class ExtractionError extends Error {}

const CLAUDE_MODEL = "claude-opus-5-5";
// Google's free tier covers this model. Free-tier content may be used by Google to improve its products.
const GEMINI_MODEL = "gemini-3.8-flash";

const SYSTEM_PROMPT = `You turn exam documents into a question bank for a study app.

The app breaks each question into its solution steps and tags each step with the small skills it uses, so a student can practice the exact skills they are weak at. Students later put the outline lines in order before solving, with your decoy lines mixed in.

For each question in the document:
- Copy the question text faithfully. Treat each lettered part (a, b, c) as its own question with its own label, and repeat any shared setup text in each part so it stands alone.
- Write the solution as 2 to 8 steps. If the document includes a solution, follow it; otherwise write a correct solution yourself. Each step has a short outline line that names the move without giving away the details, and the full work.
- Tag each step with 1 to 3 skills. Reuse the course's existing skills whenever one fits, using its exact name. Only add a new skill when no existing one fits; keep new skills small and reusable across questions, not specific to one question.
- Write 2 or 3 decoy outline lines: moves a student might plausibly but wrongly try.
- If the question asks for a DFA, NFA or regular expression, also give it as exactAnswer so the app can check students' answers exactly. Otherwise use kind "none" and an empty key. Formats:
  - DFA or NFA: one fact per line: "alphabet: a b", "start: q0", "accept: q1 q2", then one move per line like "q0 a -> q1" (several symbols: "q0 a, b -> q1"; NFA empty moves: "q0 ε -> q1"). A DFA needs exactly one move per state and symbol.
  - Regex: first line "alphabet: a b", second line the regex using ∪ for union, * + ? after a part, parentheses, ε, Ø, and Σ for any symbol.

Rules:
- Never copy a person's name, student ID, email or signature into your output. If the document is a student's graded work, ignore their answers and marks; extract only the questions.
- Skip cover pages, instructions and honor code text.
- Use Markdown. Write inline math between single $ signs, like $P(k)$. Write display math (grammars, aligned equations, multi-line formulas) as its own block: a line containing only $$, the LaTeX, then a line containing only $$. Never put text on the same line as a $$. Outline lines and decoys use inline math only.`;

function instructions({ kind, courseName, existingSkills }: ExtractInput) {
  const skillList = existingSkills.length
    ? existingSkills.map((s) => `- ${s.name} (layer ${s.layer}): ${s.description}`).join("\n")
    : "(none yet)";
  return `Course: ${courseName}\nDocument type: ${kind.replace("_", " ")}\n\nThe course's existing skills:\n${skillList}\n\nSplit this document into questions, steps and skills.`;
}

function checkType(contentType: string) {
  if (!EXTRACTABLE_TYPES.has(contentType)) {
    throw new ExtractionError("This file type can't be read yet. Upload a PDF, PNG, JPEG or WebP.");
  }
}

/**
 * Picks the AI from whichever key is set. Claude wins when both are, since
 * Anthropic doesn't train on API content; Gemini's free tier is the no-cost option.
 */
export function createExtractor(keys: { anthropic?: string; gemini?: string }): QuestionExtractor | null {
  const anthropic = keys.anthropic?.trim();
  const gemini = keys.gemini?.trim();
  if (anthropic) return createClaudeExtractor(anthropic);
  if (gemini) return createGeminiExtractor(gemini);
  return null;
}

export function createClaudeExtractor(apiKey: string): QuestionExtractor {
  // The SDK retries rate limits and network errors itself; extraction can take minutes.
  const client = new Anthropic({ apiKey, timeout: 9 * 60 * 1000, maxRetries: 1 });

  return {
    async extract(input) {
      const { file } = input;
      checkType(file.contentType);
      const data = Buffer.from(file.bytes).toString("base64");
      const source: Anthropic.Beta.BetaContentBlockParam =
        file.contentType === "application/pdf"
          ? { type: "document", source: { type: "base64", media_type: "application/pdf", data } }
          : {
              type: "image",
              source: {
                type: "base64",
                media_type: file.contentType as "image/png" | "image/jpeg" | "image/webp",
                data,
              },
            };

      const stream = client.beta.messages.stream({
        model: CLAUDE_MODEL,
        max_tokens: 64000,
        // If the model declines, the API retries on a fallback model it picks.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "high", format: betaZodOutputFormat(ExtractedExamSchema) },
        system: SYSTEM_PROMPT,
        messages: [
          {
            role: "user",
            content: [
              source,
              { type: "text", text: instructions(input) },
            ],
          },
        ],
      });

      let message;
      try {
        message = await stream.finalMessage();
      } catch (err) {
        if (err instanceof Anthropic.APIError) {
          console.error(`Extraction API error ${err.status ?? ""}: ${err.message}`);
          throw new ExtractionError(
            err.status === 429 || (err.status ?? 0) >= 500
              ? "The AI service is busy. Try again in a few minutes."
              : "The AI service rejected the request. Check the API key and the file.",
          );
        }
        throw err;
      }

      if (message.stop_reason === "refusal") {
        throw new ExtractionError("The AI declined to process this document.");
      }
      if (message.stop_reason === "max_tokens") {
        throw new ExtractionError("This document is too long to split in one go. Try uploading fewer pages.");
      }
      if (!message.parsed_output) {
        throw new ExtractionError("The AI's answer couldn't be read. Try again.");
      }
      console.log(
        `Extraction done: ${message.parsed_output.questions.length} questions, ` +
          `${message.usage.input_tokens} input and ${message.usage.output_tokens} output tokens`,
      );
      return message.parsed_output;
    },
  };
}

export function createGeminiExtractor(apiKey: string): QuestionExtractor {
  const ai = new GoogleGenAI({ apiKey });
  // Gemini takes plain JSON Schema; the "$schema" version marker isn't needed.
  const { $schema: _version, ...jsonSchema } = z.toJSONSchema(ExtractedExamSchema);

  return {
    async extract(input) {
      const { file } = input;
      checkType(file.contentType);

      let response;
      try {
        response = await ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: [
            { inlineData: { mimeType: file.contentType, data: Buffer.from(file.bytes).toString("base64") } },
            { text: instructions(input) },
          ],
          config: {
            systemInstruction: SYSTEM_PROMPT,
            responseMimeType: "application/json",
            responseJsonSchema: jsonSchema,
            thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
            maxOutputTokens: 65536,
            httpOptions: { timeout: 9 * 60 * 1000 },
          },
        });
      } catch (err) {
        if (err instanceof GeminiApiError) {
          console.error(`Extraction API error ${err.status}: ${err.message}`);
          throw new ExtractionError(
            err.status === 429
              ? "The free AI's daily or per-minute limit is used up. Try again later."
              : err.status >= 500
                ? "The AI service is busy. Try again in a few minutes."
                : "The AI service rejected the request. Check the API key and the file.",
          );
        }
        throw err;
      }

      const reason = response.candidates?.[0]?.finishReason;
      if (reason === FinishReason.MAX_TOKENS) {
        throw new ExtractionError("This document is too long to split in one go. Try uploading fewer pages.");
      }
      if (!response.text) {
        throw new ExtractionError("The AI declined to process this document.");
      }
      let parsed;
      try {
        parsed = ExtractedExamSchema.safeParse(JSON.parse(response.text));
      } catch {
        parsed = null;
      }
      if (!parsed?.success) throw new ExtractionError("The AI's answer couldn't be read. Try again.");
      const usage = response.usageMetadata;
      console.log(
        `Extraction done (Gemini): ${parsed.data.questions.length} questions, ` +
          `${usage?.promptTokenCount ?? "?"} input and ${usage?.candidatesTokenCount ?? "?"} output tokens`,
      );
      return parsed.data;
    },
  };
}
