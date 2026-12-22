import { handle } from "hono/aws-lambda";
import { Resource } from "sst";
import { aiOn, sameAiForAll, serverConnection } from "./ai/resolve";
import { createApp } from "./app";
import { createClerkAuth } from "./auth";
import { createPostgresDb } from "./db";
import { createS3Storage } from "./storage";

const serverAi = serverConnection({ anthropic: Resource.AnthropicApiKey.value, gemini: Resource.GeminiApiKey.value });

const app = createApp({
  db: createPostgresDb(Resource.DatabaseUrl.value),
  storage: createS3Storage(Resource.ExamFiles.name),
  auth: createClerkAuth({ secretKey: Resource.ClerkSecretKey.value }),
  resolveAi: sameAiForAll(aiOn(serverAi)),
});

export const handler = handle(app);
