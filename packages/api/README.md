# Hono API

Exam upload API deployed as an AWS Lambda function.

## Scripts

```bash
bun run dev      # local server at http://localhost:3000 (no AWS)
bun run build    # compile Lambda handler to dist/
```

## Routes

- `GET /health` — health check
- `POST /exams` — create an exam (multipart file upload or JSON with `fileUrl`)

Local dev saves uploads to `.local/uploads`. Deployed Lambda uses the linked `ExamFiles` S3 bucket.
