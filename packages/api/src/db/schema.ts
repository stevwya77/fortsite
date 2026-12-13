import {
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

// Milestone 1 tables. The rest of the data model (questions, steps, skills,
// attempts, mastery) arrives with the milestones that use it.

// One row per student. Name and email stay with the sign-in provider (Clerk);
// the app only keeps the provider's user ID.
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  authUserId: text("auth_user_id").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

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
    // S3 key. Built from IDs only, so file names never end up in storage paths.
    fileKey: text("file_key").notNull().unique(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("documents_owner_idx").on(t.ownerId, t.createdAt)],
);

export type User = typeof users.$inferSelect;
export type Document = typeof documents.$inferSelect;
