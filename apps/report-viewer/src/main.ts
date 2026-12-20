// The public report page. The address is  …/index.html#<token>; the data comes from the API named in config.json
// (docs/report-viewer-design.md §3). The token stays in the fragment so the host of this page never sees it.
import "@ctm/report-view/report.css";
import { renderReport } from "@ctm/report-view";
import type { ReportPayload } from "@ctm/core/report";

const app = document.getElementById("app")!;
const TOKEN = /^[A-Za-z0-9_-]{22}$/;
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;
const SUPPORTED_VERSION = 1;

function state(title: string, ...lines: string[]): void {
  const box = document.createElement("div");
  box.className = "rv-state";
  const h = document.createElement("h1");
  h.textContent = title;
  box.append(h);
  for (const line of lines) {
    const p = document.createElement("p");
    p.textContent = line;
    box.append(p);
  }
  app.replaceChildren(box);
}

/** config.json sits next to this page (same origin). `?api=` only works for a server on this machine, for development. */
async function apiBase(): Promise<string> {
  const asked = new URLSearchParams(location.search).get("api");
  if (asked && LOCAL.test(asked.replace(/\/+$/, ""))) return asked.replace(/\/+$/, "");
  const res = await fetch(new URL("config.json", location.href), { cache: "no-cache" });
  if (!res.ok) throw new Error("config");
  const cfg = (await res.json()) as { apiBase?: unknown };
  if (typeof cfg.apiBase !== "string" || !/^https?:\/\//.test(cfg.apiBase)) throw new Error("config");
  return cfg.apiBase.replace(/\/+$/, "");
}

async function main(): Promise<void> {
  const token = location.hash.replace(/^#/, "");
  if (!TOKEN.test(token)) {
    state("找不到這份報告", "網址不完整，請向報告的作者再要一次連結。");
    return;
  }
  let base: string;
  try {
    base = await apiBase();
  } catch {
    state("無法載入報告", "報告網站的設定檔有問題，請通知報告的作者。");
    return;
  }
  let res: Response;
  try {
    res = await fetch(`${base}/public/reports/${token}`);
  } catch {
    state("連不上報告伺服器", "請檢查網路，稍後再開一次這個連結。");
    return;
  }
  if (res.status === 404) {
    state("找不到這份報告", "連結可能已被撤銷或更換，請向報告的作者再要一次連結。");
    return;
  }
  if (res.status === 429) {
    state("開啟太頻繁", "請等一分鐘再重新整理。");
    return;
  }
  if (!res.ok) {
    state("暫時無法載入報告", `伺服器回應 ${res.status}，請稍後再試。`);
    return;
  }
  const payload = (await res.json()) as ReportPayload;
  if (payload.v > SUPPORTED_VERSION) {
    state("請重新整理頁面", "這份報告用了比這個頁面更新的格式，按 Ctrl+F5 重新載入後再試。");
    return;
  }
  document.title = payload.title;
  renderReport(app, payload, { thumbUrl: (n) => `${base}/public/reports/${token}/thumb/${n}` });
}

main().catch(() => state("暫時無法載入報告", "發生預期之外的錯誤，請重新整理頁面。"));
window.addEventListener("hashchange", () => location.reload());
