import { join } from "node:path";
import { createApp } from "./app";
import { createLocalStorage } from "./storage";

const port = Number(process.env.PORT ?? 3000);
const uploadDir = join(import.meta.dir, "..", ".local", "uploads");
const app = createApp(createLocalStorage(uploadDir));

console.log(`Local API running at http://localhost:${port}`);
console.log(`Uploads saved to ${uploadDir}`);

Bun.serve({ port, fetch: app.fetch });
