import { describe, expect, it } from "vitest";
import { type NotionBlock } from "@ctm/core";
import { NotionError, NotionPublisher, type NotionRequest, notionConfigFromEnv } from "../src/notion.ts";

const para = (n: number): NotionBlock => ({ object: "block", type: "paragraph", paragraph: { rich_text: [{ type: "text", text: { content: String(n) } }] } });

describe("NotionPublisher", () => {
  it("creates the page with the first 100 blocks and appends the rest in order", async () => {
    const calls: NotionRequest[] = [];
    const pub = new NotionPublisher(
      async (req) => {
        calls.push(req);
        return req.path === "/v1/pages" ? { id: "pg", url: "https://notion.so/pg" } : {};
      },
      { token: "t", parentPageId: "parent" },
    );
    const page = await pub.createPage("標題", Array.from({ length: 230 }, (_, i) => para(i)));
    expect(page).toEqual({ id: "pg", url: "https://notion.so/pg" });
    expect(calls.map((c) => c.method + " " + c.path)).toEqual(["POST /v1/pages", "PATCH /v1/blocks/pg/children", "PATCH /v1/blocks/pg/children"]);
    const first = calls[0]!.json as { parent: { page_id: string }; children: unknown[] };
    expect(first.parent.page_id).toBe("parent");
    expect(first.children).toHaveLength(100);
    expect((calls[2]!.json as { children: unknown[] }).children).toHaveLength(30);
  });

  it("uploads a file in two steps and returns the upload id", async () => {
    const calls: NotionRequest[] = [];
    const pub = new NotionPublisher(
      async (req) => {
        calls.push(req);
        return { id: "up1" };
      },
      { token: "t", parentPageId: "p" },
    );
    expect(await pub.uploadFile("a.svg", "image/svg+xml", new Uint8Array([1, 2]))).toBe("up1");
    expect(calls[0]!.path).toBe("/v1/file_uploads");
    expect(calls[1]!.path).toBe("/v1/file_uploads/up1/send");
    expect(calls[1]!.file?.filename).toBe("a.svg");
  });

  it("moves a page to the trash, and treats an already trashed or missing page as done", async () => {
    const calls: NotionRequest[] = [];
    const pub = new NotionPublisher(async (req) => (calls.push(req), {}), { token: "t", parentPageId: "p" });
    await pub.trashPage("pg");
    expect(calls).toEqual([{ method: "PATCH", path: "/v1/pages/pg", json: { in_trash: true } }]);
    for (const err of [new NotionError(404, "not found"), new NotionError(400, "Can't edit page on archived page")]) {
      const gone = new NotionPublisher(async () => { throw err; }, { token: "t", parentPageId: "p" });
      await expect(gone.trashPage("pg")).resolves.toBeUndefined();
    }
    const down = new NotionPublisher(async () => { throw new NotionError(403, "no access"); }, { token: "t", parentPageId: "p" });
    await expect(down.trashPage("pg")).rejects.toThrow("403");
  });

  it("is configured only with both token and parent page", () => {
    expect(notionConfigFromEnv({ NOTION_TOKEN: "x" })).toBeNull();
    expect(notionConfigFromEnv({ NOTION_TOKEN: "x", NOTION_PARENT_PAGE_ID: "y" })).toEqual({ token: "x", parentPageId: "y" });
  });
});
