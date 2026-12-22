// The address of each page. App.vue keeps the page state; these two functions turn it into a URL and back.
//
//   /                                  所有專案            /account   /settings   /projects   /users   /manage
//   /p/:projectId/:page                dashboard inbox trips batches media stats map report species export members
//                                      (media is the one media page; /search is the old address of the same page)
//   /p/:projectId/d/:deploymentId/:page   files events upload  (?batch=<id>|all  &event=<id>  &filter=SUSPECT…)
import type { PageKey } from "@/components/layout/Sidebar.vue";

const GLOBAL_PAGES: PageKey[] = ["overview", "account", "settings", "projects", "users", "manage"];
const PROJECT_PAGES: PageKey[] = ["dashboard", "inbox", "trips", "batches", "search", "stats", "map", "report", "species", "export", "members"];
const DEPLOYMENT_PAGES: PageKey[] = ["files", "events", "upload"];
const ALL_PAGES: PageKey[] = [...GLOBAL_PAGES, ...PROJECT_PAGES, ...DEPLOYMENT_PAGES];

export interface RouteState {
  page: PageKey;
  projectId: string;
  deploymentId: string;
  /** Batch id, "" = all batches; null = not said (the deployment's default). */
  batchId: string | null;
  eventId: string | null;
  filter: string | null;
}

const enc = encodeURIComponent;

/** The URL for a state. Pages that need a project fall back to the home page while there is none. */
export function buildPath(s: RouteState): string {
  if (GLOBAL_PAGES.includes(s.page)) return s.page === "overview" ? "/" : `/${s.page}`;
  if (!s.projectId) return "/";
  const base = `/p/${enc(s.projectId)}`;
  if (PROJECT_PAGES.includes(s.page) || !s.deploymentId) return `${base}/${s.page === "search" ? "media" : s.page}`;
  const q = new URLSearchParams();
  if (s.batchId !== null) q.set("batch", s.batchId === "" ? "all" : s.batchId);
  if (s.page === "events" && s.eventId) q.set("event", s.eventId);
  if (s.page === "files" && s.filter && s.filter !== "ALL") q.set("filter", s.filter);
  const qs = q.toString();
  return `${base}/d/${enc(s.deploymentId)}/${s.page}${qs ? `?${qs}` : ""}`;
}

/** The state a URL asks for (an unknown address means the home page). */
export function parsePath(path: string): RouteState {
  const [pathname = "", search = ""] = path.split("?");
  const q = new URLSearchParams(search);
  const seg = pathname.split("/").filter(Boolean).map(decodeURIComponent);
  const out: RouteState = { page: "overview", projectId: "", deploymentId: "", batchId: null, eventId: null, filter: null };
  let page = seg[0] ?? "overview";
  if (seg[0] === "p" && seg[1]) {
    out.projectId = seg[1];
    let rest = seg.slice(2);
    if (rest[0] === "d" && rest[1]) {
      out.deploymentId = rest[1];
      rest = rest.slice(2);
    }
    page = rest[0] ?? "dashboard";
  }
  if (page === "media") page = "search";
  if (!ALL_PAGES.includes(page as PageKey)) return { ...out, page: "overview", projectId: "", deploymentId: "" };
  out.page = page as PageKey;
  const batch = q.get("batch");
  out.batchId = batch === null ? null : batch === "all" ? "" : batch;
  out.eventId = q.get("event");
  out.filter = q.get("filter");
  return out;
}
