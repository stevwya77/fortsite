ALTER TYPE "public"."attempt_stage" ADD VALUE 'unit' BEFORE 'unpack';--> statement-breakpoint
ALTER TABLE "attempts" ADD COLUMN "unit_pending" boolean DEFAULT false NOT NULL;