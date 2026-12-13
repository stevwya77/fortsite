import {
  boolean,
  index,
  integer,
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
// skills, questions, steps). Attempts and mastery arrive with milestones 3-4.
// For now every course belongs to one student and is private to them.

// One row per student. Name and email stay with the sign-in provider (Clerk);
// the app only keeps the provider's user ID.
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  authUserId: text("auth_user_id").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// A course a student studies, such as Stanford CS103. Owns its skill graph.
export const courses = pgTable(
  "courses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    term: text("term"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("courses_owner_idx").on(t.ownerId)],
);

export const extractionStatus = pgEnum("extraction_status", ["idle", "running", "done", "failed"]);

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
// progress pyramid (foundations); higher layers build on lower ones.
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

export type User = typeof users.$inferSelect;
export type Document = typeof documents.$inferSelect;
export type Course = typeof courses.$inferSelect;
export type Skill = typeof skills.$inferSelect;
export type Question = typeof questions.$inferSelect;
export type Step = typeof steps.$inferSelect;
