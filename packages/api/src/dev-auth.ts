import type { AuthProvider } from "./auth";

/**
 * Sign-in for local, offline work: no Clerk and no network. The browser sends
 * `Bearer dev:<name>` and is signed in as the student `dev_<name>`, so
 * `dev:student` and `dev:sam` are two different students.
 *
 * Only the local API (dev.ts) uses this, and only with FORTSITE_DEV_AUTH=1,
 * listening on 127.0.0.1. The Lambda handler (index.ts) never imports it; a
 * test checks that.
 */
export const DEV_AUTH_PREFIX = "dev_";

/** The default local student, matching the frontend's default token `dev:student`. */
export const DEV_STUDENT = `${DEV_AUTH_PREFIX}student`;

const DEV_TOKEN = /^dev:([a-z0-9-]{1,32})$/;

export function createDevAuth(): AuthProvider {
  return {
    async verify(token) {
      const match = DEV_TOKEN.exec(token);
      return match ? `${DEV_AUTH_PREFIX}${match[1]}` : null;
    },
    // There is no account anywhere else to remove.
    async deleteAccount() {},
  };
}

/** True for a Host header that names this machine, so other sites can't reach the dev API by DNS tricks. */
export function isLocalHost(host: string | null): boolean {
  if (!host) return false;
  const name = host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0]!;
  return name === "localhost" || name === "127.0.0.1" || name === "[::1]";
}
