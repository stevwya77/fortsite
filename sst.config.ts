/// <reference path="./.sst/platform/config.d.ts" />

export default $config({
  app(input) {
    return {
      name: "fortsite",
      removal: input?.stage === "production" ? "retain" : "remove",
      protect: ["production"].includes(input?.stage),
      home: "aws",
      providers: {
        // This AWS account (the simplified "new AWS experience") only allows regional
        // services like Lambda, S3 and SSM in the region chosen at sign-up, us-east-2.
        // us-east-1 is limited to global services such as CloudFront and IAM.
        aws: { region: "us-east-2" },
      },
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
