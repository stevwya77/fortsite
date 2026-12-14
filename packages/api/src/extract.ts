import { z } from "zod";
import { AiError, createAi, type AiFailure, type Ask } from "./ai";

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

const MESSAGES: Record<AiFailure, string> = {
  busy: "The AI service is busy. Try again in a few minutes.",
  rate_limit: "The free AI's daily or per-minute limit is used up. Try again later.",
  rejected: "The AI service rejected the request. Check the API key and the file.",
  refused: "The AI declined to process this document.",
  too_long: "This document is too long to split in one go. Try uploading fewer pages.",
  unreadable: "The AI's answer couldn't be read. Try again.",
};

/** Builds the extractor on whichever AI has a key (see ai.ts), or returns null when neither does. */
export function createExtractor(keys: { anthropic?: string; gemini?: string }): QuestionExtractor | null {
  // Splitting a whole exam can take several minutes.
  const ask = createAi(keys, { label: "Extraction", timeoutMs: 9 * 60 * 1000 });
  return ask ? extractorOn(ask) : null;
}

export function extractorOn(ask: Ask): QuestionExtractor {
  return {
    async extract(input) {
      checkType(input.file.contentType);
      try {
        const exam = await ask({
          schema: ExtractedExamSchema,
          system: SYSTEM_PROMPT,
          parts: [{ file: input.file }, { text: instructions(input) }],
          effort: "high",
          maxTokens: 64000,
        });
        console.log(`Extraction done: ${exam.questions.length} questions`);
        return exam;
      } catch (err) {
        if (err instanceof AiError) throw new ExtractionError(MESSAGES[err.reason]);
        throw err;
      }
    },
  };
}
