import { LocalStorage } from "@ctm/core";
import { createPrisma } from "@ctm/db";
import { assertPublicModeSafe, importFeatures, isPublicMode, r2FromEnv, reportStoreFromEnv } from "@ctm/services";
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
const reports = isPublicMode()
  ? undefined
  : {
      share: await pcloudShareFromEnv(),
      viewerUrl: process.env.REPORT_VIEWER_URL?.trim() || null,
      store: reportStoreFromEnv(),
    };
// The report website (docs/report-viewer-design.md): which pages may read /public/reports/* from a browser.
const reportViewer = {
  origins: (process.env.REPORT_VIEWER_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  allowLocalhost: process.env.REPORT_VIEWER_ALLOW_LOCALHOST === "true",
};
const proxyStore = r2FromEnv("READ") ?? undefined;
const app = await buildApp({ prisma, storage, reports, proxyStore }, { secureCookie, allowedOrigins, features, reportViewer });
app.log.info(`import features: inbox ${features.inbox ? "on" : "off"}, web upload ${features.upload ? "on" : "off"}`);

app.log.info(`browser versions: ${proxyStore ? "played from R2 once uploaded" : "streamed from this server"}`);

const host = process.env.API_HOST ?? "127.0.0.1";
if (host !== "127.0.0.1" && host !== "localhost" && !secureCookie) {
  app.log.warn("Listening on a non-local address without COOKIE_SECURE=true: serve it over HTTPS only.");
}
await app.listen({ port: Number(process.env.API_PORT ?? 3000), host });
