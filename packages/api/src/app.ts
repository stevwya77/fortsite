import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import type { FileStorage } from "./storage";

type ExamData = {
  title: string;
  description: string;
};

export function createApp(storage: FileStorage) {
  const app = new Hono();

  app.post("/exams", async (c) => {
    const contentType = c.req.header("content-type") || "";

    let fileUrl: string | undefined;
    let examData: ExamData;

    if (contentType.includes("multipart/form-data")) {
      const body = await c.req.parseBody();
      const file = body["file"] as File | undefined;

      if (!file) {
        return c.json({ error: "File missing" }, 400);
      }

      const { url } = await storage.upload(file);
      fileUrl = url;
      examData = {
        title: String(body["title"] ?? "Untitled"),
        description: String(body["description"] ?? ""),
      };
    } else if (contentType.includes("application/json")) {
      const json = await c.req.json();

      if (!json.fileUrl) {
        return c.json({ error: "fileUrl is required for JSON requests" }, 400);
      }

      fileUrl = json.fileUrl;
      examData = {
        title: json.title ?? "Untitled",
        description: json.description ?? "",
      };
    } else {
      return c.json({ error: "Unsupported content type" }, 415);
    }

    return c.json({
      exam: {
        id: randomUUID(),
        ...examData,
        fileUrl,
        createdAt: new Date().toISOString(),
      },
    });
  });

  app.get("/health", (c) => c.json({ status: "ok" }));

  return app;
}
