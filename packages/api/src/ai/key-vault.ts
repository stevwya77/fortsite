import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Encrypts students' own AI keys before they reach the database, with
 * AES-256-GCM and a secret only the API has, so a copy of the database alone
 * doesn't reveal them. Each key is tied to its owner and provider (`context`):
 * a row copied onto another student doesn't decrypt.
 */
export type KeyVault = {
  seal(apiKey: string, context: string): string;
  /** Throws if the secret changed, or the row was altered or belongs to someone else. */
  open(sealed: string, context: string): string;
};

const VERSION = "v1";

/** Builds the vault from a secret of 32 random bytes in base64, or returns null when it's missing or malformed. */
export function createKeyVault(secret: string | undefined): KeyVault | null {
  if (!secret?.trim()) return null;
  const key = Buffer.from(secret.trim(), "base64");
  if (key.length !== 32) {
    console.error("The AI key secret must be 32 random bytes in base64 (openssl rand -base64 32), so students can't add keys.");
    return null;
  }
  return {
    seal(apiKey, context) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(context));
      const data = Buffer.concat([cipher.update(apiKey, "utf8"), cipher.final()]);
      return [VERSION, ...[iv, cipher.getAuthTag(), data].map((b) => b.toString("base64url"))].join(".");
    },
    open(sealed, context) {
      const [version, iv, tag, data] = sealed.split(".");
      if (version !== VERSION || !iv || !tag || !data) throw new Error("Unknown sealed key format");
      const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"), { authTagLength: 16 })
        .setAAD(Buffer.from(context))
        .setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
    },
  };
}
