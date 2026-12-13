import { api } from "./api";
import { secrets } from "./secrets";

export const frontend = new sst.aws.StaticSite("Frontend", {
  path: "packages/frontend",
  build: {
    output: "dist",
    command: "bun run build",
  },
  environment: {
    VITE_API_URL: api.url,
    VITE_CLERK_PUBLISHABLE_KEY: secrets.clerkPublishableKey.value,
  },
});
