# Fortsite

A Bun monorepo for Fortsite — an SST v3 app on AWS with a Hono API, React frontend, and shared packages.

## Stack

- **[SST v3](https://sst.dev)** — infrastructure and deployment on AWS
- **[Bun](https://bun.sh)** — package manager and runtime
- **[Hono](https://hono.dev)** — API framework (Lambda)
- **[React + Vite](https://vite.dev)** — frontend (`packages/frontend`)
- **[Tailwind CSS v4](https://tailwindcss.com)** + **[shadcn/ui](https://ui.shadcn.com)** — UI components

## Prerequisites

- [Bun](https://bun.sh) 1.x
- AWS credentials configured locally (`aws configure` or equivalent)
- Node.js 20+ (used by SST and the Lambda runtime)

## Getting started

```bash
bun install
bunx sst dev
```

SST starts a local dev environment and deploys your stage to AWS. When the API is ready, SST prints the function URL in the terminal.

Build the API before deploy (SST bundles from the compiled output):

```bash
cd packages/api
bun run build
```

Run the frontend locally:

```bash
cd packages/frontend
bun run dev
```

Deploy to AWS:

```bash
bunx sst deploy
```

Remove a non-production stage:

```bash
bunx sst remove
```

## Project structure

```
fortsite/
├── infra/              # SST infrastructure (split by resource)
│   ├── api.ts          # Hono Lambda function + URL
│   ├── storage.ts      # S3 bucket
│   └── web.ts          # Static site (frontend) — wire into sst.config.ts to enable
├── packages/
│   ├── api/            # Hono API, compiled to dist/ for Lambda
│   ├── frontend/       # React + Vite + Tailwind app
│   ├── core/           # Shared code and Vitest tests
│   ├── functions/      # Legacy Lambda handler (template)
│   └── scripts/        # One-off scripts via `sst shell`
├── clerk-fortsite/     # Clerk + React reference app with agent skills
└── sst.config.ts       # SST app entry point
```

## Packages

### `packages/api`

Hono app exported as an AWS Lambda handler.

```bash
cd packages/api
bun run build        # compile to dist/
```

Routes:

- `GET /` — hello response
- `GET /health` — health check

### `packages/frontend`

React SPA built with Vite. Uses shadcn/ui and Tailwind v4.

```bash
cd packages/frontend
bun run dev          # local dev server
bun run build        # production build → dist/
bun run lint         # oxlint
```

To deploy the frontend as a static site, import `./infra/web` in `sst.config.ts`.

### `packages/core`

Shared modules used across the monorepo. Import via the `@fortsite/core` workspace package.

```bash
cd packages/core
bun run test         # runs vitest inside sst shell
```

### `packages/scripts`

Utility scripts that need access to linked SST resources.

```bash
cd packages/scripts
bun run shell src/example.ts
```

## Infrastructure

Infrastructure is defined in `infra/` and composed in `sst.config.ts`.

| Resource | File | Description |
|---|---|---|
| `MyBucket` | `infra/storage.ts` | S3 bucket |
| `MyApi` | `infra/api.ts` | Lambda function with a public URL |
| `Frontend` | `infra/web.ts` | Static site for `packages/frontend` (not yet wired in) |

Production stages are protected and use `removal: "retain"`. All other stages are torn down on remove.

## Environment variables

Create a `.env` or `.env.local` file at the repo root for SST secrets and stage config. These files are gitignored.

For Clerk integration, see `clerk-fortsite/` — it includes a standalone React app and agent skill docs for wiring up auth.

## Learn more

- [SST monorepo guide](https://sst.dev/docs/set-up-a-monorepo)
- [SST docs](https://sst.dev/docs)
- [Hono AWS Lambda adapter](https://hono.dev/docs/getting-started/aws-lambda)
