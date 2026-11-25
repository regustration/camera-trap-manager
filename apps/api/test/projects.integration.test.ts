import { LocalStorage } from "@ctm/core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.ts";
import { connect, login, makeWorld, testPassword, truncateAll } from "./helpers.ts";

process.env.NODE_ENV = "test";
const { prisma, up } = await connect();

describe.skipIf(!up)("projects and account creation", () => {
  let root: string;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let w: Awaited<ReturnType<typeof makeWorld>>;
  let c: Record<"admin" | "editor" | "viewer" | "outsider", string>;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "ctm-projects-"));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await truncateAll(prisma);
    w = await makeWorld(prisma);
    app = await buildApp({ prisma, storage: new LocalStorage(root) });
    c = {
      admin: await login(app, "admin@example.com"),
      editor: await login(app, "editor@example.com"),
      viewer: await login(app, "viewer@example.com"),
      outsider: await login(app, "outsider@example.com"),
    };
  });

  const send = (method: "POST" | "PATCH" | "DELETE", url: string, cookie: string | undefined, payload?: object) =>
    app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });
  const me = async (cookie: string) => (await app.inject({ url: "/api/auth/me", headers: { cookie } })).json();

  describe("create", () => {
    it("needs login", async () => {
      expect((await send("POST", "/api/projects", undefined, { name: "X" })).statusCode).toBe(401);
    });

    it("makes the creator its admin, and it shows up in /me with the description", async () => {
      const res = await send("POST", "/api/projects", c.viewer, { name: "  新專案 ", description: "樣區 A" });
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ name: "新專案", description: "樣區 A", role: "ADMIN" });
      const list = (await me(c.viewer)).projects as Array<{ name: string; role: string; description: string | null }>;
      expect(list.find((p) => p.name === "新專案")).toMatchObject({ role: "ADMIN", description: "樣區 A" });
      // …and the creator can manage it right away
      expect((await app.inject({ url: `/api/projects/${res.json().id}/members`, headers: { cookie: c.viewer } })).statusCode).toBe(200);
    });

    it("does not give anyone else access", async () => {
      const id = (await send("POST", "/api/projects", c.viewer, { name: "私人" })).json().id;
      expect((await app.inject({ url: `/api/projects/${id}/cameras`, headers: { cookie: c.outsider } })).statusCode).toBe(404);
    });

    it("rejects an empty name and a duplicate (case-insensitive) among your own projects", async () => {
      expect((await send("POST", "/api/projects", c.admin, { name: "   " })).statusCode).toBe(400);
      expect((await send("POST", "/api/projects", c.admin, { name: "project a" })).statusCode).toBe(409);
      // someone else's project of the same name is not a clash
      expect((await send("POST", "/api/projects", c.outsider, { name: "project a" })).statusCode).toBe(201);
    });

    it("is audited", async () => {
      const id = (await send("POST", "/api/projects", c.editor, { name: "稽核" })).json().id;
      expect(await prisma.auditLog.count({ where: { action: "project.create", entityId: id } })).toBe(1);
    });
  });

  describe("rename / describe", () => {
    it("admins only; others see 403 or 404", async () => {
      const url = `/api/projects/${w.projectA.id}`;
      expect((await send("PATCH", url, c.editor, { name: "Z" })).statusCode).toBe(403);
      expect((await send("PATCH", url, c.viewer, { name: "Z" })).statusCode).toBe(403);
      expect((await send("PATCH", url, c.outsider, { name: "Z" })).statusCode).toBe(404);
      expect((await send("PATCH", url, undefined, { name: "Z" })).statusCode).toBe(401);
      expect((await send("PATCH", url, c.admin, { name: "改名了", description: "新說明" })).statusCode).toBe(200);
      expect(await prisma.project.findUnique({ where: { id: w.projectA.id } })).toMatchObject({ name: "改名了", description: "新說明" });
    });

    it("clears the description when emptied, and may keep its own name", async () => {
      await send("PATCH", `/api/projects/${w.projectA.id}`, c.admin, { name: "Project A", description: "x" });
      await send("PATCH", `/api/projects/${w.projectA.id}`, c.admin, { name: "Project A", description: "  " });
      expect((await prisma.project.findUniqueOrThrow({ where: { id: w.projectA.id } })).description).toBeNull();
    });

    it("rejects a name another of your projects already uses", async () => {
      const other = (await send("POST", "/api/projects", c.admin, { name: "Other" })).json().id;
      expect((await send("PATCH", `/api/projects/${other}`, c.admin, { name: "PROJECT A" })).statusCode).toBe(409);
    });
  });

  describe("delete", () => {
    it("refuses while deployments exist, and leaves everything intact", async () => {
      const res = await send("DELETE", `/api/projects/${w.projectA.id}`, c.admin);
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toBe("has_deployments");
      expect(await prisma.project.count({ where: { id: w.projectA.id } })).toBe(1);
    });

    it("admins only", async () => {
      const id = (await send("POST", "/api/projects", c.editor, { name: "空的" })).json().id;
      expect((await send("DELETE", `/api/projects/${id}`, c.outsider)).statusCode).toBe(404);
      await prisma.projectMember.create({ data: { projectId: id, userId: w.viewer.id, role: "EDITOR" } });
      expect((await send("DELETE", `/api/projects/${id}`, c.viewer)).statusCode).toBe(403);
      expect(await prisma.project.count({ where: { id } })).toBe(1);
    });

    it("deletes an empty project with its cameras, species and memberships, but keeps the users", async () => {
      const id = (await send("POST", "/api/projects", c.editor, { name: "空的" })).json().id;
      await prisma.camera.create({ data: { projectId: id, name: "c", brand: "BUSHNELL" } });
      await prisma.species.create({ data: { projectId: id, commonName: "山羌" } });
      expect((await send("DELETE", `/api/projects/${id}`, c.editor)).statusCode).toBe(200);
      expect(await prisma.project.count({ where: { id } })).toBe(0);
      expect(await prisma.camera.count({ where: { projectId: id } })).toBe(0);
      expect(await prisma.species.count({ where: { projectId: id } })).toBe(0);
      expect(await prisma.user.count({ where: { id: w.editor.id } })).toBe(1);
      expect(await prisma.auditLog.count({ where: { action: "project.delete", entityId: id } })).toBe(1);
    });
  });

  describe("adding a member with a new account", () => {
    const url = () => `/api/projects/${w.projectA.id}/members`;
    const NEW = "new.person@example.com";

    it("creates the account with the initial password, which then logs in", async () => {
      const pw = `${testPassword}-new`;
      const res = await send("POST", url(), c.admin, { email: NEW, role: "EDITOR", password: pw, name: "新同事" });
      expect(res.statusCode).toBe(201);
      const user = await prisma.user.findUniqueOrThrow({ where: { email: NEW } });
      expect(user.name).toBe("新同事");
      expect(user.passwordHash).not.toContain(pw); // hashed
      expect(await prisma.projectMember.findUnique({ where: { projectId_userId: { projectId: w.projectA.id, userId: user.id } } })).toMatchObject({ role: "EDITOR" });
      expect(await login(app, NEW, pw)).toContain("ctm_session");
      expect(await prisma.auditLog.count({ where: { action: "user.create", userId: w.admin.id } })).toBe(1);
    });

    it("rejects a weak password without creating anything", async () => {
      const res = await send("POST", url(), c.admin, { email: NEW, role: "VIEWER", password: "short" });
      expect(res.statusCode).toBe(422);
      expect(await prisma.user.count({ where: { email: NEW } })).toBe(0);
    });

    it("still says 'not found' when no password is given", async () => {
      const res = await send("POST", url(), c.admin, { email: NEW, role: "VIEWER" });
      expect(res.statusCode).toBe(404);
      expect(res.json().error).toBe("user_not_found");
    });

    it("never overwrites an existing account's password", async () => {
      const before = (await prisma.user.findUniqueOrThrow({ where: { id: w.outsider.id } })).passwordHash;
      const res = await send("POST", url(), c.admin, { email: "outsider@example.com", role: "VIEWER", password: `${testPassword}-hijack` });
      expect(res.statusCode).toBe(409);
      expect(res.json().error).toBe("account_exists");
      expect((await prisma.user.findUniqueOrThrow({ where: { id: w.outsider.id } })).passwordHash).toBe(before);
      expect(await prisma.projectMember.count({ where: { projectId: w.projectA.id, userId: w.outsider.id } })).toBe(0);
    });

    it("only admins can create accounts this way", async () => {
      const res = await send("POST", url(), c.editor, { email: NEW, role: "VIEWER", password: `${testPassword}-x` });
      expect(res.statusCode).toBe(403);
      expect(await prisma.user.count({ where: { email: NEW } })).toBe(0);
    });
  });
});
