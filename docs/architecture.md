# Architecture

Fortsite is a small web app: a React site in the browser, one API function on AWS Lambda, a Postgres database at Neon, a private S3 bucket for files, Clerk for sign-in, and an AI for reading exams: Google's Gemini on its free tier for now, Claude once there's a paid key. Everything the browser does goes through the API, which is where the privacy rules are enforced.

```mermaid
flowchart LR
  Browser["Browser<br/>React site on CloudFront"]
  Clerk["Clerk<br/>sign-in, names, emails"]
  API["API<br/>Hono on AWS Lambda"]
  DB[("Neon Postgres<br/>users, documents, question bank")]
  S3[("S3 bucket<br/>uploaded files")]
  AI["Gemini (free) or Claude<br/>splits exams into questions"]

  Browser -- "sign in" --> Clerk
  Browser -- "requests + sign-in token" --> API
  API -- "checks token" --> Clerk
  API --> DB
  API --> S3
  API -- "exam file + skill names" --> AI
  Browser -. "5-minute file link" .-> S3
```

The browser never talks to the database or the AI directly. The only direct trip to S3 is opening a file, through a signed link the API hands out that expires after 5 minutes.

## Pieces

| Piece | Tool | Where | Code |
| --- | --- | --- | --- |
| Website | React, Vite, Tailwind, shadcn/ui | CloudFront (static files) | `packages/frontend` |
| API | Hono | AWS Lambda, us-east-2 | `packages/api/src/app.ts` |
| Sign-in | Clerk | Clerk's servers | `packages/api/src/auth.ts`, `ClerkProvider` in the frontend |
| Database | Postgres via Drizzle ORM | Neon, us-east-2 | `packages/api/src/db/` |
| File storage | S3 (private bucket) | AWS, us-east-2 | `packages/api/src/storage.ts`, `infra/storage.ts` |
| AI | Gemini 3.8 Flash (free tier) now; Claude Opus 5.5 when `AnthropicApiKey` is set | Google / Anthropic | `packages/api/src/extract.ts` |
| Infrastructure | SST v3 | your AWS account | `sst.config.ts`, `infra/` |

Locally, the same API runs with an embedded Postgres (PGlite) and saves files to a folder, so only Clerk and the AI need the internet. The tests use the same embedded Postgres with fake sign-in, fake storage and a fake AI, so they need no network at all.

## How a request is checked

1. The browser gets a short-lived token (60 seconds) from Clerk and sends it as `Authorization: Bearer …`.
2. The API checks the token's signature with Clerk. If it's missing or invalid, the answer is `401 Sign in required`. This applies to every route except `GET /health`, including routes that don't exist.
3. The API looks up the student's row by their Clerk ID, creating it on the first visit.
4. Every database query filters on that student's ID. Another student's document returns the same `404` as a missing one, so IDs reveal nothing.

## API routes

| Route | What it does |
| --- | --- |
| `GET /health` | Health check, no sign-in |
| `GET /me` | The signed-in student (created on first visit) |
| `DELETE /me` | Deletes the student's files, database rows and Clerk account |
| `GET /documents` | Lists the student's uploads |
| `POST /documents` | Uploads a PDF or image, up to 4 MB (`file`, `title`, `kind`, `year`) |
| `GET /documents/:id` | One upload, with a file link that expires in 5 minutes |
| `PATCH /documents/:id` | Renames an upload or moves it to another course (`title`, `courseId`) |
| `DELETE /documents/:id` | Deletes one upload and its file |
| `POST /documents/:id/extract` | Has the AI split the upload into draft questions (see below) |
| `GET /documents/:id/questions` | The questions found in one upload, with steps and skill tags |
| `GET /courses` | Lists the student's courses, and the starter skill graphs on offer |
| `POST /courses` | Creates a course (`name`, `term`, optional `starter: "cs103"`) |
| `GET /courses/:id` | One course with its skills and their prerequisites |
| `DELETE /courses/:id` | Deletes a course and its skills; its uploads and questions stay |
| `POST /courses/:id/skills` | Adds a skill (`name`, `description`, `layer` 1 to 6, `requires`) |
| `GET /courses/:id/questions` | The course's question bank, optionally `?skillId=` |
| `PATCH /skills/:id` | Edits a skill |
| `DELETE /skills/:id` | Deletes a skill and its tags |
| `GET /questions/:id` | One question with its steps |
| `PUT /questions/:id` | Saves a reviewed or corrected question and all its steps |
| `DELETE /questions/:id` | Deletes one question |

Uploads are capped at 4 MB because Lambda limits request size. Larger files will need direct-to-S3 uploads later.

## Splitting an exam into questions

1. The student picks **Split into questions** on an upload that belongs to a course.
2. The API marks the upload `running`, reads the file from S3 and sends it to the AI with the course name and its current skill names. Nothing about the student goes with it.
3. The AI returns structured JSON (checked against a schema): each question's text, points and topic; 2 to 8 solution steps, each with an outline line, the full work and 1 to 3 skill names; and 2 or 3 decoy outline lines. It reuses existing skills where it can and proposes new ones with a layer and prerequisites.
4. The API saves everything as **draft** questions and marks the upload `done` (or `failed`, with a message safe to show).
5. The student reviews each question: **Looks right** marks it reviewed, **Edit** fixes the text, reorders steps, changes skill tags or decoys.

Splitting again replaces the drafts but keeps reviewed questions. The request waits for the AI, which usually takes 1 to 3 minutes, so the Lambda timeout is 10 minutes. The browser doesn't wait on that request; it checks the upload's status every 5 seconds. If a run is still `running` after 12 minutes it's treated as crashed and can be restarted.

## Data model

| Table | Holds |
| --- | --- |
| `users` | One row per student: an internal ID and Clerk's user ID. No name or email. |
| `courses` | A student's course, such as CS103: name and term |
| `documents` | Each upload: owner, course, kind (exam, practice exam, syllabus, rubric, other), title, year, file location, type, size, and AI split status |
| `skills` | One small skill in a course: name, description, pyramid layer (1 is the foundation) and who added it (starter graph, AI or student) |
| `skill_prerequisites` | "Skill A builds on skill B" pairs |
| `questions` | One question from an upload: number, text (Markdown with LaTeX), points, topic, and draft or reviewed |
| `steps` | One line of a question's solution, in order: outline line and full work. Decoy lines are steps marked `is_decoy`. |
| `step_skills` | Which skills each step uses |

For now every course belongs to one student, so the question bank is private like everything else. New courses can start from a starter skill graph (CS103's has 26 skills in 6 layers, from its public topic list) that the AI and the student then grow.

Files are stored in S3 under `users/<user id>/documents/<document id>`. The original file name is never part of the path. Deleting a user deletes their courses, skills, documents and questions (database cascade) and their whole S3 folder.

Still to come: per-student data (attempts, stage-by-stage responses, skill mastery, review schedule), syllabus weeks and exam weights. Each table arrives with the milestone that uses it.

### Changing the schema

1. Edit `packages/api/src/db/schema.ts`.
2. Run `bun run db:generate` to write a new SQL file to `packages/api/drizzle/`. Commit it.
3. Tests and local dev apply it automatically. For AWS, run `bun run db:migrate` (with `AWS_PROFILE` set).

## Roadmap

1. **Foundations** (done): sign-in, database, every route checks who is asking.
2. **Question bank** (done): AI splits uploaded exams into questions, solution steps and skills, which you review.
3. **Solving flow:** five stages per question (unpack, outline, set up, solve, check), with step-level feedback and hints.
4. **Mastery and reviews:** per-skill mastery, spaced review scheduling, the progress pyramid.
5. **Modes:** cram mode (ranked by exam weight) and study-along mode (from a syllabus).
6. **Engagement:** exam readiness estimate, "crack repaired" moments, reminders without penalties.
