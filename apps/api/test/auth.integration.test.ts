// Needs Postgres + a migrated ctm_test database (see import.integration.test.ts); skipped otherwise.
import { LocalStorage } from "@ctm/core";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, plainMedia, testPassword, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

describe.skipIf(!up)("authentication and permissions", () => {
  let root: string;
  let storage: LocalStorage;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-auth-"));
    storage = new LocalStorage(root);
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await truncateAll(prisma);
    w = await makeWorld(prisma);
    app = await buildApp({ prisma, storage });
  });

  const get = (url: string, cookie?: string, headers: Record<string, string> = {}) =>
    app.inject({ url, headers: { ...(cookie ? { cookie } : {}), ...headers } });
  const send = (method: "POST" | "PATCH" | "DELETE", url: string, cookie: string | undefined, payload?: object) =>
    app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });

  describe("login / session", () => {
    it("logs in, sets an HttpOnly SameSite cookie, and /me reflects roles", async () => {
      const res = await send("POST", "/api/auth/login", undefined, { email: "Admin@Example.com ", password: testPassword });
      expect(res.statusCode).toBe(200);
      const setCookie = String(res.headers["set-cookie"]);
      expect(setCookie).toMatch(/ctm_session=/);
      expect(setCookie).toMatch(/HttpOnly/i);
      expect(setCookie).toMatch(/SameSite=Lax/i);

      const cookie = setCookie.split(";")[0]!;
      const me = (await get("/api/auth/me", cookie)).json();
      expect(me.user.email).toBe("admin@example.com");
      expect(me.projects).toEqual([{ id: w.projectA.id, name: "Project A", description: null, role: "ADMIN" }]);
      expect(me.user.passwordHash).toBeUndefined();
    });

    it("stores only a hash of the session token", async () => {
      const cookie = await login(app, "viewer@example.com");
      const token = cookie.split("=")[1]!;
      const rows = await prisma.session.findMany();
      expect(rows).toHaveLength(1);
      expect(rows[0]!.id).not.toBe(token);
      expect(rows[0]!.id).toMatch(/^[0-9a-f]{64}$/);
    });

    it("answers wrong password and unknown account identically, without a cookie", async () => {
      const bad = await send("POST", "/api/auth/login", undefined, { email: "viewer@example.com", password: "nope-nope-nope" });
      const ghost = await send("POST", "/api/auth/login", undefined, { email: "ghost@example.com", password: "nope-nope-nope" });
      expect(bad.statusCode).toBe(401);
      expect(ghost.statusCode).toBe(401);
      expect(bad.json()).toEqual(ghost.json());
      expect(bad.headers["set-cookie"]).toBeUndefined();
      expect(await prisma.auditLog.count({ where: { action: "auth.login_failed" } })).toBe(2);
    });

    it("rate-limits repeated failures, even for the correct password afterwards", async () => {
      for (let i = 0; i < 5; i++) {
        await send("POST", "/api/auth/login", undefined, { email: "viewer@example.com", password: "wrong-wrong-1" });
      }
      const blocked = await send("POST", "/api/auth/login", undefined, { email: "viewer@example.com", password: testPassword });
      expect(blocked.statusCode).toBe(429);
      expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    });

    it("rejects disabled accounts, and kills their existing sessions", async () => {
      const cookie = await login(app, "editor@example.com");
      expect((await get("/api/auth/me", cookie)).statusCode).toBe(200);
      await prisma.user.update({ where: { id: w.editor.id }, data: { disabledAt: new Date() } });
      expect((await get("/api/auth/me", cookie)).statusCode).toBe(401);
      const again = await send("POST", "/api/auth/login", undefined, { email: "editor@example.com", password: testPassword });
      expect(again.statusCode).toBe(401);
    });

    it("an account without a password ('!') cannot log in", async () => {
      await prisma.user.update({ where: { id: w.viewer.id }, data: { passwordHash: "!" } });
      const res = await send("POST", "/api/auth/login", undefined, { email: "viewer@example.com", password: "!" });
      expect(res.statusCode).toBe(401);
    });

    it("logout invalidates the session", async () => {
      const cookie = await login(app, "viewer@example.com");
      expect((await send("POST", "/api/auth/logout", cookie)).statusCode).toBe(200);
      expect((await get("/api/auth/me", cookie)).statusCode).toBe(401);
      expect(await prisma.session.count()).toBe(0);
    });

    it("expired sessions are rejected and removed", async () => {
      const cookie = await login(app, "viewer@example.com");
      await prisma.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await get("/api/auth/me", cookie)).statusCode).toBe(401);
      expect(await prisma.session.count()).toBe(0);
    });

    it("a forged or garbage cookie is just 'not logged in'", async () => {
      expect((await get("/api/auth/me", "ctm_session=not-a-real-token")).statusCode).toBe(401);
    });
  });

  describe("password change", () => {
    it("needs the current password, enforces strength, and signs out other sessions", async () => {
      const a = await login(app, "viewer@example.com");
      const b = await login(app, "viewer@example.com");

      expect((await send("POST", "/api/auth/password", a, { currentPassword: "wrong-wrong-1", newPassword: "a-new-long-password" })).statusCode).toBe(403);
      expect((await send("POST", "/api/auth/password", a, { currentPassword: testPassword, newPassword: "short" })).statusCode).toBe(422);

      const ok = await send("POST", "/api/auth/password", a, { currentPassword: testPassword, newPassword: "a-new-long-password" });
      expect(ok.statusCode).toBe(200);
      expect((await get("/api/auth/me", a)).statusCode).toBe(200); // current session kept
      expect((await get("/api/auth/me", b)).statusCode).toBe(401); // others revoked

      const oldPw = await send("POST", "/api/auth/login", undefined, { email: "viewer@example.com", password: testPassword });
      expect(oldPw.statusCode).toBe(401);
      const newPw = await send("POST", "/api/auth/login", undefined, { email: "viewer@example.com", password: "a-new-long-password" });
      expect(newPw.statusCode).toBe(200);
    });
  });

  describe("CSRF origin check", () => {
    it("rejects a state-changing request from a foreign origin, accepts a same-origin one", async () => {
      const foreign = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { email: "viewer@example.com", password: testPassword },
        headers: { origin: "http://evil.example", host: "localhost:3000" },
      });
      expect(foreign.statusCode).toBe(403);

      const same = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { email: "viewer@example.com", password: testPassword },
        headers: { origin: "http://localhost:3000", host: "localhost:3000" },
      });
      expect(same.statusCode).toBe(200);
    });

    it("honours an explicit allow-list", async () => {
      const a2 = await buildApp({ prisma, storage }, { allowedOrigins: ["https://app.example.org"] });
      const res = await a2.inject({
        method: "POST",
        url: "/api/auth/login",
        payload: { email: "viewer@example.com", password: testPassword },
        headers: { origin: "https://app.example.org", host: "api.internal:3000" },
      });
      expect(res.statusCode).toBe(200);
    });
  });

  describe("role matrix on data routes", () => {
    let mediaId: string;
    let cookies: Record<"admin" | "editor" | "viewer" | "outsider", string>;

    beforeEach(async () => {
      await writeFile(join(root, "blob.bin"), "0123456789");
      await storage.put(join(root, "blob.bin"), "originals/ab/blob.bin");
      await storage.put(join(root, "blob.bin"), "proxies/ab/blob.mp4");
      const m = await prisma.media.create({
        data: {
          ...plainMedia(w.depA.id, { pcloudPath: "originals/ab/blob.bin", size: 10 }),
          thumbnail: { create: { bytes: Buffer.from("JPEGBYTES") } }, // thumbnails are served from the database
          proxyPath: "proxies/ab/blob.mp4",
          proxySizeBytes: 10n,
        },
      });
      mediaId = m.id;
      cookies = {
        admin: await login(app, "admin@example.com"),
        editor: await login(app, "editor@example.com"),
        viewer: await login(app, "viewer@example.com"),
        outsider: await login(app, "outsider@example.com"),
      };
    });

    it("anonymous requests get 401 everywhere", async () => {
      for (const url of [
        "/api/deployments",
        `/api/deployments/${w.depA.id}/media`,
        `/api/deployments/${w.depA.id}/corrections`,
        `/api/media/${mediaId}/stream`,
        `/api/projects/${w.projectA.id}/members`,
      ]) {
        expect((await get(url)).statusCode, url).toBe(401);
      }
      expect((await send("POST", `/api/deployments/${w.depA.id}/corrections`, undefined, {})).statusCode).toBe(401);
      expect((await send("POST", "/api/corrections/preview", undefined, {})).statusCode).toBe(401);
    });

    it("lists only the caller's projects, with their role", async () => {
      const mine = (await get("/api/deployments", cookies.viewer)).json();
      expect(mine.map((d: { id: string }) => d.id)).toEqual([w.depA.id]);
      expect(mine[0]).toMatchObject({ role: "VIEWER", projectName: "Project A" });
      const theirs = (await get("/api/deployments", cookies.outsider)).json();
      expect(theirs.map((d: { id: string }) => d.id)).toEqual([w.depB.id]);
    });

    it("non-members get 404 (not 403) so ids are not discoverable", async () => {
      expect((await get(`/api/deployments/${w.depA.id}/media`, cookies.outsider)).statusCode).toBe(404);
      expect((await get(`/api/media/${mediaId}/stream`, cookies.outsider)).statusCode).toBe(404);
      expect((await get(`/api/projects/${w.projectA.id}/members`, cookies.outsider)).statusCode).toBe(404);
    });

    it("viewers can read and watch but not change anything", async () => {
      expect((await get(`/api/deployments/${w.depA.id}/media`, cookies.viewer)).statusCode).toBe(200);
      expect((await get(`/api/deployments/${w.depA.id}/corrections`, cookies.viewer)).statusCode).toBe(200);
      const stream = await get(`/api/media/${mediaId}/stream`, cookies.viewer, { range: "bytes=2-4" });
      expect(stream.statusCode).toBe(206);
      expect(stream.body).toBe("234");

      const body = { input: { method: "SHIFT", offsetSec: 3600 } };
      expect((await send("POST", `/api/deployments/${w.depA.id}/corrections`, cookies.viewer, body)).statusCode).toBe(403);
      expect((await get(`/api/projects/${w.projectA.id}/members`, cookies.viewer)).statusCode).toBe(403);
    });

    it("thumbnails and proxies follow the same rules, and never leak storage keys", async () => {
      for (const kind of ["thumb", "proxy"]) {
        const url = `/api/media/${mediaId}/${kind}`;
        expect((await get(url)).statusCode, `${kind} anon`).toBe(401);
        expect((await get(url, cookies.outsider)).statusCode, `${kind} outsider`).toBe(404);
        expect((await get(url, cookies.viewer)).statusCode, `${kind} viewer`).toBe(200);
      }
      const thumb = await get(`/api/media/${mediaId}/thumb`, cookies.viewer);
      expect(thumb.headers["content-type"]).toBe("image/jpeg");
      expect(String(thumb.headers["cache-control"])).toMatch(/private/);
      expect(thumb.body).toBe("JPEGBYTES");
      // a reload revalidates with the ETag and gets an empty 304; a different tag gets the bytes again
      const etag = String(thumb.headers.etag);
      expect(etag).toMatch(/^".+"$/);
      const again = await get(`/api/media/${mediaId}/thumb`, cookies.viewer, { "if-none-match": etag });
      expect([again.statusCode, again.body]).toEqual([304, ""]);
      expect((await get(`/api/media/${mediaId}/thumb`, cookies.viewer, { "if-none-match": '"other"' })).statusCode).toBe(200);
      expect((await get(`/api/media/${mediaId}/thumb`, cookies.outsider, { "if-none-match": etag })).statusCode).toBe(404); // not a way around the check

      const part = await get(`/api/media/${mediaId}/proxy`, cookies.viewer, { range: "bytes=1-3" });
      expect(part.statusCode).toBe(206);
      expect(part.headers["content-type"]).toBe("video/mp4");
      expect(part.body).toBe("123");

      const list = (await get(`/api/deployments/${w.depA.id}/media`, cookies.viewer)).json().media[0];
      expect(list).toMatchObject({ hasThumb: true, hasProxy: true, proxySizeBytes: 10 });
      expect(JSON.stringify(list)).not.toMatch(/thumbs\/|proxies\/|originals\//);
    });

    it("404 for a derived file that has not been made yet", async () => {
      await prisma.mediaThumbnail.delete({ where: { mediaId } });
      await prisma.media.update({ where: { id: mediaId }, data: { proxyPath: null, proxySizeBytes: null } });
      expect((await get(`/api/media/${mediaId}/thumb`, cookies.viewer)).statusCode).toBe(404);
      expect((await get(`/api/media/${mediaId}/proxy`, cookies.viewer)).statusCode).toBe(404);
      const list = (await get(`/api/deployments/${w.depA.id}/media`, cookies.viewer)).json().media[0];
      expect(list).toMatchObject({ hasThumb: false, hasProxy: false, proxySizeBytes: null });
    });

    it("editors can correct and revert, but not manage members", async () => {
      const body = { input: { method: "SHIFT", offsetSec: 3600 } };
      const applied = await send("POST", `/api/deployments/${w.depA.id}/corrections`, cookies.editor, body);
      expect(applied.statusCode).toBe(201);
      const id = applied.json().correctionId as string;

      expect((await send("POST", `/api/corrections/${id}/revert`, cookies.viewer)).statusCode).toBe(403);
      expect((await send("POST", `/api/corrections/${id}/revert`, cookies.outsider)).statusCode).toBe(404);
      expect((await send("POST", `/api/corrections/${id}/revert`, cookies.editor)).statusCode).toBe(200);
      expect((await get(`/api/projects/${w.projectA.id}/members`, cookies.editor)).statusCode).toBe(403);
    });

    it("the audit trail records who applied a correction", async () => {
      await send("POST", `/api/deployments/${w.depA.id}/corrections`, cookies.editor, { input: { method: "SHIFT", offsetSec: 60 } });
      const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "time_correction.apply" } });
      expect(log.userId).toBe(w.editor.id);
    });
  });

  describe("member management (ADMIN)", () => {
    let admin: string;
    beforeEach(async () => {
      admin = await login(app, "admin@example.com");
    });
    const base = () => `/api/projects/${w.projectA.id}/members`;

    it("lists members with roles", async () => {
      const rows = (await get(base(), admin)).json();
      expect(rows.map((r: { email: string; role: string }) => [r.email, r.role])).toEqual([
        ["admin@example.com", "ADMIN"],
        ["editor@example.com", "EDITOR"],
        ["viewer@example.com", "VIEWER"],
      ]);
    });

    it("adds an existing user by email, rejects unknown users and duplicates", async () => {
      expect((await send("POST", base(), admin, { email: "ghost@example.com", role: "VIEWER" })).statusCode).toBe(404);
      expect((await send("POST", base(), admin, { email: "outsider@example.com", role: "EDITOR" })).statusCode).toBe(201);
      expect((await send("POST", base(), admin, { email: "outsider@example.com", role: "EDITOR" })).statusCode).toBe(409);
      expect((await send("POST", base(), admin, { email: "not-an-email", role: "EDITOR" })).statusCode).toBe(400);
      expect((await send("POST", base(), admin, { email: "x@example.com", role: "OWNER" })).statusCode).toBe(400);
      const out = await login(app, "outsider@example.com");
      expect((await get("/api/deployments", out)).json()).toHaveLength(2); // now sees A too
    });

    it("changes a role and the change takes effect immediately", async () => {
      const viewer = await login(app, "viewer@example.com");
      const body = { input: { method: "SHIFT", offsetSec: 60 } };
      expect((await send("POST", `/api/deployments/${w.depA.id}/corrections`, viewer, body)).statusCode).toBe(403);
      expect((await send("PATCH", `${base()}/${w.viewer.id}`, admin, { role: "EDITOR" })).statusCode).toBe(200);
      expect((await send("POST", `/api/deployments/${w.depA.id}/corrections`, viewer, body)).statusCode).toBe(201);
    });

    it("never leaves a project without an admin", async () => {
      expect((await send("PATCH", `${base()}/${w.admin.id}`, admin, { role: "VIEWER" })).statusCode).toBe(409);
      expect((await send("DELETE", `${base()}/${w.admin.id}`, admin)).statusCode).toBe(409);
      // with a second admin, the first may step down
      await send("PATCH", `${base()}/${w.editor.id}`, admin, { role: "ADMIN" });
      expect((await send("PATCH", `${base()}/${w.admin.id}`, admin, { role: "VIEWER" })).statusCode).toBe(200);
    });

    it("removes a member, who then loses access", async () => {
      const viewer = await login(app, "viewer@example.com");
      expect((await send("DELETE", `${base()}/${w.viewer.id}`, admin)).statusCode).toBe(200);
      expect((await get(`/api/deployments/${w.depA.id}/media`, viewer)).statusCode).toBe(404);
      expect((await send("DELETE", `${base()}/${w.viewer.id}`, admin)).statusCode).toBe(404);
    });
  });
});
