import { handle } from "hono/aws-lambda";
import { Resource } from "sst";
import { createKeyVault } from "./ai/key-vault";
import { checkKey, serverConnection } from "./ai/resolve";
import { studentAi } from "./ai/student-keys";
import { createApp } from "./app";
import { createClerkAuth } from "./auth";
import { createPostgresDb } from "./db";
import { createS3Storage } from "./storage";

const serverAi = serverConnection({ anthropic: Resource.AnthropicApiKey.value, gemini: Resource.GeminiApiKey.value });
const vault = createKeyVault(Resource.AiKeySecret.value);
const db = createPostgresDb(Resource.DatabaseUrl.value);

const app = createApp({
  db,
  storage: createS3Storage(Resource.ExamFiles.name),
  auth: createClerkAuth({ secretKey: Resource.ClerkSecretKey.value }),
  resolveAi: studentAi({ db, vault, server: serverAi }),
  aiKeys: { vault, checkKey, serverProvider: serverAi?.provider ?? null },
});

export const handler = handle(app);
