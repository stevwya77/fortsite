ALTER TABLE "skills" ADD COLUMN "unit" text DEFAULT '' NOT NULL;--> statement-breakpoint
-- Sort skills from the starter graph into its units. Skills the AI or the student added stay unsorted.
UPDATE "skills" SET "unit" = 'Sets, functions and relations' WHERE "source" = 'starter' AND "name" IN ('Set notation', 'Proving set relationships', 'Functions', 'Binary relations', 'Graphs', 'Cardinality and diagonalization');--> statement-breakpoint
UPDATE "skills" SET "unit" = 'Logic' WHERE "source" = 'starter' AND "name" IN ('Propositional logic', 'First-order logic');--> statement-breakpoint
UPDATE "skills" SET "unit" = 'Proof techniques' WHERE "source" = 'starter' AND "name" IN ('Reading definitions', 'Direct proof', 'Proof by contradiction', 'Proof by contrapositive', 'Universal and existential claims', 'Mathematical induction', 'Pigeonhole principle');--> statement-breakpoint
UPDATE "skills" SET "unit" = 'Regular languages' WHERE "source" = 'starter' AND "name" IN ('DFAs', 'NFAs', 'Regular expressions', 'Closure properties', 'Nonregular languages');--> statement-breakpoint
UPDATE "skills" SET "unit" = 'Grammars and Turing machines' WHERE "source" = 'starter' AND "name" IN ('Context-free grammars', 'Turing machines');--> statement-breakpoint
UPDATE "skills" SET "unit" = 'Computability and complexity' WHERE "source" = 'starter' AND "name" IN ('Decidability and recognizability', 'Undecidability by self-reference', 'P and NP', 'Polynomial-time reductions');
