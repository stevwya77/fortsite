import { createClerkClient, verifyToken } from "@clerk/backend";

/**
 * How the API learns who is asking. `verify` turns a bearer token into the
 * sign-in provider's user ID, or null if the token is missing, expired or forged.
 * `deleteAccount` removes the account at the provider when a student deletes
 * everything.
 */
export type AuthProvider = {
  verify(token: string): Promise<string | null>;
  deleteAccount(authUserId: string): Promise<void>;
};

export type ClerkOptions = {
  secretKey: string;
  /** Front-end origins allowed to use tokens, e.g. https://app.example.com. Optional. */
  authorizedParties?: string[];
};

export function createClerkAuth({ secretKey: rawKey, authorizedParties }: ClerkOptions): AuthProvider {
  const secretKey = rawKey.trim();
  const clerk = createClerkClient({ secretKey });

  return {
    async verify(token) {
      const { data, errors } = await verifyToken(token, {
        secretKey,
        authorizedParties: authorizedParties?.length ? authorizedParties : undefined,
      });
      if (errors) {
        // Logs why, never the token itself, so sign-in problems can be diagnosed.
        console.warn(`Sign-in token rejected: ${(errors as unknown as Error[]).map((e) => e.message).join("; ")}`);
        return null;
      }
      const sub = (data as { sub?: unknown } | undefined)?.sub;
      return typeof sub === "string" && sub ? sub : null;
    },
    async deleteAccount(authUserId) {
      await clerk.users.deleteUser(authUserId);
    },
  };
}
