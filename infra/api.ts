import { bucket } from "./storage";

export const api = new sst.aws.Function("Api", {
  handler: "packages/api/dist/index.handler",
  url: true,
  runtime: "nodejs20.x",
  link: [bucket], // avail via Resource.ExamFiles
  nodejs: {
    install: ["@aws-sdk/client-s3", "@aws-sdk/s3-request-presigner"],
  },
});