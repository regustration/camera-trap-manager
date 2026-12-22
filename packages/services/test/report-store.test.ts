import { describe, expect, it } from "vitest";
import { R2ReportStore } from "../src/report-store.ts";

/** A bucket kept in memory behind the S3 calls the store makes. */
function bucket() {
  const objects = new Map<string, string>();
  const log: string[] = [];
  let failDelete = false;
  const fake = (async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const key = url.pathname.replace(/^\/b\/?/, "");
    log.push(`${init.method} ${key}`);
    if (init.method === "PUT") objects.set(key, String(init.body));
    else if (init.method === "DELETE") {
      if (failDelete) return new Response("no", { status: 500 });
      objects.delete(key);
    } else {
      const prefix = url.searchParams.get("prefix")!;
      const keys = [...objects.keys()].filter((k) => k.startsWith(prefix));
      return new Response(`<R>${keys.map((k) => `<Key>${k}</Key>`).join("")}<IsTruncated>false</IsTruncated></R>`);
    }
    return new Response(null);
  }) as unknown as typeof fetch;
  const store = new R2ReportStore({ accountId: "a", bucket: "b", accessKeyId: "k", secretAccessKey: "s" }, { fetch: fake });
  return { objects, log, store, breakDelete: () => (failDelete = true) };
}
const jpg = (s: string) => ({ bytes: s as unknown as Uint8Array, contentType: "image/jpeg" });

describe("report copy in R2", () => {
  it("writes the payload last and drops pictures that are no longer featured", async () => {
    const b = bucket();
    await b.store.put("t1", { rev: 1 }, [jpg("one"), jpg("two")]);
    b.log.length = 0;
    await b.store.put("t1", { rev: 2 }, [jpg("one")]);
    expect([...b.objects.keys()].sort()).toEqual(["reports/t1/payload.json", "reports/t1/thumb/1.jpg"]);
    expect(b.log.filter((l) => l.startsWith("PUT"))).toEqual(["PUT reports/t1/thumb/1.jpg", "PUT reports/t1/payload.json"]);
  });

  it("removes one report only, and says so when it could not", async () => {
    const b = bucket();
    await b.store.put("t1", {}, [jpg("x")]);
    await b.store.put("t2", {}, []);
    await b.store.remove("t1");
    expect([...b.objects.keys()]).toEqual(["reports/t2/payload.json"]);
    b.breakDelete();
    await expect(b.store.remove("t2")).rejects.toThrow("HTTP 500");
  });
});
