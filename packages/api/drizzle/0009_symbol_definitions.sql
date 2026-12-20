CREATE TABLE "symbol_definitions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"symbol" text NOT NULL,
	"text" text NOT NULL,
	"matched" boolean,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "symbol_definitions_attempt_symbol_unique" UNIQUE("attempt_id","symbol")
);
--> statement-breakpoint
ALTER TABLE "symbol_definitions" ADD CONSTRAINT "symbol_definitions_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "symbol_definitions" ADD CONSTRAINT "symbol_definitions_attempt_id_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "symbol_definitions_owner_idx" ON "symbol_definitions" USING btree ("owner_id","symbol");