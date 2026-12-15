// Minimal Notion client for publishing a report: upload small files, create a page, append blocks.
// The HTTP layer is injected (`NotionHttp`) so tests run without the network, like AppDeps.fetchJson for GBIF.
// Notion cannot publish a page to the web through the API: the person does Share -> Publish in Notion once.
import { type NotionBlock, batchBlocks } from "@ctm/core";

export interface NotionRequest {
  method: "GET" | "POST" | "PATCH";
  path: string; // "/v1/pages"
  json?: unknown;
  /** multipart upload of one file (Notion "send file upload"). */
  file?: { filename: string; contentType: string; bytes: Uint8Array };
}
export type NotionHttp = (req: NotionRequest) => Promise<unknown>;

export interface NotionConfig {
  token: string;
  /** Page under which reports are created (the integration must be invited to it). */
  parentPageId: string;
}

// 2026-03-11: `archived` became `in_trash`; the `after` parameter of append-children became `position` (we never pass it).
const NOTION_VERSION = "2026-03-11";
const MAX_ATTEMPTS = 4;

export class NotionError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(`Notion ${status}: ${message}`);
    this.status = status;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Real HTTP: bearer auth, retries 429 / 5xx after `Retry-After` (Notion allows about 3 requests a second). */
export function notionFetch(token: string, baseUrl = "https://api.notion.com"): NotionHttp {
  return async (req) => {
    for (let attempt = 1; ; attempt++) {
      const headers: Record<string, string> = { Authorization: `Bearer ${token}`, "Notion-Version": NOTION_VERSION };
      let body: BodyInit | undefined;
      if (req.file) {
        const form = new FormData();
        form.set("file", new Blob([req.file.bytes as BlobPart], { type: req.file.contentType }), req.file.filename);
        body = form;
      } else if (req.json !== undefined) {
        headers["Content-Type"] = "application/json";
        body = JSON.stringify(req.json);
      }
      const res = await fetch(`${baseUrl}${req.path}`, { method: req.method, headers, body });
      if (res.ok) return res.json();
      const retryable = res.status === 429 || res.status >= 500;
      if (retryable && attempt < MAX_ATTEMPTS) {
        const wait = Number(res.headers.get("retry-after")) || attempt;
        await sleep(wait * 1000);
        continue;
      }
      const detail = (await res.json().catch(() => null)) as { message?: string } | null;
      throw new NotionError(res.status, detail?.message ?? res.statusText);
    }
  };
}

export function notionConfigFromEnv(env: NodeJS.ProcessEnv = process.env): NotionConfig | null {
  const token = env.NOTION_TOKEN?.trim();
  const parentPageId = env.NOTION_PARENT_PAGE_ID?.trim();
  return token && parentPageId ? { token, parentPageId } : null;
}

export class NotionPublisher {
  private http: NotionHttp;
  private cfg: NotionConfig;

  constructor(http: NotionHttp, cfg: NotionConfig) {
    this.http = http;
    this.cfg = cfg;
  }

  /** Uploads one small file (≤20 MB) and returns its file_upload id, usable in an image block. */
  async uploadFile(filename: string, contentType: string, bytes: Uint8Array): Promise<string> {
    const created = (await this.http({ method: "POST", path: "/v1/file_uploads", json: { filename, content_type: contentType } })) as { id: string };
    await this.http({ method: "POST", path: `/v1/file_uploads/${created.id}/send`, file: { filename, contentType, bytes } });
    return created.id;
  }

  /** Creates the page with the first 100 blocks, then appends the rest. Returns the page id and its Notion URL. */
  async createPage(title: string, blocks: readonly NotionBlock[]): Promise<{ id: string; url: string }> {
    const [first = [], ...rest] = batchBlocks(blocks);
    const page = (await this.http({
      method: "POST",
      path: "/v1/pages",
      json: {
        parent: { page_id: this.cfg.parentPageId },
        properties: { title: { title: [{ type: "text", text: { content: title.slice(0, 2000) } }] } },
        children: first,
      },
    })) as { id: string; url: string };
    for (const batch of rest) {
      await this.http({ method: "PATCH", path: `/v1/blocks/${page.id}/children`, json: { children: batch } });
    }
    return { id: page.id, url: page.url };
  }

  /**
   * Moves a page to the Notion trash (restorable there for 30 days; the public API cannot delete for good).
   * Idempotent: a page that is already gone or already in the trash counts as done.
   */
  async trashPage(pageId: string): Promise<void> {
    try {
      await this.http({ method: "PATCH", path: `/v1/pages/${pageId}`, json: { in_trash: true } });
    } catch (e) {
      if (e instanceof NotionError && (e.status === 404 || (e.status === 400 && /archived|trash/i.test(e.message)))) return;
      throw e;
    }
  }
}
