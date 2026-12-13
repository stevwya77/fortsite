import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

/**
 * Splits an uploaded exam into questions, solution steps and skills.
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

const MODEL = "claude-opus-5-5";

const SYSTEM_PROMPT = `You turn exam documents into a question bank for a study app.

The app breaks each question into its solution steps and tags each step with the small skills it uses, so a student can practice the exact skills they are weak at. Students later put the outline lines in order before solving, with your decoy lines mixed in.

For each question in the document:
- Copy the question text faithfully. Treat each lettered part (a, b, c) as its own question with its own label, and repeat any shared setup text in each part so it stands alone.
- Write the solution as 2 to 8 steps. If the document includes a solution, follow it; otherwise write a correct solution yourself. Each step has a short outline line that names the move without giving away the details, and the full work.
- Tag each step with 1 to 3 skills. Reuse the course's existing skills whenever one fits, using its exact name. Only add a new skill when no existing one fits; keep new skills small and reusable across questions, not specific to one question.
- Write 2 or 3 decoy outline lines: moves a student might plausibly but wrongly try.

Rules:
- Never copy a person's name, student ID, email or signature into your output. If the document is a student's graded work, ignore their answers and marks; extract only the questions.
- Skip cover pages, instructions and honor code text.
- Use Markdown, with LaTeX math between single $ signs.`;

export function createClaudeExtractor(apiKey: string): QuestionExtractor {
  // The SDK retries rate limits and network errors itself; extraction can take minutes.
  const client = new Anthropic({ apiKey, timeout: 9 * 60 * 1000, maxRetries: 1 });

  return {
    async extract({ file, kind, courseName, existingSkills }) {
      if (!EXTRACTABLE_TYPES.has(file.contentType)) {
        throw new ExtractionError("This file type can't be read yet. Upload a PDF, PNG, JPEG or WebP.");
      }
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

      const skillList = existingSkills.length
        ? existingSkills.map((s) => `- ${s.name} (layer ${s.layer}): ${s.description}`).join("\n")
        : "(none yet)";

      const stream = client.beta.messages.stream({
        model: MODEL,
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
              {
                type: "text",
                text: `Course: ${courseName}\nDocument type: ${kind.replace("_", " ")}\n\nThe course's existing skills:\n${skillList}\n\nSplit this document into questions, steps and skills.`,
              },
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
