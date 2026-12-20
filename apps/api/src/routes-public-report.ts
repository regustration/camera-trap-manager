// The only routes a report reader (the static viewer on pCloud) talks to. No login: the address token is the secret.
//
//   GET /public/reports/:token             the payload frozen at the last publish
//   GET /public/reports/:token/thumb/:n    n-th featured thumbnail (1-based), from the database
//
// Everything that is not a live token answers the same 404 (no hint whether a token ever existed). There is no way to list
// reports. Registered on a public server and also on the local one (so the viewer can be tried against localhost).
import type { PrismaClient } from "@ctm/db";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

export interface PublicReportOptions {
  /** Browser origins whose pages may read these routes (the viewer's host). Default: https://filedn.com */
  origins?: string[];
  /** Also allow pages served from localhost / 127.0.0.1 (trying the viewer on this machine). */
  allowLocalhost?: boolean;
  /** Requests per minute per address (default 120). */
  perMinute?: number;
}

const TOKEN = /^[A-Za-z0-9_-]{22}$/;
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

export function registerPublicReportRoutes(app: FastifyInstance, prisma: PrismaClient, opts: PublicReportOptions = {}) {
  const origins = new Set(opts.origins?.length ? opts.origins : ["https://filedn.com"]);
  const limit = opts.perMinute ?? 120;
  const hits = new Map<string, { n: number; reset: number }>();

  const cors = (req: FastifyRequest, reply: FastifyReply) => {
    const origin = req.headers.origin;
    reply.header("Vary", "Origin");
    if (origin && (origins.has(origin) || (opts.allowLocalhost && LOCAL_ORIGIN.test(origin)))) {
      reply.header("Access-Control-Allow-Origin", origin);
      // A page on the public internet reaching a server on a private address asks for this (Chrome "local network access").
      if (req.headers["access-control-request-private-network"] === "true") reply.header("Access-Control-Allow-Private-Network", "true");
    }
  };
  const notFound = (req: FastifyRequest, reply: FastifyReply) => {
    cors(req, reply);
    return reply.code(404).header("Cache-Control", "no-store").send({ error: "not_found" });
  };
  const limited = (req: FastifyRequest, reply: FastifyReply): boolean => {
    const now = Date.now();
    const slot = hits.get(req.ip);
    if (!slot || slot.reset <= now) {
      if (hits.size > 5000) for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
      hits.set(req.ip, { n: 1, reset: now + 60_000 });
      return false;
    }
    slot.n++;
    if (slot.n <= limit) return false;
    cors(req, reply);
    void reply.code(429).header("Retry-After", String(Math.ceil((slot.reset - now) / 1000))).send({ error: "rate_limited" });
    return true;
  };

  app.options("/public/reports/*", async (req, reply) => {
    cors(req, reply);
    return reply
      .code(204)
      .header("Access-Control-Allow-Methods", "GET, OPTIONS")
      .header("Access-Control-Allow-Headers", String(req.headers["access-control-request-headers"] ?? "Content-Type"))
      .header("Access-Control-Max-Age", "600")
      .send();
  });

  app.get<{ Params: { token: string } }>("/public/reports/:token", async (req, reply) => {
    if (limited(req, reply)) return reply;
    if (!TOKEN.test(req.params.token)) return notFound(req, reply);
    const r = await prisma.report.findUnique({
      where: { publicToken: req.params.token },
      select: { publicPayload: true, publicRev: true, publicPublishedAt: true },
    });
    if (!r?.publicPayload) return notFound(req, reply);
    const etag = `"${r.publicRev}-${r.publicPublishedAt?.getTime() ?? 0}"`;
    cors(req, reply);
    reply.header("ETag", etag).header("Cache-Control", "public, max-age=60");
    if (req.headers["if-none-match"] === etag) return reply.code(304).send();
    return r.publicPayload;
  });

  app.get<{ Params: { token: string; n: string } }>("/public/reports/:token/thumb/:n", async (req, reply) => {
    if (limited(req, reply)) return reply;
    const n = /^\d{1,4}$/.test(req.params.n) ? Number(req.params.n) : 0;
    if (!TOKEN.test(req.params.token) || n < 1) return notFound(req, reply);
    const r = await prisma.report.findUnique({ where: { publicToken: req.params.token }, select: { publicMediaIds: true } });
    const mediaId = r?.publicMediaIds[n - 1];
    if (!mediaId) return notFound(req, reply);
    const t = await prisma.mediaThumbnail.findFirst({ where: { mediaId, media: { deletedAt: null } } });
    if (!t) return notFound(req, reply);
    cors(req, reply);
    return reply.header("Content-Type", t.contentType).header("Cache-Control", "public, max-age=300").send(Buffer.from(t.bytes));
  });
}
