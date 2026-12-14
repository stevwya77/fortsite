CREATE TYPE "public"."term_season" AS ENUM('winter', 'spring', 'summer', 'fall');--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "season" "term_season";--> statement-breakpoint
ALTER TABLE "courses" DROP COLUMN "term";