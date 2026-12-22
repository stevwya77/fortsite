# Fortsite: notes for Claude Code

A study app that breaks exam questions into the skills behind them. The first course is Stanford CS103. Read `docs/architecture.md` for how the pieces fit, and `docs/privacy.md` for rules every change must keep.

## Commands

```bash
bun install
bun run dev          # local API (:3000) + frontend (:5173). Needs Clerk keys in .env files
bun run dev:offline  # same, with the local dev sign-in instead of Clerk: no keys, no internet
bun run seed         # made-up CS103-style course, questions and history for the dev student (stop the API first; --reset starts over)
bun run test         # API tests (bun test, embedded Postgres, no network)
bun run build:api    # bundle the Lambda handler
(cd packages/frontend && bun run build && bun run lint)
bun run check:mistakes  # 30 made-up answers through the real AI: does it name the right mistake? Needs an AI key, uses about 30 calls
bun run db:generate  # after editing packages/api/src/db/schema.ts; commit the new SQL file
```

Before finishing a change, run `bun run test`, a typecheck (`cd packages/api && bunx tsc --noEmit -p .`), and the frontend build.

Deploying (`bun run deploy`, `bun run db:migrate`) needs `export AWS_PROFILE=fortsite` and a current `aws login`. See `docs/setup.md`. Don't deploy unless asked.

## Layout

- `packages/api/src/app.ts`: puts the API together: the sign-in check, error handling and the route files. `createApp({ db, storage, auth, extractor, tutor })` takes its dependencies, so tests pass fakes.
- `packages/api/src/routes/`: one file per resource (`users`, `documents`, `courses`, `skills`, `questions`, `plan`, `progress`, `home`), plus `extraction.ts`, which splits a document with the AI and saves the drafts. Each exports a `...Routes(app, deps)` function that `app.ts` calls after the sign-in check.
- `packages/api/src/ai.ts`: the only code that calls an AI. `createAi` makes one structured-output call on Claude if `ANTHROPIC_API_KEY` is set, else Gemini's free tier if `GEMINI_API_KEY` is, and throws `AiError` with a reason. Model names live here.
- `packages/api/src/extract.ts`: splits an exam into questions, steps and skills through `ai.ts`, in batches when `src/pdf-split.ts` (plain code, no AI) can find the numbered questions in a PDF. `createApp` takes it as `extractor`, so tests use a fake. `src/starter-skills.ts`: the CS103 starter skill graph.
- `packages/api/src/practice/`: the solving flow. `routes.ts` has the endpoints; every one that works on an attempt uses the `requireOpenAttempt` middleware, which checks the owner and that it isn't finished, and loads its question. `attempts.ts` finds, starts and loads attempts, `grading.ts` grades (no database), `evidence.ts` records mastery evidence and works out what a finished attempt changed, `responses.ts` saves stage responses, `problems.ts` finds or writes smaller problems, `photos.ts` cleans up photos, `focus.ts` runs a Focus Mode lesson (where it goes next, checking answers), and `view.ts` builds what the browser gets.
- `packages/api/src/mistakes.ts`: the common mistakes and their Focus Mode lessons, all plain content. The tutor names a mistake from this list when a step is wrong (`mistakesFor` narrows it to the question's skills). `src/check-mistakes.ts` measures how well it does.
- `src/tutor.ts`: the AI tutor that checks work and gives hints, also built on `ai.ts` and passed to `createApp` as `tutor` (tests use `fakeTutor()`). `packages/api/src/automata.ts`: exact DFA, NFA and regex checks, no AI. `src/symbols.ts`: finds notation symbols in a question for unpack's optional Define symbols section, no AI.
- `packages/api/src/learning/`: what the student knows and what to practice next, computed from history (nothing derived is stored). Five files are plain functions with no database: `mastery.ts` (knowledge tracing and FSRS review scheduling, plus `DAY_MS` and `isMastered`; use those rather than repeating them), `recommendations.ts` (`planNext`, `pickForSkill`), `scheduling.ts` (`buildStudyPlan`, which turns the study mode into what `planNext` may practice and how it ranks, exam weights, and the date helpers `isoDay`, `isIsoDate`, `daysBetween`, `studentToday`; use those for YYYY-MM-DD dates), `sessions.ts` (the Home page: study sessions that fit a length of time, and `homeState`, which picks its one main action) and `engagement.ts` (the readiness estimate, feedback notes on a finished question, the review reminder; no points, streaks or rankings, see `docs/decisions.md`). Two load their inputs: `history.ts` (`loadCourseStudy`, which the Home and Progress routes start from, `loadProgress`, `practiceCandidates`, `attemptRecords`, readiness) and `course-plan.ts` (syllabus weeks, exams, rubric weights, `studyPlan`).
- `packages/api/src/course-docs.ts`: the AI reading of a syllabus or rubric, offered through the extractor (`readSyllabus`, `readRubric`).
- `packages/api/src/queries.ts`: database helpers shared by the route files: the `owned*` lookups (course, document, question, skill; null means 404), `skillsInCourse`, `courseSkills`, `resolveSkills` (saves the AI's skill names), `insertSteps`, `groupBy`, `labelKey` (matches a question label however a split writes it, so a re-split doesn't add it twice). Use these rather than writing the query again. Save steps with `insertSteps` so a question's lines go in two queries, not one per row.
- `packages/api/src/auth.ts`: Clerk token check. `src/dev-auth.ts`: the offline dev sign-in (token `dev:<name>` is student `dev_<name>`), used only by `src/dev.ts` with `FORTSITE_DEV_AUTH=1`; the frontend side is `src/lib/auth.tsx`, which every component uses instead of `@clerk/react`. `src/seed.ts`: the made-up seed data. `src/storage.ts`: S3 and local file storage. `src/db/`: Drizzle schema, Neon connection, PGlite for local and tests.
- `packages/frontend/src/lib/api.ts`: `useApi()` adds the sign-in token to every request. `src/lib/use-action.ts`: `useAction()` gives a button its busy flag and error message. `src/lib/utils.ts`: shared formatting (`pct`, `plural`, `monthDay`, `shortDate`, `whenDue`, `localDate`, `localToday`, `bySkillOrder`, `weightSourceText`). `src/lib/math-text.ts`: fixes the AI's LaTeX delimiters before display.
- `packages/frontend/src/features/practice/`: the practice screen. `practice.tsx` is the frame, with a file per stage (`unit-stage.tsx`, `unpack-stage.tsx` and so on) and the parts they share (`work-panel.tsx`, `hint-button.tsx`, `feedback.tsx`). `focus-lesson.tsx` is the Focus Mode screen, which `practice.tsx` shows over the hidden question, and `lesson-offer.tsx` offers it. The other screens are in `src/components/`; `workspace.tsx` is the header, the pages and the running study session, and `home.tsx` is Home. Start any suggested question with `startPractice` (`src/lib/start-practice.ts`).
- A `TutorError` thrown in a route becomes a 502 with its message (`app.onError`), so routes don't catch it themselves.
- `infra/`: SST resources and secrets. `sst.config.ts`: app config.

## Offline coding sessions

Some sessions run on an offline machine: no internet, no AI and no real accounts. In those sessions:

- Use `bun run dev:offline` and `bun run seed`. Don't set `CLERK_SECRET_KEY`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY` or any other key.
- Don't call or change the AI code: `ai.ts`, `extract.ts`, `tutor.ts`, `course-docs.ts`. Build on the plain-code parts (`automata.ts`, `pdf-split.ts`, `learning/`). Tests use `fakeExtractor()` and `fakeTutor()`.
- Don't deploy, migrate a deployed database or run `sst` commands.
- Use made-up data only: no real exam questions, names or emails. New seed data goes in `src/seed.ts`.
- Dev sign-in must stay out of deployed code: never import `dev-auth.ts` from `index.ts`, and keep the frontend's dev branch behind `import.meta.env.DEV`. A test checks the API side.

## Rules

- **Every route except `/health` requires sign-in.** New route files are registered after the auth middleware in `app.ts`. Every query on student data must filter on the signed-in user's ID. Return 404 (not 403) for other people's records.
- Tests share helpers in `src/test-helpers.ts`. Add a test for each new route, including a second student who must not see the first student's data.
- Save things that belong together in one transaction. Mastery evidence goes in the same transaction as the work, hint or smaller problem it comes from (`recordEvidence` and `saveResponse` take the transaction). Keep AI calls, file storage and signed links outside it, and use only `tx` inside: the deployed API has one database connection, so a query on `db` there waits forever.
- Never log tokens, keys, connection strings or file contents. Never put names or emails in the database or in S3 keys.
- Keep secrets out of the repo. `.env` and `.env.local` are git-ignored, and deployed secrets live in `sst secret`. The repo is public.
- Schema changes go through `db:generate` migrations. Never edit an applied migration.

## Gotchas

- **AWS region is us-east-2 only.** The account's rules deny Lambda, S3 and SSM in other regions (`explicit deny in a service control policy`). Don't change the region in `sst.config.ts`.
- **Never enable IAM Identity Center** on this AWS account. It's an irreversible account conversion. Use `aws login` (see `docs/setup.md`).
- **`verifyToken` from `@clerk/backend` returns the token claims directly and throws on failure.** It does not return `{ data, errors }`. Its TypeScript types are loose, so check the runtime behavior.
- Splitting an exam waits for the AI inside the request (often 1 to 3 minutes), so the Lambda timeout is 10 minutes. The browser doesn't wait on it; it polls `GET /documents/:id` for `extractionStatus`.
- The tutor must never send the solution's `work` to the browser. `GET /attempts/:id` returns outline lines only, and decoys aren't marked. A test checks this. Decoys are left out of a student's first time through a question (`attempts.with_decoys`).
- Claude Opus 5.5 rejects `budget_tokens`, `thinking: {type: "disabled"}` and assistant prefill. Control depth with `output_config.effort`.
- `realStepCount` (queries.ts) is a correlated subquery on `questions.id`. Drizzle leaves column names unqualified in a select from one table with no join, so there the subquery's `id` binds to `steps.id` and counts 0. Use it only in a select with a join, or count steps directly.
- Uploads go through Lambda, which caps request bodies at about 6 MB, so the app allows 4 MB.
- The local API logs every request with `(with token)` or `(no token)` and the status code. Use that first when sign-in fails.
