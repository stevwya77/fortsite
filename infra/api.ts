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
      allowMethods: ["GET", "POST", "DELETE"],
    },
  },
  runtime: "nodejs20.x",
  timeout: "20 seconds",
  link: [bucket, secrets.clerkSecretKey, secrets.databaseUrl],
  nodejs: {
    install: ["@aws-sdk/client-s3", "@aws-sdk/s3-request-presigner"],
  },
});
