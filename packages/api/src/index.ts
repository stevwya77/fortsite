import { Hono } from "hono";
import { handle } from "hono/aws-lambda";
import { Resource } from "sst";
import { S3Client, PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "crypto";

const app = new Hono();

type ExamData = {
  title: string;
  description: string;
};

// Initialize S3 client (uses IAM role from Lambda)
const s3 = new S3Client({});

// Helper to upload a file to S3 and return the object key and URL
async function uploadFileToS3(file: File, bucketName: string): Promise<{ key: string; url: string }> {
  const key = `exams/${randomUUID()}-${file.name}`;
  const buffer = Buffer.from(await file.arrayBuffer());

  await s3.send(
    new PutObjectCommand({
      Bucket: bucketName,
      Key: key,
      Body: buffer,
      ContentType: file.type,
    })
  );

  // Generate a presigned GET URL that expires in 1 hour (for secure access)
  const getUrl = await getSignedUrl(
    s3,
    new GetObjectCommand({ Bucket: bucketName, Key: key }),
    { expiresIn: 3600 }
  );

  return { key, url: getUrl };
}

app.post("/exams", async (c) => {
  const bucketName = Resource.ExamFiles.name;

  // Check content type
  const contentType = c.req.header("content-type") || "";

  let fileUrl: string | undefined;
  let examData: ExamData;

  if (contentType.includes("multipart/form-data")) {
    // --- Direct file upload ---
    const body = await c.req.parseBody();
    const file = body["file"] as File | undefined;
    if (!file) {
      return c.json({ error: "File missing" }, 400);
    }

    // Upload the file to S3
    const { url } = await uploadFileToS3(file, bucketName);
    fileUrl = url;

    // Optionally, also accept other form fields like title, description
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

  // return the data
  return c.json({
    exam: {
      id: randomUUID(),
      ...examData,
      fileUrl,
      createdAt: new Date().toISOString(),
    },
  });
});

// Health check 
app.get("/health", (c) => c.json({ status: "ok" }));

export const handler = handle(app);