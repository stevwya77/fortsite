import { z } from "zod";
import { AiError, type Ask } from "./ai/provider";

/**
 * Reads the two course documents behind the study modes (milestone 5):
 * a syllabus, for study-along mode's weeks and exam dates, and a grading
 * rubric or point breakdown, for cram mode's exam weights. Both go through
 * the student's AI like exam splitting, and both are drafts the student corrects.
 */

export type CourseDocInput = {
  file: { bytes: Uint8Array; contentType: string };
  courseName: string;
  /** The course's current skills, so the AI maps topics onto them. */
  existingSkills: { name: string; description: string; layer: number; unit: string }[];
  /** The term on the upload, such as "fall 2026", to date the weeks. */
  term: string | null;
};

const SkillNames = z.array(z.string()).describe("Exact names of the course's skills this covers.");

const NewSkill = z.object({
  name: z.string(),
  description: z.string(),
  layer: z.number().int().describe("1 = foundation. Higher layers build on lower ones. 1 to 6."),
  unit: z.string().describe("The part of the course it belongs to. Reuse an existing unit when one fits."),
  requires: z.array(z.string()).describe("Names of skills this skill directly builds on."),
});

const IsoDate = z
  .string()
  .nullable()
  .describe("A date as YYYY-MM-DD, or null if the document doesn't say and it can't be worked out.");

const ExtractedSyllabusSchema = z.object({
  weeks: z.array(
    z.object({
      week: z.number().int().describe("The week number, from 1."),
      startsOn: IsoDate.describe("The first class day of the week, as YYYY-MM-DD, or null."),
      title: z.string().describe("A short name for the week, such as \"Induction\"."),
      topics: z.string().describe("The week's lecture topics, one short line."),
      skills: SkillNames,
    }),
  ),
  exams: z.array(
    z.object({
      name: z.string().describe('Such as "Midterm 1" or "Final exam".'),
      date: IsoDate,
      throughWeek: z
        .number()
        .int()
        .nullable()
        .describe("The last week whose material the exam covers, or null if it's cumulative or not stated."),
    }),
  ),
  newSkills: z.array(NewSkill),
});

export type ExtractedSyllabus = z.infer<typeof ExtractedSyllabusSchema>;

const ExtractedRubricSchema = z.object({
  examName: z.string().nullable().describe("Which exam the rubric is for, if it says."),
  items: z.array(
    z.object({
      topic: z.string().describe("The topic or question the points are for."),
      points: z.number().describe("Points (or percent) it is worth."),
      skills: SkillNames,
    }),
  ),
});

export type ExtractedRubric = z.infer<typeof ExtractedRubricSchema>;

const COMMON_RULES = `Rules:
- Never copy a person's name, email, office hours, phone number or signature into your output. Staff names are not needed.
- Match topics to the course's existing skills using their exact names. A topic can map to several skills, and a skill can appear in several weeks or items.`;

const SYLLABUS_PROMPT = `You read a course syllabus or course calendar for a study app.

The app has a study-along mode that follows the course week by week: it only practices skills the class has reached, and times reviews before each exam. From the document, list:
- Each week of the course: its number, the date of its first class day, a short title, its lecture topics, and the course skills it teaches. Only list a skill in the first week that teaches it substantially. Weeks with no new material (a holiday, an exam week) still get an entry, with no skills.
- Each exam: its name, its date, and the last week of material it covers when that's stated or clear.

Dates must be YYYY-MM-DD. When only some dates are given, work out the rest from the weekly pattern. Use the term given to pick the year when the document leaves it out.

When the course has no existing skill for a topic, add it to newSkills: small, reusable skills, not one per lecture.

${COMMON_RULES}`;

const RUBRIC_PROMPT = `You read an exam's grading rubric or point breakdown for a study app.

The app's cram mode ranks what to practice by how much of the exam each skill is worth. List each part of the exam with the points it's worth and the course skills it tests. If the document gives percentages instead of points, use the percentages as points. Leave out points for things that aren't course material, such as writing your name.

${COMMON_RULES}`;

function skillList(existingSkills: CourseDocInput["existingSkills"]) {
  return existingSkills.length
    ? existingSkills.map((s) => `- ${s.name}${s.unit ? ` (${s.unit})` : ""}: ${s.description}`).join("\n")
    : "(none yet)";
}

const MESSAGES: Record<AiError["reason"], string> = {
  busy: "The AI service is busy. Try again in a few minutes.",
  rate_limit: "The AI's usage limit is used up for now. Try again later.",
  bad_key: "The AI service rejected the app's key.",
  no_credit: "The app's AI account is out of credit.",
  rejected: "The AI service rejected the request. Check the file.",
  refused: "The AI declined to read this document.",
  too_long: "This document is too long to read in one go. Try uploading fewer pages.",
  unreadable: "The AI's answer couldn't be read. Try again.",
};

/** A failure whose message is safe to show the student. */
export class CourseDocError extends Error {}

export function courseDocReader(ask: Ask) {
  async function read<T extends z.ZodType>(schema: T, system: string, input: CourseDocInput, what: string) {
    const text = `Course: ${input.courseName}\n${input.term ? `Term: ${input.term}\n` : ""}\nThe course's existing skills:\n${skillList(input.existingSkills)}\n\nRead this ${what}.`;
    try {
      return await ask({ schema, system, parts: [{ file: input.file }, { text }], effort: "medium", maxTokens: 16000 });
    } catch (err) {
      if (err instanceof AiError) throw new CourseDocError(err.forStudent ?? MESSAGES[err.reason]);
      throw err;
    }
  }
  return {
    readSyllabus: (input: CourseDocInput): Promise<ExtractedSyllabus> =>
      read(ExtractedSyllabusSchema, SYLLABUS_PROMPT, input, "syllabus"),
    readRubric: (input: CourseDocInput): Promise<ExtractedRubric> =>
      read(ExtractedRubricSchema, RUBRIC_PROMPT, input, "rubric"),
  };
}
