import { bucket } from "./storage";

export const myApi = new sst.aws.Function("MyApi", {
  handler: "packages/api/dist/index.handler",
  url: true,
  runtime: "nodejs20.x", // Bun works with Node.js runtime via compiled output
  nodejs: {
    install: ["@hono/hono"],
  },
  link: [bucket],
});
