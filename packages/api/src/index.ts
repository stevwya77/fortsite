import { handle } from "hono/aws-lambda";
import { Resource } from "sst";
import { createApp } from "./app";
import { createClerkAuth } from "./auth";
import { createPostgresDb } from "./db";
import { createExtractor } from "./extract";
import { createS3Storage } from "./storage";
import { createTutor } from "./tutor";

const aiKeys = { anthropic: Resource.AnthropicApiKey.value, gemini: Resource.GeminiApiKey.value };

const app = createApp({
  db: createPostgresDb(Resource.DatabaseUrl.value),
  storage: createS3Storage(Resource.ExamFiles.name),
  auth: createClerkAuth({ secretKey: Resource.ClerkSecretKey.value }),
  extractor: createExtractor(aiKeys),
  tutor: createTutor(aiKeys),
});

export const handler = handle(app);
