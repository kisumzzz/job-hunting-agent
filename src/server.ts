import "dotenv/config";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "./db/index.js";
import { profileRoutes } from "./routes/profile.js";
import { jobsRoutes } from "./routes/jobs.js";
import { materialsRoutes } from "./routes/materials.js";
import { runRoutes } from "./routes/run.js";
import { searchRoutes } from "./routes/search.js";
import { extensionRoutes } from "./routes/extension.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

migrate();

const app = Fastify({ logger: true });

await app.register(fastifyStatic, {
  root: join(__dirname, "..", "public"),
});

await app.register(profileRoutes);
await app.register(jobsRoutes);
await app.register(materialsRoutes);
await app.register(runRoutes);
await app.register(searchRoutes);
await app.register(extensionRoutes);

const port = Number(process.env.PORT ?? 3000);
await app.listen({ port, host: "127.0.0.1" });
