import { LocalStorage } from "@ctm/core";
import { createPrisma } from "@ctm/db";
import { resolve } from "node:path";
import { buildApp } from "./app.ts";

const prisma = createPrisma();
const storage = new LocalStorage(process.env.STORAGE_DIR ?? resolve(process.cwd(), "../../.storage"));

const secureCookie = process.env.COOKIE_SECURE === "true";
const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const app = await buildApp({ prisma, storage }, { secureCookie, allowedOrigins });

const host = process.env.API_HOST ?? "127.0.0.1";
if (host !== "127.0.0.1" && host !== "localhost" && !secureCookie) {
  app.log.warn("Listening on a non-local address without COOKIE_SECURE=true: serve it over HTTPS only.");
}
await app.listen({ port: Number(process.env.API_PORT ?? 3000), host });
