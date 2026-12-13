# API

The Hono API, deployed as one AWS Lambda function. Routes, the auth check and the data model are described in [docs/architecture.md](../../docs/architecture.md).

```bash
bun run dev          # local server at http://localhost:3000 (needs CLERK_SECRET_KEY in .env)
bun run test         # tests with embedded Postgres, fake storage and fake sign-in
bun run build        # bundle the Lambda handler to dist/
bun run db:generate  # write a migration after editing src/db/schema.ts
```

Locally, data and uploads are saved under `.local/`. When deployed, the API uses the Neon database and the linked `ExamFiles` S3 bucket.
