import { handle } from "hono/aws-lambda";
import { Resource } from "sst";
import { createApp } from "./app";
import { createS3Storage } from "./storage";

const app = createApp(createS3Storage(Resource.ExamFiles.name));

export const handler = handle(app);
