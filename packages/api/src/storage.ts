import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

/** Links to private files expire quickly; the app asks for a fresh one each time. */
const SIGNED_URL_SECONDS = 5 * 60;

export type FileStorage = {
  put(key: string, file: File): Promise<void>;
  /** Reads a file's bytes, such as to send an exam to the AI. */
  get(key: string): Promise<Uint8Array>;
  /** A short-lived link to read one file. */
  signedUrl(key: string): Promise<string>;
  delete(key: string): Promise<void>;
  /** Deletes every file under a prefix, such as all of one student's files. */
  deletePrefix(prefix: string): Promise<void>;
};

/** The folder that holds all of one student's files. */
export const userPrefix = (userId: string) => `users/${userId}/`;

export function createS3Storage(bucketName: string): FileStorage {
  const s3 = new S3Client({});

  return {
    async put(key, file) {
      await s3.send(
        new PutObjectCommand({
          Bucket: bucketName,
          Key: key,
          Body: Buffer.from(await file.arrayBuffer()),
          ContentType: file.type,
        }),
      );
    },
    async get(key) {
      const res = await s3.send(new GetObjectCommand({ Bucket: bucketName, Key: key }));
      if (!res.Body) throw new Error("File is empty");
      return res.Body.transformToByteArray();
    },
    signedUrl(key) {
      return getSignedUrl(s3, new GetObjectCommand({ Bucket: bucketName, Key: key }), {
        expiresIn: SIGNED_URL_SECONDS,
      });
    },
    async delete(key) {
      await s3.send(
        new DeleteObjectsCommand({ Bucket: bucketName, Delete: { Objects: [{ Key: key }] } }),
      );
    },
    async deletePrefix(prefix) {
      let token: string | undefined;
      do {
        const page = await s3.send(
          new ListObjectsV2Command({ Bucket: bucketName, Prefix: prefix, ContinuationToken: token }),
        );
        const keys = (page.Contents ?? []).flatMap((o) => (o.Key ? [{ Key: o.Key }] : []));
        if (keys.length) {
          await s3.send(new DeleteObjectsCommand({ Bucket: bucketName, Delete: { Objects: keys } }));
        }
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
    },
  };
}

/** Saves files under a local folder, for `bun run dev` without AWS. */
export function createLocalStorage(rootDir: string): FileStorage {
  const pathFor = (key: string) => {
    const path = resolve(rootDir, key);
    if (!path.startsWith(resolve(rootDir) + "/")) throw new Error("Invalid key");
    return path;
  };

  return {
    async put(key, file) {
      const path = pathFor(key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, Buffer.from(await file.arrayBuffer()));
    },
    async get(key) {
      return new Uint8Array(await readFile(pathFor(key)));
    },
    async signedUrl(key) {
      return `file://${pathFor(key)}`;
    },
    async delete(key) {
      await rm(pathFor(key), { force: true });
    },
    async deletePrefix(prefix) {
      await rm(pathFor(prefix), { recursive: true, force: true });
    },
  };
}
