// Cloudflare Worker: serves published reports from R2 to the report website, so readers do not need the machine that
// runs the app (packages/services/src/report-store.ts writes the objects). Same addresses as the API's public routes.
//
//   GET /public/reports/:token             reports/<token>/payload.json
//   GET /public/reports/:token/thumb/:n    reports/<token>/thumb/<n>.jpg
//
// Read only: it never writes or deletes, and there is no way to list reports. The token is the secret.

/** The part of R2's bucket binding this uses. */
export interface Bucket {
  get(key: string): Promise<{ body: ReadableStream | null; httpEtag: string; httpMetadata?: { contentType?: string } } | null>;
}

export interface Env {
  REPORTS: Bucket;
  /** Browser origins whose pages may read (comma separated). */
  ORIGINS?: string;
}

const PATH = /^\/public\/reports\/([A-Za-z0-9_-]{22})(?:\/thumb\/([1-9]\d{0,3}))?$/;

function cors(req: Request, env: Env): Headers {
  const headers = new Headers({ Vary: "Origin", "X-Content-Type-Options": "nosniff" });
  const origin = req.headers.get("origin");
  const allowed = (env.ORIGINS || "https://filedn.com").split(",").map((s) => s.trim());
  if (origin && allowed.includes(origin)) headers.set("Access-Control-Allow-Origin", origin);
  return headers;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const headers = cors(req, env);
    if (req.method === "OPTIONS") {
      headers.set("Access-Control-Allow-Methods", "GET, OPTIONS");
      headers.set("Access-Control-Allow-Headers", req.headers.get("access-control-request-headers") ?? "Content-Type");
      headers.set("Access-Control-Max-Age", "600");
      return new Response(null, { status: 204, headers });
    }
    if (req.method !== "GET") return new Response(null, { status: 405, headers });

    const m = PATH.exec(new URL(req.url).pathname);
    const object = m ? await env.REPORTS.get(`reports/${m[1]}/${m[2] ? `thumb/${m[2]}.jpg` : "payload.json"}`) : null;
    if (!object) {
      // The same answer for a wrong, revoked or never issued address.
      headers.set("Cache-Control", "no-store");
      headers.set("Content-Type", "application/json");
      return new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers });
    }
    headers.set("ETag", object.httpEtag);
    headers.set("Cache-Control", m![2] ? "public, max-age=300" : "public, max-age=60");
    headers.set("Content-Type", object.httpMetadata?.contentType ?? "application/octet-stream");
    if (req.headers.get("if-none-match") === object.httpEtag) {
      await object.body?.cancel();
      return new Response(null, { status: 304, headers });
    }
    return new Response(object.body, { headers });
  },
};
