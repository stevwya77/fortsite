CREATE TYPE "public"."answer_kind" AS ENUM('none', 'dfa', 'nfa', 'regex');--> statement-breakpoint
CREATE TYPE "public"."attempt_stage" AS ENUM('unpack', 'outline', 'setup', 'solve', 'check', 'done');--> statement-breakpoint
CREATE TYPE "public"."question_origin" AS ENUM('exam', 'practice');--> statement-breakpoint
CREATE TYPE "public"."verdict" AS ENUM('correct', 'partly', 'incorrect', 'unchecked');--> statement-breakpoint
CREATE TABLE "attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"parent_attempt_id" uuid,
	"parent_step" integer,
	"focus_skill_id" uuid,
	"depth" integer DEFAULT 0 NOT NULL,
	"stage" "attempt_stage" DEFAULT 'unpack' NOT NULL,
	"goal_note" text DEFAULT '' NOT NULL,
	"givens_note" text DEFAULT '' NOT NULL,
	"outline_done" boolean DEFAULT false NOT NULL,
	"outline_revealed" boolean DEFAULT false NOT NULL,
	"confidence" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "stage_responses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"attempt_id" uuid NOT NULL,
	"stage" "attempt_stage" NOT NULL,
	"step_position" integer,
	"kind" text NOT NULL,
	"text" text DEFAULT '' NOT NULL,
	"photo_key" text,
	"verdict" "verdict" DEFAULT 'unchecked' NOT NULL,
	"feedback" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "questions" ADD COLUMN "origin" "question_origin" DEFAULT 'exam' NOT NULL;--> statement-breakpoint
ALTER TABLE "questions" ADD COLUMN "source_question_id" uuid;--> statement-breakpoint
ALTER TABLE "questions" ADD COLUMN "answer_kind" "answer_kind" DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "questions" ADD COLUMN "answer_key" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_parent_attempt_id_attempts_id_fk" FOREIGN KEY ("parent_attempt_id") REFERENCES "public"."attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_focus_skill_id_skills_id_fk" FOREIGN KEY ("focus_skill_id") REFERENCES "public"."skills"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stage_responses" ADD CONSTRAINT "stage_responses_attempt_id_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attempts_owner_question_idx" ON "attempts" USING btree ("owner_id","question_id");--> statement-breakpoint
CREATE INDEX "attempts_parent_idx" ON "attempts" USING btree ("parent_attempt_id");--> statement-breakpoint
CREATE INDEX "stage_responses_attempt_idx" ON "stage_responses" USING btree ("attempt_id","created_at");--> statement-breakpoint
ALTER TABLE "questions" ADD CONSTRAINT "questions_source_question_id_questions_id_fk" FOREIGN KEY ("source_question_id") REFERENCES "public"."questions"("id") ON DELETE set null ON UPDATE no action;