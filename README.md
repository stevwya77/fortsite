# Fortsite

A Bun monorepo for Fortsite — SST v3 on AWS with a Hono API, React frontend, and S3 file storage.

## Stack

- **[SST v3](https://sst.dev)** — infrastructure and deployment on AWS
- **[Bun](https://bun.sh)** — package manager and runtime
- **[Hono](https://hono.dev)** — API (Lambda)
- **[React + Vite](https://vite.dev)** — frontend
- **[Tailwind CSS v4](https://tailwindcss.com)** + **[shadcn/ui](https://ui.shadcn.com)** — UI

## Local development (no AWS)

```bash
bun install
bun run dev
```

This starts:

- **Frontend** at http://localhost:5173
- **API** at http://localhost:3000

Run them individually with `bun run dev:frontend` or `bun run dev:api`.

## Testing

```bash
bun run test
```

API tests live in `packages/api/src/app.test.ts` and run with Bun's built-in test runner. They pass a fake storage object to `createApp`, so they need no AWS credentials and write nothing to disk.

## AWS deployment

Requires AWS credentials (`aws configure` or `AWS_PROFILE`).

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
│   ├── storage.ts      # S3 bucket (ExamFiles)
│   └── web.ts          # Static site (frontend)
├── packages/
│   ├── api/            # Hono API → Lambda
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

Production stages use `removal: "retain"` and are protected from accidental removal.

## API routes

- `GET /health` — health check
- `POST /exams` — upload an exam file (multipart) or register an existing `fileUrl` (JSON)

## Auth

Auth is not wired in yet. The plan is to add [Clerk](https://clerk.com) to `packages/frontend` and verify its session tokens in the API. Clerk's agent skills can be installed from [clerk/skills](https://github.com/clerk/skills) when that work starts.

## Learn more

- [SST docs](https://sst.dev/docs)
- [Hono AWS Lambda adapter](https://hono.dev/docs/getting-started/aws-lambda)
