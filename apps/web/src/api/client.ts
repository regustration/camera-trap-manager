// Shared plumbing of the API modules: the fetch wrapper, the error type and the 401 hook.
import type { ExportIssue } from "./export";

export class ApiError extends Error {
  /** Extra detail some errors carry (e.g. export problems). */
  issues?: ExportIssue[];
  status: number;
  /** The parsed error body, for callers that need more than the message (a stale save returns the current record). */
  body?: unknown;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// Called when a request that needs a session comes back 401 (expired or signed out elsewhere).
let onUnauthorized: () => void = () => {};
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}
export function notifyUnauthorized() {
  onUnauthorized();
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    credentials: "same-origin",
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const text = await res.text();
  const body = text ? JSON.parse(text) : null;
  if (!res.ok) {
    // Wrong credentials on the login form are a normal 401, not an expired session.
    if (res.status === 401 && path !== "/api/auth/login" && path !== "/api/auth/me") onUnauthorized();
    const err = new ApiError(res.status, body?.message ?? body?.error ?? `HTTP ${res.status}`);
    err.body = body;
    throw err;
  }
  return body as T;
}

/** POST JSON, expect a file back. Errors come back as JSON like everywhere else. */
export async function download(path: string, body?: unknown): Promise<{ blob: Blob; filename: string; vanished?: number; events?: number }> {
  const res = await fetch(
    path,
    body === undefined
      ? { method: "GET", credentials: "same-origin" }
      : { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
  );
  if (!res.ok) {
    if (res.status === 401) onUnauthorized();
    const err = await res.json().catch(() => null);
    const e = new ApiError(res.status, err?.message ?? `HTTP ${res.status}`);
    e.issues = err?.issues;
    throw e;
  }
  const disposition = res.headers.get("content-disposition") ?? "";
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  const plain = /filename="([^"]+)"/i.exec(disposition)?.[1];
  const vanished = res.headers.get("X-Export-Vanished");
  const events = res.headers.get("X-Export-Events");
  return { blob: await res.blob(), filename: star ? decodeURIComponent(star) : (plain ?? "download.zip"), ...(vanished === null ? {} : { vanished: Number(vanished) }), ...(events === null ? {} : { events: Number(events) }) };
}

export const json = (method: string, body?: unknown): RequestInit => ({
  method,
  body: body === undefined ? undefined : JSON.stringify(body),
});
