# Fortsite

A Bun monorepo for Fortsite — SST v3 on AWS with a Hono API, React frontend, and S3 file storage.

## Stack

- **[SST v3](https://sst.dev)** — infrastructure and deployment on AWS
- **[Bun](https://bun.sh)** — package manager and runtime
- **[Hono](https://hono.dev)** — API (Lambda)
- **[React + Vite](https://vite.dev)** — frontend
- **[Tailwind CSS v4](https://tailwindcss.com)** + **[shadcn/ui](https://ui.shadcn.com)** — UI
- **[Clerk](https://clerk.com)** — sign-in
- **[Neon](https://neon.tech) Postgres** + **[Drizzle](https://orm.drizzle.team)** — database (embedded [PGlite](https://pglite.dev) locally)

## Local development (no AWS)

Sign-in uses Clerk even locally, so create a free Clerk development instance first, then:

```bash
bun install
cp packages/api/.env.example packages/api/.env                  # CLERK_SECRET_KEY
cp packages/frontend/.env.example packages/frontend/.env.local  # VITE_CLERK_PUBLISHABLE_KEY
bun run dev
```

The local API uses an embedded Postgres (PGlite) and saves data and uploads under `packages/api/.local/`. The Vite dev server proxies `/api` to the API.

This starts:

- **Frontend** at http://localhost:5173
- **API** at http://localhost:3000

Run them individually with `bun run dev:frontend` or `bun run dev:api`.

## Testing

```bash
bun run test
```

API tests live in `packages/api/src/app.test.ts` and run with Bun's built-in test runner. They use an in-memory Postgres (PGlite) with the real migrations, plus fake storage and fake sign-in, so they need no AWS, Clerk or network.

## AWS deployment

Requires AWS credentials (`aws configure` or `AWS_PROFILE`). Set the secrets once per stage:

```bash
bunx sst secret set ClerkSecretKey sk_...
bunx sst secret set ClerkPublishableKey pk_...
bunx sst secret set DatabaseUrl 'postgresql://...'   # Neon pooled connection string
bun run db:migrate                                   # apply migrations to that database
```

Then:

```bash
bun run dev:sst     # SST live dev (deploys to your personal stage)
bun run deploy      # build API + deploy to AWS
bun run remove      # tear down the stage
```

## Project structure

```
fortsite/
├── infra/              # SST infrastructure
│   ├── api.ts          # Hono Lambda + URL
│   ├── secrets.ts      # Clerk keys, database URL
│   ├── storage.ts      # S3 bucket (ExamFiles)
│   └── web.ts          # Static site (frontend)
├── packages/
│   ├── api/            # Hono API → Lambda
│   │   ├── drizzle/    # SQL migrations (bun run db:generate)
│   │   └── src/db/     # schema and connections
│   └── frontend/       # React + Vite app
├── scripts/
│   └── dev-local.ts    # runs api + frontend locally
└── sst.config.ts
```

## Infrastructure

| Resource | File | Description |
|---|---|---|
| `ExamFiles` | `infra/storage.ts` | Private S3 bucket for exam files |
| `Api` | `infra/api.ts` | Lambda function with a public URL |
| `Frontend` | `infra/web.ts` | Static site for `packages/frontend` |
| `ClerkSecretKey`, `ClerkPublishableKey`, `DatabaseUrl` | `infra/secrets.ts` | Per-stage secrets |

Production stages use `removal: "retain"` and are protected from accidental removal.

## API routes

Every route except `/health` needs a Clerk session token (`Authorization: Bearer <token>`) and only touches the signed-in student's data.

- `GET /health` — health check (no sign-in)
- `GET /me` — the signed-in student (created on first visit)
- `DELETE /me` — delete all of the student's files, data and Clerk account
- `GET /documents` — list the student's uploaded files
- `POST /documents` — upload a PDF or image (multipart: `file`, `title`, `kind`, `year`), up to 4 MB
- `GET /documents/:id` — one file, with a link that expires in 5 minutes
- `DELETE /documents/:id` — delete one file

## Privacy

- The database stores only Clerk's user ID; names and emails stay in Clerk.
- Files are stored under `users/<id>/documents/<id>` in a private bucket, so file names never appear in storage paths.
- Another student's document returns the same 404 as a missing one.
- Schema changes: edit `packages/api/src/db/schema.ts`, then `bun run db:generate`.

## Learn more

- [SST docs](https://sst.dev/docs)
- [Hono AWS Lambda adapter](https://hono.dev/docs/getting-started/aws-lambda)
