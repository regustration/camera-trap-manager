import { LocalStorage } from "@ctm/core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, testPassword, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();
const UNKNOWN = "018f0000-0000-7000-8000-000000000000";

describe.skipIf(!up)("account management", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let c: Record<"admin" | "editor" | "outsider", string>;
  let boss: string; // system administrator (not a member of any project)
  let bossId: string;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-users-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await truncateAll(prisma);
    w = await makeWorld(prisma);
    const b = await prisma.user.create({
      data: { email: "boss@example.com", name: "Boss", passwordHash: w.admin.passwordHash, isSuperuser: true },
    });
    bossId = b.id;
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    c = {
      admin: await login(app, "admin@example.com"), // ADMIN of project A, but not a system administrator
      editor: await login(app, "editor@example.com"),
      outsider: await login(app, "outsider@example.com"),
    };
    boss = await login(app, "boss@example.com");
  });

  const send = (method: "GET" | "POST" | "PATCH", url: string, cookie: string | undefined, payload?: object) =>
    app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });
  const newPw = () => `${testPassword}-changed`;
  const auditActions = async (entityId: string) =>
    (await prisma.auditLog.findMany({ where: { entityId, entity: "User" }, orderBy: { createdAt: "asc" } })).map((a) => a.action);

  describe("who may use it", () => {
    it("needs login (401)", async () => {
      expect((await send("GET", "/api/users", undefined)).statusCode).toBe(401);
      expect((await send("POST", "/api/users", undefined, { email: "a@b.co", password: newPw() })).statusCode).toBe(401);
    });

    it("project admins and everyone else are refused (403), on every endpoint", async () => {
      for (const cookie of [c.admin, c.editor, c.outsider]) {
        expect((await send("GET", "/api/users", cookie)).statusCode).toBe(403);
        expect((await send("POST", "/api/users", cookie, { email: "x@example.com", password: newPw() })).statusCode).toBe(403);
        expect((await send("PATCH", `/api/users/${w.viewer.id}`, cookie, { disabled: true })).statusCode).toBe(403);
        expect((await send("POST", `/api/users/${w.viewer.id}/password`, cookie, { password: newPw() })).statusCode).toBe(403);
      }
      expect(await prisma.user.findUniqueOrThrow({ where: { id: w.viewer.id } })).toMatchObject({ disabledAt: null });
    });

    it("loses access the moment the flag is revoked, without logging in again", async () => {
      expect((await send("GET", "/api/users", boss)).statusCode).toBe(200);
      await prisma.user.update({ where: { id: bossId }, data: { isSuperuser: false } });
      expect((await send("GET", "/api/users", boss)).statusCode).toBe(403);
    });

    it("/me tells the page whether to show the users panel", async () => {
      expect((await send("GET", "/api/auth/me", boss)).json().user.isSuperuser).toBe(true);
      expect((await send("GET", "/api/auth/me", c.admin)).json().user.isSuperuser).toBe(false);
    });
  });

  describe("list", () => {
    it("shows every account with status and projects, and never a password hash", async () => {
      await prisma.user.update({ where: { id: w.viewer.id }, data: { passwordHash: "!" } });
      const res = await send("GET", "/api/users", boss);
      expect(res.statusCode).toBe(200);
      const rows = res.json() as Array<Record<string, unknown>>;
      expect(rows.map((r) => r.email)).toEqual([
        "admin@example.com",
        "boss@example.com",
        "editor@example.com",
        "outsider@example.com",
        "viewer@example.com",
      ]);
      expect(JSON.stringify(rows)).not.toContain("scrypt");
      expect(rows.every((r) => !("passwordHash" in r))).toBe(true);
      const byEmail = new Map(rows.map((r) => [r.email, r]));
      expect(byEmail.get("viewer@example.com")).toMatchObject({ hasPassword: false, disabled: false, isSuperuser: false });
      expect(byEmail.get("admin@example.com")).toMatchObject({ hasPassword: true, projects: [{ name: "Project A", role: "ADMIN" }] });
      expect(byEmail.get("boss@example.com")).toMatchObject({ isSuperuser: true, projects: [] });
    });
  });

  describe("create", () => {
    it("creates an account that can log in", async () => {
      const res = await send("POST", "/api/users", boss, { email: "  New@Example.com ", password: newPw(), name: "新人" });
      expect(res.statusCode).toBe(201);
      expect(await prisma.user.findUniqueOrThrow({ where: { email: "new@example.com" } })).toMatchObject({ name: "新人", isSuperuser: false });
      expect(await login(app, "new@example.com", newPw())).toContain("ctm_session");
      expect(await prisma.auditLog.count({ where: { action: "user.create", userId: bossId } })).toBe(1);
    });

    it("rejects weak passwords, bad emails and existing accounts", async () => {
      expect((await send("POST", "/api/users", boss, { email: "n@example.com", password: "short" })).statusCode).toBe(422);
      expect((await send("POST", "/api/users", boss, { email: "not-an-email", password: newPw() })).statusCode).toBe(400);
      expect((await send("POST", "/api/users", boss, { email: "viewer@example.com", password: newPw() })).statusCode).toBe(409);
      expect(await prisma.user.count({ where: { email: "n@example.com" } })).toBe(0);
    });
  });

  describe("reset password", () => {
    it("sets the new password, signs the person out everywhere, and the old password stops working", async () => {
      const before = await login(app, "viewer@example.com");
      expect((await send("GET", "/api/auth/me", before)).statusCode).toBe(200);
      expect((await send("POST", `/api/users/${w.viewer.id}/password`, boss, { password: newPw() })).statusCode).toBe(200);
      expect((await send("GET", "/api/auth/me", before)).statusCode).toBe(401); // old session is gone
      await expect(login(app, "viewer@example.com")).rejects.toThrow(); // old password
      expect(await login(app, "viewer@example.com", newPw())).toContain("ctm_session");
      expect(await prisma.auditLog.count({ where: { action: "user.password_reset", entityId: w.viewer.id } })).toBe(1);
    });

    it("works for an account that never had a password", async () => {
      await prisma.user.update({ where: { id: w.viewer.id }, data: { passwordHash: "!" } });
      expect((await send("POST", `/api/users/${w.viewer.id}/password`, boss, { password: newPw() })).statusCode).toBe(200);
      expect(await login(app, "viewer@example.com", newPw())).toContain("ctm_session");
    });

    it("rejects weak passwords, unknown users, and resetting yourself", async () => {
      expect((await send("POST", `/api/users/${w.viewer.id}/password`, boss, { password: "short" })).statusCode).toBe(422);
      expect((await send("POST", `/api/users/${UNKNOWN}/password`, boss, { password: newPw() })).statusCode).toBe(404);
      const self = await send("POST", `/api/users/${bossId}/password`, boss, { password: newPw() });
      expect(self.statusCode).toBe(409);
      expect(self.json().error).toBe("self_reset");
    });
  });

  describe("disable / enable", () => {
    it("disabling signs the person out at once and blocks login; enabling restores it", async () => {
      const session = await login(app, "editor@example.com");
      expect((await send("PATCH", `/api/users/${w.editor.id}`, boss, { disabled: true })).statusCode).toBe(200);
      expect((await send("GET", "/api/auth/me", session)).statusCode).toBe(401);
      await expect(login(app, "editor@example.com")).rejects.toThrow();
      expect((await send("PATCH", `/api/users/${w.editor.id}`, boss, { disabled: false })).statusCode).toBe(200);
      expect(await login(app, "editor@example.com")).toContain("ctm_session");
      expect(await auditActions(w.editor.id)).toEqual(["user.disable", "user.enable"]);
    });

    it("keeps the original disable time when disabled twice, and writes no audit noise", async () => {
      await send("PATCH", `/api/users/${w.editor.id}`, boss, { disabled: true });
      const first = (await prisma.user.findUniqueOrThrow({ where: { id: w.editor.id } })).disabledAt;
      await send("PATCH", `/api/users/${w.editor.id}`, boss, { disabled: true });
      expect((await prisma.user.findUniqueOrThrow({ where: { id: w.editor.id } })).disabledAt).toEqual(first);
      expect(await prisma.auditLog.count({ where: { action: "user.disable" } })).toBe(1);
    });

    it("cannot disable yourself", async () => {
      const res = await send("PATCH", `/api/users/${bossId}`, boss, { disabled: true });
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toBe("self_disable");
    });

    it("a disabled system administrator has no powers left", async () => {
      const other = await prisma.user.create({ data: { email: "boss2@example.com", passwordHash: w.admin.passwordHash, isSuperuser: true } });
      const s2 = await login(app, "boss2@example.com");
      await send("PATCH", `/api/users/${other.id}`, boss, { disabled: true });
      expect((await send("GET", "/api/users", s2)).statusCode).toBe(401);
    });
  });

  describe("system administrator flag", () => {
    it("grants and revokes, with audit, effective immediately", async () => {
      expect((await send("PATCH", `/api/users/${w.admin.id}`, boss, { isSuperuser: true })).statusCode).toBe(200);
      expect((await send("GET", "/api/users", c.admin)).statusCode).toBe(200);
      expect((await send("PATCH", `/api/users/${w.admin.id}`, boss, { isSuperuser: false })).statusCode).toBe(200);
      expect((await send("GET", "/api/users", c.admin)).statusCode).toBe(403);
      expect(await auditActions(w.admin.id)).toEqual(["user.grant_superuser", "user.revoke_superuser"]);
    });

    it("never lets the last active system administrator go away", async () => {
      const res = await send("PATCH", `/api/users/${bossId}`, boss, { isSuperuser: false });
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toBe("last_superuser");
      expect((await prisma.user.findUniqueOrThrow({ where: { id: bossId } })).isSuperuser).toBe(true);
    });

    it("a disabled administrator does not count as 'another one'", async () => {
      await prisma.user.create({ data: { email: "boss2@example.com", passwordHash: "!", isSuperuser: true, disabledAt: new Date() } });
      expect((await send("PATCH", `/api/users/${bossId}`, boss, { isSuperuser: false })).statusCode).toBe(409);
    });

    it("an administrator can step down once another active one exists", async () => {
      await send("PATCH", `/api/users/${w.admin.id}`, boss, { isSuperuser: true });
      expect((await send("PATCH", `/api/users/${bossId}`, boss, { isSuperuser: false })).statusCode).toBe(200);
    });
  });

  describe("rename", () => {
    it("changes the display name, and an empty name clears it", async () => {
      await send("PATCH", `/api/users/${w.viewer.id}`, boss, { name: " 新名字 " });
      expect((await prisma.user.findUniqueOrThrow({ where: { id: w.viewer.id } })).name).toBe("新名字");
      await send("PATCH", `/api/users/${w.viewer.id}`, boss, { name: "" });
      expect((await prisma.user.findUniqueOrThrow({ where: { id: w.viewer.id } })).name).toBeNull();
    });

    it("rejects an empty patch and an unknown user", async () => {
      expect((await send("PATCH", `/api/users/${w.viewer.id}`, boss, {})).statusCode).toBe(400);
      expect((await send("PATCH", `/api/users/${UNKNOWN}`, boss, { name: "x" })).statusCode).toBe(404);
    });
  });
});
