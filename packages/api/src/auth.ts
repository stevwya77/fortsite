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
      // verifyToken returns the token's claims, and throws if the token is
      // missing, expired, forged or from another Clerk instance.
      let payload;
      try {
        payload = await verifyToken(token, {
          secretKey,
          authorizedParties: authorizedParties?.length ? authorizedParties : undefined,
        });
      } catch (err) {
        // Logs why, never the token itself, so sign-in problems can be diagnosed.
        console.warn(`Sign-in token rejected: ${err instanceof Error ? err.message : String(err)}`);
        return null;
      }
      const sub = payload.sub;
      if (typeof sub === "string" && sub) return sub;
      console.warn("Sign-in token has no user ID (sub)");
      return null;
    },
    async deleteAccount(authUserId) {
      await clerk.users.deleteUser(authUserId);
    },
  };
}
