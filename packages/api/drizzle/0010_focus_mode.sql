CREATE TABLE "focus_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"attempt_id" uuid NOT NULL,
	"response_id" uuid NOT NULL,
	"mistake" text NOT NULL,
	"part" text DEFAULT 'quick' NOT NULL,
	"round" integer DEFAULT 0 NOT NULL,
	"answers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"passed" boolean,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "focus_sessions_attempt_mistake_unique" UNIQUE("attempt_id","mistake")
);
--> statement-breakpoint
ALTER TABLE "stage_responses" ADD COLUMN "mistake" text;--> statement-breakpoint
ALTER TABLE "focus_sessions" ADD CONSTRAINT "focus_sessions_attempt_id_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "focus_sessions" ADD CONSTRAINT "focus_sessions_response_id_stage_responses_id_fk" FOREIGN KEY ("response_id") REFERENCES "public"."stage_responses"("id") ON DELETE cascade ON UPDATE no action;