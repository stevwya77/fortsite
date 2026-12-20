CREATE TYPE "public"."study_mode" AS ENUM('study_along', 'cram');--> statement-breakpoint
CREATE TABLE "course_exams" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"course_id" uuid NOT NULL,
	"name" text NOT NULL,
	"date" date NOT NULL,
	"through_week" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rubric_weights" (
	"document_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	"points" real NOT NULL,
	CONSTRAINT "rubric_weights_document_id_skill_id_pk" PRIMARY KEY("document_id","skill_id")
);
--> statement-breakpoint
CREATE TABLE "syllabus_week_skills" (
	"week_id" uuid NOT NULL,
	"skill_id" uuid NOT NULL,
	CONSTRAINT "syllabus_week_skills_week_id_skill_id_pk" PRIMARY KEY("week_id","skill_id")
);
--> statement-breakpoint
CREATE TABLE "syllabus_weeks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"course_id" uuid NOT NULL,
	"week" integer NOT NULL,
	"starts_on" date,
	"title" text DEFAULT '' NOT NULL,
	"topics" text DEFAULT '' NOT NULL,
	CONSTRAINT "syllabus_weeks_course_week_unique" UNIQUE("course_id","week")
);
--> statement-breakpoint
ALTER TABLE "courses" ADD COLUMN "mode" "study_mode" DEFAULT 'study_along' NOT NULL;--> statement-breakpoint
ALTER TABLE "course_exams" ADD CONSTRAINT "course_exams_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rubric_weights" ADD CONSTRAINT "rubric_weights_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rubric_weights" ADD CONSTRAINT "rubric_weights_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "syllabus_week_skills" ADD CONSTRAINT "syllabus_week_skills_week_id_syllabus_weeks_id_fk" FOREIGN KEY ("week_id") REFERENCES "public"."syllabus_weeks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "syllabus_week_skills" ADD CONSTRAINT "syllabus_week_skills_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "syllabus_weeks" ADD CONSTRAINT "syllabus_weeks_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "course_exams_course_idx" ON "course_exams" USING btree ("course_id","date");