import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export type FileStorage = {
  upload(file: File): Promise<{ key: string; url: string }>;
};

export function createS3Storage(bucketName: string): FileStorage {
  const s3 = new S3Client({});

  return {
    async upload(file) {
      const key = `exams/${randomUUID()}-${file.name}`;
      const buffer = Buffer.from(await file.arrayBuffer());

      await s3.send(
        new PutObjectCommand({
          Bucket: bucketName,
          Key: key,
          Body: buffer,
          ContentType: file.type,
        }),
      );

      const url = await getSignedUrl(
        s3,
        new GetObjectCommand({ Bucket: bucketName, Key: key }),
        { expiresIn: 3600 },
      );

      return { key, url };
    },
  };
}

export function createLocalStorage(rootDir: string): FileStorage {
  return {
    async upload(file) {
      const key = `exams/${randomUUID()}-${file.name}`;
      const filePath = join(rootDir, key);

      await mkdir(join(rootDir, "exams"), { recursive: true });
      await writeFile(filePath, Buffer.from(await file.arrayBuffer()));

      return { key, url: `file://${filePath}` };
    },
  };
}
