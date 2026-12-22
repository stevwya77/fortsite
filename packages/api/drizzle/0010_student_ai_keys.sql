CREATE TYPE "public"."ai_provider" AS ENUM('claude', 'gemini');--> statement-breakpoint
CREATE TABLE "student_ai_keys" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"provider" "ai_provider" NOT NULL,
	"sealed_key" text NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "student_ai_keys" ADD CONSTRAINT "student_ai_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;