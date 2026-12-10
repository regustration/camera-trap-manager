import { LocalStorage } from "@ctm/core";
import { createPrisma } from "@ctm/db";
import { NotionPublisher, assertPublicModeSafe, importFeatures, isPublicMode, notionConfigFromEnv, notionFetch } from "@ctm/services";
import { resolve } from "node:path";
import { buildApp } from "./app.ts";
import { pcloudShareFromEnv } from "./services/report-share.ts";

// PUBLIC_MODE=true refuses to start if this server would run the inbox or web upload (throws, process exits).
assertPublicModeSafe("api");
const features = importFeatures();

const prisma = createPrisma();
const storage = new LocalStorage(process.env.STORAGE_DIR ?? resolve(process.cwd(), "../../.storage"));

const secureCookie = process.env.COOKIE_SECURE === "true";
const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
// "製作報告" runs on this machine only: a public server does not register its routes at all.
const notionCfg = notionConfigFromEnv();
const reports = isPublicMode()
  ? undefined
  : { notion: notionCfg ? new NotionPublisher(notionFetch(notionCfg.token), notionCfg) : null, share: await pcloudShareFromEnv() };
const app = await buildApp({ prisma, storage, reports }, { secureCookie, allowedOrigins, features });
app.log.info(`import features: inbox ${features.inbox ? "on" : "off"}, web upload ${features.upload ? "on" : "off"}`);

const host = process.env.API_HOST ?? "127.0.0.1";
if (host !== "127.0.0.1" && host !== "localhost" && !secureCookie) {
  app.log.warn("Listening on a non-local address without COOKIE_SECURE=true: serve it over HTTPS only.");
}
await app.listen({ port: Number(process.env.API_PORT ?? 3000), host });
