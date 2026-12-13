// Set per stage with `sst secret set <Name> <value>` (see README).
export const secrets = {
  // Clerk dashboard → API keys.
  clerkSecretKey: new sst.Secret("ClerkSecretKey"),
  clerkPublishableKey: new sst.Secret("ClerkPublishableKey"),
  // Neon dashboard → Connect → pooled connection string.
  databaseUrl: new sst.Secret("DatabaseUrl"),
  // Claude Console → API keys. Used to split exams into questions.
  anthropicApiKey: new sst.Secret("AnthropicApiKey"),
};
