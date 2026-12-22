import { secrets } from "./secrets";
import { bucket } from "./storage";

export const api = new sst.aws.Function("Api", {
  handler: "packages/api/dist/index.handler",
  url: {
    // Browsers may call the API from any origin, but every route except
    // /health needs a Clerk token, sent as a header (never a cookie).
    cors: {
      allowOrigins: ["*"],
      allowHeaders: ["authorization", "content-type"],
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    },
  },
  // Node 20 reached end of life in April 2026, and Lambda is retiring it.
  runtime: "nodejs22.x",
  // Splitting an exam with the AI can take several minutes, and the request
  // waits for it. Function URLs allow up to 15 minutes.
  timeout: "10 minutes",
  link: [bucket, secrets.clerkSecretKey, secrets.databaseUrl, secrets.anthropicApiKey, secrets.geminiApiKey, secrets.aiKeySecret],
  nodejs: {
    install: ["@aws-sdk/client-s3", "@aws-sdk/s3-request-presigner"],
  },
});
