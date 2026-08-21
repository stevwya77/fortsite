/// <reference path="./.sst/platform/config.d.ts" />

export default $config({
  app(input) {
    return {
      name: "fortsite",
      removal: input?.stage === "production" ? "retain" : "remove",
      protect: ["production"].includes(input?.stage),
      home: "aws",
    };
  },
  async run() {
    const storage = await import("./infra/storage");
    const { api } = await import("./infra/api");
    const { frontend } = await import("./infra/web");

    return {
      ExamFiles: storage.bucket.name,
      Api: api.url,
      Frontend: frontend.url,
    };
  },
});
