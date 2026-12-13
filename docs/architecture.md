# Architecture

Fortsite is a small web app: a React site in the browser, one API function on AWS Lambda, a Postgres database at Neon, a private S3 bucket for files, and Clerk for sign-in. Everything the browser does goes through the API, which is where the privacy rules are enforced.

```mermaid
flowchart LR
  Browser["Browser<br/>React site on CloudFront"]
  Clerk["Clerk<br/>sign-in, names, emails"]
  API["API<br/>Hono on AWS Lambda"]
  DB[("Neon Postgres<br/>users, documents")]
  S3[("S3 bucket<br/>uploaded files")]

  Browser -- "sign in" --> Clerk
  Browser -- "requests + sign-in token" --> API
  API -- "checks token" --> Clerk
  API --> DB
  API --> S3
  Browser -. "5-minute file link" .-> S3
```

The browser never talks to the database directly. The only direct trip to S3 is opening a file, through a signed link the API hands out that expires after 5 minutes.

## Pieces

| Piece | Tool | Where | Code |
| --- | --- | --- | --- |
| Website | React, Vite, Tailwind, shadcn/ui | CloudFront (static files) | `packages/frontend` |
| API | Hono | AWS Lambda, us-east-2 | `packages/api/src/app.ts` |
| Sign-in | Clerk | Clerk's servers | `packages/api/src/auth.ts`, `ClerkProvider` in the frontend |
| Database | Postgres via Drizzle ORM | Neon, us-east-2 | `packages/api/src/db/` |
| File storage | S3 (private bucket) | AWS, us-east-2 | `packages/api/src/storage.ts`, `infra/storage.ts` |
| Infrastructure | SST v3 | your AWS account | `sst.config.ts`, `infra/` |

Locally, the same API runs with an embedded Postgres (PGlite) and saves files to a folder, so only Clerk needs the internet. The tests use the same embedded Postgres with fake sign-in and fake storage, so they need no network at all.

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
| `DELETE /documents/:id` | Deletes one upload and its file |

Uploads are capped at 4 MB because Lambda limits request size. Larger files will need direct-to-S3 uploads later.

## Data model

Two tables exist so far:

| Table | Holds |
| --- | --- |
| `users` | One row per student: an internal ID and Clerk's user ID. No name or email. |
| `documents` | Each upload: owner, kind (exam, practice exam, syllabus, rubric, other), title, year, file location, type and size |

Files are stored in S3 under `users/<user id>/documents/<document id>`. The original file name is never part of the path. Deleting a user deletes their documents (database cascade) and their whole S3 folder.

The planned model adds course content (courses, questions, solution steps, skills and how they connect) and per-student data (attempts, stage-by-stage responses, skill mastery, review schedule). Each table arrives with the milestone that uses it.

### Changing the schema

1. Edit `packages/api/src/db/schema.ts`.
2. Run `bun run db:generate` to write a new SQL file to `packages/api/drizzle/`. Commit it.
3. Tests and local dev apply it automatically. For AWS, run `bun run db:migrate` (with `AWS_PROFILE` set).

## Roadmap

1. **Foundations** (done): sign-in, database, every route checks who is asking.
2. **Question bank:** AI splits uploaded exams into questions, solution steps and skills, which you review.
3. **Solving flow:** five stages per question (unpack, outline, set up, solve, check), with step-level feedback and hints.
4. **Mastery and reviews:** per-skill mastery, spaced review scheduling, the progress pyramid.
5. **Modes:** cram mode (ranked by exam weight) and study-along mode (from a syllabus).
6. **Engagement:** exam readiness estimate, "crack repaired" moments, reminders without penalties.
