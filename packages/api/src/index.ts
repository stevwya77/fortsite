import { Hono } from "hono";
import { handle } from "hono/aws-lambda";

const app = new Hono();

app.get("/", (c) => {
  return c.text("Hello from Hono on Bun! 🚀");
});

app.get("/health", (c) => {
  return c.json({ status: "ok" });
});

// Export the Lambda handler
export const handler = handle(app);