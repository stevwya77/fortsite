import { z } from "zod";
import { AiError, createAi, type AiFailure, type Ask } from "./ai";
import { courseDocReader, type CourseDocInput, type ExtractedRubric, type ExtractedSyllabus } from "./course-docs";
import { batches, cutPages, findQuestions, type FoundQuestion } from "./pdf-split";

/**
 * Splits an uploaded exam into questions, solution steps and skills, with
 * Claude (paid, preferred) or Gemini's free tier, whichever has a key.
 * The API takes this as a dependency, so tests use a fake and never call the AI.
 *
 * When plain code can find the questions in a PDF (pdf-split.ts), the AI gets
 * a few questions' pages at a time, and each batch is handed to `save` as soon
 * as it's done. Otherwise the whole file goes in one call and `save` runs once.
 */
export type QuestionExtractor = {
  extract(input: ExtractInput, save: (part: ExtractedExam) => Promise<void>): Promise<void>;
  /** Reads a syllabus's weeks and exam dates (src/course-docs.ts). */
  readSyllabus(input: CourseDocInput): Promise<ExtractedSyllabus>;
  /** Reads a grading rubric's points per skill (src/course-docs.ts). */
  readRubric(input: CourseDocInput): Promise<ExtractedRubric>;
};

export type ExtractInput = {
  file: { bytes: Uint8Array; contentType: string };
  /** What the document is, such as "exam" or "practice_exam". */
  kind: string;
  courseName: string;
  /** The course's current skills, so the AI reuses them instead of inventing near-duplicates. */
  existingSkills: { name: string; description: string; layer: number; unit: string }[];
  /** Question numbers already split by an earlier run that stopped partway, to skip this time. */
  skipNumbers?: number[];
};

const ExtractedExamSchema = z.object({
  questions: z.array(
    z.object({
      label: z.string().describe('The question number as printed, such as "3" or "2b".'),
      prompt: z.string().describe("The full question text in Markdown, with math in LaTeX between $ signs."),
      points: z.number().nullable().describe("Points the question is worth, or null if not shown."),
      topic: z.string().nullable().describe("A short topic name, such as \"Induction\" or \"DFAs\"."),
      steps: z
        .array(
          z.object({
            outline: z
              .string()
              .describe(
                "One concrete instruction for this single step, at most about 20 words, naming the move and what it acts on without its result.",
              ),
            work: z.string().describe("The full work for this step only, in Markdown with LaTeX."),
            skills: z.array(z.string()).describe("Names of the skills this step uses."),
          }),
        )
        .describe("Every step needed to solve the question, in order, one action per step."),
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
      unit: z
        .string()
        .describe("The part of the course it belongs to. Reuse one of the course's existing units when one fits."),
      requires: z.array(z.string()).describe("Names of skills this skill directly builds on."),
    }),
  ),
});

export type ExtractedExam = z.infer<typeof ExtractedExamSchema>;

/** File types the AI can read. HEIC photos must be converted to JPEG first. */
export const EXTRACTABLE_TYPES = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp"]);

/** A failure whose message is safe to show the student. */
export class ExtractionError extends Error {}

/** The number a label starts with: "2b" and "Problem 2" give 2. */
export function labelNumber(label: string): number | null {
  const m = /\d+/.exec(label);
  return m ? Number(m[0]) : null;
}

const SYSTEM_PROMPT = `You turn exam documents into a question bank for a study app.

The app breaks each question into its solution steps and tags each step with the small skills it uses, so a student can practice the exact skills they are weak at. Students later put the outline lines in order before solving, with your decoy lines mixed in.

For each question in the document:
- Copy the question text faithfully. Treat each lettered part (a, b, c) as its own question with its own label, and repeat any shared setup text in each part so it stands alone.
- Write the solution as a detailed outline: every step a student would need to take to solve it, in order, one action per step. If the document includes a solution, follow it; otherwise write a correct solution yourself. See "Outline steps" below.
- Tag each step with 1 to 3 skills. Reuse the course's existing skills whenever one fits, using its exact name. Only add a new skill when no existing one fits; keep new skills small and reusable across questions, not specific to one question.
- Write 2 or 3 decoy outline lines: moves a student might plausibly but wrongly try. Make them as concrete as the real lines, so they can't be spotted by being vaguer.
- If the question asks for a DFA, NFA or regular expression, also give it as exactAnswer so the app can check students' answers exactly. Otherwise use kind "none" and an empty key. Formats:
  - DFA or NFA: one fact per line: "alphabet: a b", "start: q0", "accept: q1 q2", then one move per line like "q0 a -> q1" (several symbols: "q0 a, b -> q1"; NFA empty moves: "q0 ε -> q1"). A DFA needs exactly one move per state and symbol.
  - Regex: first line "alphabet: a b", second line the regex using ∪ for union, * + ? after a part, parentheses, ε, Ø, and Σ for any symbol.

Outline steps:
- Include everything a student has to do, not just the main idea: stating exactly what must be shown, choosing the method, naming variables or objects, writing out each definition used, each assumption, each case, each calculation or construction move, checking it, and stating the conclusion or final answer.
- One action per step. If a step's work does two things (for example, assume something and then unfold a definition), split it into two steps. Most questions need 5 to 12 steps; a long proof or construction can need more, and a one-line question can need fewer. Never stop at two or three broad steps for a question that takes more work than that.
- Each outline line is one concrete instruction, at most about 20 words, that names the specific move and what it acts on in this question, so a student reading it knows exactly what to do next. Name the definition, technique or objects involved. Don't state the step's result (the value, expression or conclusion it reaches); that goes in the work.
  - Too vague: "Use the definition", "Set up the proof", "Simplify", "Build the automaton", "Finish the proof".
  - Concrete: "Write $n$ as $2k + 1$ using the definition of odd", "Assume $P(k)$ holds for an arbitrary $k \\ge 1$", "Expand $(2k + 1)^2$ and factor out a 2", "Give each state a transition on $b$".
- Each step's work shows only that step, in full, so the steps read in order are a complete solution.

Rules:
- Never copy a person's name, student ID, email or signature into your output. If the document is a student's graded work, ignore their answers and marks; extract only the questions.
- Skip cover pages, instructions and honor code text.
- Use Markdown. Write inline math between single $ signs, like $P(k)$, and close every $ you open. Write display math (grammars, aligned equations, multi-line formulas) as its own block: a line containing only $$, the LaTeX, then a line containing only $$. Never put text on the same line as a $$. Outline lines and decoys use inline math only.`;

function skillList(existingSkills: ExtractInput["existingSkills"]) {
  return existingSkills.length
    ? existingSkills
        .map((s) => `- ${s.name} (${s.unit ? `${s.unit}, ` : ""}layer ${s.layer}): ${s.description}`)
        .join("\n")
    : "(none yet)";
}

function instructions({ kind, courseName, existingSkills }: ExtractInput) {
  return `Course: ${courseName}\nDocument type: ${kind.replace("_", " ")}\n\nThe course's existing skills:\n${skillList(existingSkills)}\n\nSplit this document into questions, steps and skills.`;
}

function batchInstructions({ kind, courseName, existingSkills }: ExtractInput, batch: FoundQuestion[]) {
  const list = batch
    .map((q) => `- Question ${q.number}${q.title ? `: ${q.title}` : ""}${q.points != null ? ` (${q.points} points)` : ""}`)
    .join("\n");
  return `Course: ${courseName}\nDocument type: ${kind.replace("_", " ")}\n\nThe course's existing skills:\n${skillList(existingSkills)}\n\nThese pages are an excerpt of the document. Split only these questions from it:\n${list}\n\nSkip any other question that appears on these pages; it is handled separately. Label each question with its number, such as "${batch[0]!.number}", or its number and letter for lettered parts, such as "${batch[0]!.number}a". If the excerpt includes a solution to one of these questions, follow it.`;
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
  const call = async (file: ExtractInput["file"], text: string) => {
    try {
      return await ask({
        schema: ExtractedExamSchema,
        system: SYSTEM_PROMPT,
        parts: [{ file }, { text }],
        effort: "high",
        maxTokens: 64000,
      });
    } catch (err) {
      if (err instanceof AiError) throw new ExtractionError(MESSAGES[err.reason]);
      throw err;
    }
  };

  return {
    ...courseDocReader(ask),
    async extract(input, save) {
      checkType(input.file.contentType);
      const found = input.file.contentType === "application/pdf" ? await findQuestions(input.file.bytes) : null;
      if (!found) {
        const exam = await call(input.file, instructions(input));
        console.log(`Extraction done in one call: ${exam.questions.length} questions`);
        await save(exam);
        return;
      }

      const skip = new Set(input.skipNumbers ?? []);
      const groups = batches(found.filter((q) => !skip.has(q.number)));
      console.log(`Extraction: code found ${found.length} questions, splitting in ${groups.length} batches`);
      // Skills added by one batch are offered to the next, so they're reused.
      const skills = [...input.existingSkills];
      for (const group of groups) {
        const pages = [...new Set(group.flatMap((q) => q.pages))].sort((a, b) => a - b);
        const bytes = await cutPages(input.file.bytes, pages);
        const part = await call(
          { bytes, contentType: "application/pdf" },
          batchInstructions({ ...input, existingSkills: skills }, group),
        );
        await save(withCodeFacts(part, group));
        for (const s of part.newSkills) skills.push({ name: s.name, description: s.description, layer: s.layer, unit: s.unit });
      }
      console.log("Extraction done in batches");
    },
  };
}

/**
 * Keeps only the questions this batch asked for, and fills in what the code
 * read from the headings when the AI left it out.
 */
function withCodeFacts(part: ExtractedExam, group: FoundQuestion[]): ExtractedExam {
  const byNumber = new Map(group.map((q) => [q.number, q]));
  const questions = part.questions.flatMap((q) => {
    const n = labelNumber(q.label);
    const found = n == null ? undefined : byNumber.get(n);
    if (!found) return [];
    const whole = q.label.trim() === String(n);
    return [
      {
        ...q,
        label: q.label.trim().replace(/^\D+(?=\d)/, ""),
        points: q.points ?? (whole ? found.points : null),
        topic: q.topic ?? found.title,
      },
    ];
  });
  return { ...part, questions };
}
