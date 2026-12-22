import {
  type AnyPgColumn,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

// Milestone 1: users and documents. Milestone 2: the question bank (courses,
// skills, questions, steps). Milestone 3: practice attempts and what the
// student did at each stage. Milestone 4: skill evidence, from which mastery
// and the review schedule are computed (src/learning/mastery.ts). Milestone 5: study
// modes, with the syllabus's weeks, exam dates and rubric weights.
// For now every course belongs to one student and is private to them.

// One row per student. Name and email stay with the sign-in provider (Clerk);
// the app only keeps the provider's user ID.
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  authUserId: text("auth_user_id").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// How the student studies a course. Study-along follows the syllabus week by
// week; cram ranks the whole bank by what the next exam is worth.
export const studyMode = pgEnum("study_mode", ["study_along", "cram"]);

// A course a student studies, such as Stanford CS103. Owns its skill graph.
export const courses = pgTable(
  "courses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    mode: studyMode("mode").notNull().default("study_along"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("courses_owner_idx").on(t.ownerId)],
);

export const extractionStatus = pgEnum("extraction_status", ["idle", "running", "done", "failed"]);

// The part of the school year an exam was given in. With the year it names the
// offering, such as Fall 2024. Lives on each upload, not the course, because one
// course collects exams from many past offerings.
export const termSeason = pgEnum("term_season", ["winter", "spring", "summer", "fall"]);

export const documentKind = pgEnum("document_kind", [
  "exam",
  "practice_exam",
  "syllabus",
  "rubric",
  "other",
]);

// Each uploaded file. Private to its owner: every query filters on ownerId,
// and deleting a user deletes their documents.
export const documents = pgTable(
  "documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: documentKind("kind").notNull().default("exam"),
    title: text("title").notNull(),
    season: termSeason("season"),
    year: integer("year"),
    // Optional: the course this upload belongs to. Kept if the course is deleted.
    courseId: uuid("course_id").references(() => courses.id, { onDelete: "set null" }),
    // AI question extraction: idle until asked, then running, done or failed.
    extractionStatus: extractionStatus("extraction_status").notNull().default("idle"),
    extractionError: text("extraction_error"),
    extractionStartedAt: timestamp("extraction_started_at", { withTimezone: true }),
    // S3 key. Built from IDs only, so file names never end up in storage paths.
    fileKey: text("file_key").notNull().unique(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("documents_owner_idx").on(t.ownerId, t.createdAt)],
);

// One small skill in a course's skill graph. Layer 1 is the base of the
// foundations; higher layers build on lower ones.
export const skills = pgTable(
  "skills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    layer: integer("layer").notNull().default(1),
    // The part of the course it belongs to, such as "Logic" or "Regular languages".
    // Groups skills on the progress map. Empty means not sorted into a unit yet.
    unit: text("unit").notNull().default(""),
    // Who added it: the starter graph, the AI while splitting an exam, or the student.
    source: text("source").notNull().default("student"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("skills_course_name_unique").on(t.courseId, t.name)],
);

// "Skill A needs skill B" pairs. Both skills belong to the same course.
export const skillPrerequisites = pgTable(
  "skill_prerequisites",
  {
    skillId: uuid("skill_id")
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
    requiresSkillId: uuid("requires_skill_id")
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.skillId, t.requiresSkillId] })],
);

export const questionStatus = pgEnum("question_status", ["draft", "reviewed"]);

// Where a question came from: an uploaded exam, or written by the AI as a
// smaller practice problem for one skill (the smaller-problem loop).
export const questionOrigin = pgEnum("question_origin", ["exam", "practice"]);

// Answers that code can check exactly, with no AI.
export const answerKind = pgEnum("answer_kind", ["none", "dfa", "nfa", "regex"]);

// One question from an uploaded document. Drafts come from the AI; the
// student reviews and corrects them before they count as part of the bank.
export const questions = pgTable(
  "questions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    // The question's number as printed, such as "3" or "2b".
    label: text("label").notNull(),
    // Markdown, with LaTeX math between $ signs.
    prompt: text("prompt").notNull(),
    points: real("points"),
    topic: text("topic"),
    status: questionStatus("status").notNull().default("draft"),
    origin: questionOrigin("origin").notNull().default("exam"),
    // For a practice question: the question whose step it helps with.
    sourceQuestionId: uuid("source_question_id").references((): AnyPgColumn => questions.id, {
      onDelete: "set null",
    }),
    // An exact answer key in the text format of src/automata.ts, when there is one.
    answerKind: answerKind("answer_kind").notNull().default("none"),
    answerKey: text("answer_key").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("questions_owner_idx").on(t.ownerId),
    index("questions_document_idx").on(t.documentId, t.position),
  ],
);

// One line of a question's solution outline, in order. Decoys are plausible
// wrong lines, mixed in when the student orders the outline (milestone 3).
export const steps = pgTable(
  "steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    questionId: uuid("question_id")
      .notNull()
      .references(() => questions.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    isDecoy: boolean("is_decoy").notNull().default(false),
    // The short outline line, such as "Assume, for contradiction, that ..."
    outline: text("outline").notNull(),
    // The full work for this step (empty for decoys). Markdown with LaTeX.
    work: text("work").notNull().default(""),
  },
  (t) => [index("steps_question_idx").on(t.questionId, t.position)],
);

// Which skills each step uses.
export const stepSkills = pgTable(
  "step_skills",
  {
    stepId: uuid("step_id")
      .notNull()
      .references(() => steps.id, { onDelete: "cascade" }),
    skillId: uuid("skill_id")
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.stepId, t.skillId] }), index("step_skills_skill_idx").on(t.skillId)],
);

// The solving stages, then done. "unit" is a quick first step where the student
// checks off which units of the course the question uses.
export const attemptStage = pgEnum("attempt_stage", ["unit", "unpack", "outline", "setup", "solve", "check", "done"]);

// One try at a question. A smaller problem tried while stuck is an attempt
// whose parent is the attempt it came from (at most two levels deep).
export const attempts = pgTable(
  "attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    questionId: uuid("question_id")
      .notNull()
      .references(() => questions.id, { onDelete: "cascade" }),
    parentAttemptId: uuid("parent_attempt_id").references((): AnyPgColumn => attempts.id, { onDelete: "cascade" }),
    // In the parent attempt: which solution step (counting real steps from 0) was hard.
    parentStep: integer("parent_step"),
    // The skill the smaller problem practices.
    focusSkillId: uuid("focus_skill_id").references(() => skills.id, { onDelete: "set null" }),
    depth: integer("depth").notNull().default(0),
    stage: attemptStage("stage").notNull().default("unpack"),
    // The unit step still has to be answered before stage 1. Set when an
    // attempt starts with that step; attempts from before it existed skip it.
    unitPending: boolean("unit_pending").notNull().default(false),
    // Stage 1 notes, pinned at the side for the rest of the question.
    goalNote: text("goal_note").notNull().default(""),
    givensNote: text("givens_note").notNull().default(""),
    // Stage 2: the outline was put in order, or the student chose to see it.
    outlineDone: boolean("outline_done").notNull().default(false),
    outlineRevealed: boolean("outline_revealed").notNull().default(false),
    // Whether decoy lines are mixed into the outline bank. Off the first time a
    // student sees a question's outline, on once they've seen the right order.
    withDecoys: boolean("with_decoys").notNull().default(true),
    // How sure the student felt at the end, 1 (guessing) to 4 (certain).
    confidence: integer("confidence"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    index("attempts_owner_question_idx").on(t.ownerId, t.questionId),
    index("attempts_parent_idx").on(t.parentAttemptId),
  ],
);

export const verdict = pgEnum("verdict", ["correct", "partly", "incorrect", "unchecked"]);

// What the student did at a stage, and the feedback they got: typed notes, an
// outline order, typed or photographed work, a hint they asked for.
export const stageResponses = pgTable(
  "stage_responses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    attemptId: uuid("attempt_id")
      .notNull()
      .references(() => attempts.id, { onDelete: "cascade" }),
    stage: attemptStage("stage").notNull(),
    // Which solution step, counting real (not decoy) steps from 0. Null for whole-question stages.
    stepPosition: integer("step_position"),
    // submit: the student's work. hint: a hint they asked for. reveal: they chose to see the outline.
    kind: text("kind").notNull(),
    text: text("text").notNull().default(""),
    // A photo of handwritten work, in S3. Built from IDs only.
    photoKey: text("photo_key"),
    verdict: verdict("verdict").notNull().default("unchecked"),
    feedback: text("feedback").notNull().default(""),
    // The common mistake the tutor saw in work that wasn't right: a key in
    // src/mistakes.ts. Null when none clearly fit. It opens a Focus Mode lesson.
    mistake: text("mistake"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("stage_responses_attempt_idx").on(t.attemptId, t.createdAt)],
);

export const evidenceOutcome = pgEnum("evidence_outcome", ["correct", "partly", "incorrect"]);

// One piece of evidence about one skill: how the student did on a solve step
// that uses it, the first time that step was checked in an attempt. A hint or a
// smaller problem asked for before the step was checked counts as incorrect.
// Mastery estimates and review dates are computed from these rows and the
// finished attempts, never stored, so they always match the history.
export const skillEvidence = pgTable(
  "skill_evidence",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    attemptId: uuid("attempt_id")
      .notNull()
      .references(() => attempts.id, { onDelete: "cascade" }),
    skillId: uuid("skill_id")
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
    // The solve step, counting real steps from 0.
    stepPosition: integer("step_position").notNull(),
    outcome: evidenceOutcome("outcome").notNull(),
    // check: the tutor's verdict. hint: asked for a hint first. smaller: branched to a smaller problem first.
    source: text("source").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("skill_evidence_step_unique").on(t.attemptId, t.stepPosition, t.skillId),
    index("skill_evidence_owner_idx").on(t.ownerId, t.skillId),
  ],
);

// One week of the course's syllabus, for study-along mode. Read from an
// uploaded syllabus by the AI, then corrected by the student.
export const syllabusWeeks = pgTable(
  "syllabus_weeks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    week: integer("week").notNull(),
    // The week's first class day. The week counts as taught from then on.
    startsOn: date("starts_on", { mode: "string" }),
    title: text("title").notNull().default(""),
    topics: text("topics").notNull().default(""),
  },
  (t) => [unique("syllabus_weeks_course_week_unique").on(t.courseId, t.week)],
);

// Which skills each syllabus week teaches.
export const syllabusWeekSkills = pgTable(
  "syllabus_week_skills",
  {
    weekId: uuid("week_id")
      .notNull()
      .references(() => syllabusWeeks.id, { onDelete: "cascade" }),
    skillId: uuid("skill_id")
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.weekId, t.skillId] })],
);

// An upcoming exam, from the syllabus or added by the student. The next one
// sets cram mode's deadline and pulls reviews forward to land before it.
export const courseExams = pgTable(
  "course_exams",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    // The last syllabus week the exam covers. Null means everything so far.
    throughWeek: integer("through_week"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("course_exams_course_idx").on(t.courseId, t.date)],
);

// Points per skill from an uploaded grading rubric or point breakdown, read by
// the AI and corrected by the student. Cram mode ranks skills by these first.
export const rubricWeights = pgTable(
  "rubric_weights",
  {
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    skillId: uuid("skill_id")
      .notNull()
      .references(() => skills.id, { onDelete: "cascade" }),
    points: real("points").notNull(),
  },
  (t) => [primaryKey({ columns: [t.documentId, t.skillId] })],
);

// A notation symbol the student defined in their own words during unpack
// (src/symbols.ts lists them). After writing, they see the reference meaning
// and mark whether theirs matched; null until they mark it. Their marks decide
// which symbols stop being asked. Self-marks aren't mastery evidence.
export const symbolDefinitions = pgTable(
  "symbol_definitions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    attemptId: uuid("attempt_id")
      .notNull()
      .references(() => attempts.id, { onDelete: "cascade" }),
    // The symbol's key in src/symbols.ts, such as "subseteq".
    symbol: text("symbol").notNull(),
    text: text("text").notNull(),
    matched: boolean("matched"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("symbol_definitions_attempt_symbol_unique").on(t.attemptId, t.symbol),
    index("symbol_definitions_owner_idx").on(t.ownerId, t.symbol),
  ],
);

// Focus Mode: a short lesson on the mistake behind a wrong step (src/mistakes.ts
// has the lessons), one per mistake in an attempt. Kept apart from mastery
// evidence: a lesson neither raises nor lowers mastery.
export const focusSessions = pgTable(
  "focus_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    attemptId: uuid("attempt_id")
      .notNull()
      .references(() => attempts.id, { onDelete: "cascade" }),
    // The work the lesson was opened from.
    responseId: uuid("response_id")
      .notNull()
      .references(() => stageResponses.id, { onDelete: "cascade" }),
    // The mistake's key in src/mistakes.ts.
    mistake: text("mistake").notNull(),
    // Where the student is in the lesson.
    part: text("part").$type<FocusPart>().notNull().default("quick"),
    // 0 the first time through; 1 once the idea is being explained another way.
    round: integer("round").notNull().default(0),
    // Every answer given in the lesson, oldest first.
    answers: jsonb("answers").$type<FocusAnswer[]>().notNull().default([]),
    // Whether the problem done alone was right in the end. Null until finished.
    passed: boolean("passed"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [unique("focus_sessions_attempt_mistake_unique").on(t.attemptId, t.mistake)],
);

/** A quick question, the explanation, a problem with help, a problem alone. */
export type FocusPart = "quick" | "explain" | "guided" | "alone" | "done";

export type FocusAnswer = {
  part: "quick" | "guided" | "alone";
  round: number;
  /** The number of the choice (null for "I'm not sure"), or the text written. */
  answer: number | string | null;
  verdict: (typeof verdict.enumValues)[number];
  feedback: string;
};

export type User = typeof users.$inferSelect;
export type Document = typeof documents.$inferSelect;
export type Course = typeof courses.$inferSelect;
export type Skill = typeof skills.$inferSelect;
export type Question = typeof questions.$inferSelect;
export type Step = typeof steps.$inferSelect;
export type Attempt = typeof attempts.$inferSelect;
export type StageResponse = typeof stageResponses.$inferSelect;
export type SkillEvidence = typeof skillEvidence.$inferSelect;
export type FocusSession = typeof focusSessions.$inferSelect;
export type SymbolDefinition = typeof symbolDefinitions.$inferSelect;
export type SyllabusWeek = typeof syllabusWeeks.$inferSelect;
export type CourseExam = typeof courseExams.$inferSelect;
