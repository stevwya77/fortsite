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

export function createClerkAuth({ secretKey, authorizedParties }: ClerkOptions): AuthProvider {
  const clerk = createClerkClient({ secretKey });

  return {
    async verify(token) {
      const { data, errors } = await verifyToken(token, {
        secretKey,
        authorizedParties: authorizedParties?.length ? authorizedParties : undefined,
      });
      const sub = (data as { sub?: unknown } | undefined)?.sub;
      return !errors && typeof sub === "string" && sub ? sub : null;
    },
    async deleteAccount(authUserId) {
      await clerk.users.deleteUser(authUserId);
    },
  };
}
