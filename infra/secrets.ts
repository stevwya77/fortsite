// Set per stage with `sst secret set <Name> <value>` (see docs/setup.md).
export const secrets = {
  // Clerk dashboard → API keys.
  clerkSecretKey: new sst.Secret("ClerkSecretKey"),
  clerkPublishableKey: new sst.Secret("ClerkPublishableKey"),
  // Neon dashboard → Connect → pooled connection string.
  databaseUrl: new sst.Secret("DatabaseUrl"),
  // AI for splitting exams. Set one; the empty default means "not used".
  // Claude Console → API keys (paid). Preferred when set.
  anthropicApiKey: new sst.Secret("AnthropicApiKey", ""),
  // Google AI Studio → Get API key (free tier).
  geminiApiKey: new sst.Secret("GeminiApiKey", ""),
};
