import { createPrisma } from "@ctm/db";
import { randomBytes } from "node:crypto";
import type { buildApp } from "../src/app.ts";
import { hashPassword } from "../src/auth/password.ts";

export const TEST_URL = process.env.TEST_DATABASE_URL ?? "postgresql://ctm:ctm@localhost:5432/ctm_test";

export async function connect() {
  const prisma = createPrisma(TEST_URL);
  try {
    await prisma.$queryRaw`SELECT 1`;
    return { prisma, up: true };
  } catch {
    return { prisma, up: false };
  }
}

export async function truncateAll(prisma: ReturnType<typeof createPrisma>) {
  await prisma.$executeRawUnsafe(
    `TRUNCATE "Session","AuditLog","Report","ReportItem","Job","Observation","MediaTag","AlbumMedia","Media","Event","TimeCorrection","ImportBatch","InboxScan","CloudSync","Deployment","Camera","Species","TaxonCatalog","Tag","Album","ProjectMember","Project","User" CASCADE`,
  );
}

/** Random per-run test password; hashed once and reused because scrypt is deliberately slow. */
export const testPassword = `T3st-${randomBytes(9).toString("hex")}`;
let hashed: Promise<string> | undefined;
export const testPasswordHash = () => (hashed ??= hashPassword(testPassword));

type App = Awaited<ReturnType<typeof buildApp>>;

/** Log in through the real endpoint and return the Cookie header value for later requests. */
export async function login(app: App, email: string, password = testPassword): Promise<string> {
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { email, password } });
  if (res.statusCode !== 200) throw new Error(`login failed for ${email}: ${res.statusCode} ${res.body}`);
  const raw = res.headers["set-cookie"];
  const header = Array.isArray(raw) ? raw[0]! : String(raw);
  return header.split(";")[0]!;
}

/** Two projects. A: admin/editor/viewer (+ a deployment). B: another deployment nobody in A belongs to. */
export async function makeWorld(prisma: ReturnType<typeof createPrisma>) {
  const passwordHash = await testPasswordHash();
  const mk = (email: string) => prisma.user.create({ data: { email, name: email.split("@")[0], passwordHash } });
  const [admin, editor, viewer, outsider] = await Promise.all([
    mk("admin@example.com"),
    mk("editor@example.com"),
    mk("viewer@example.com"),
    mk("outsider@example.com"),
  ]);
  const projectA = await prisma.project.create({ data: { name: "Project A" } });
  const projectB = await prisma.project.create({ data: { name: "Project B" } });
  await prisma.projectMember.createMany({
    data: [
      { projectId: projectA.id, userId: admin.id, role: "ADMIN" },
      { projectId: projectA.id, userId: editor.id, role: "EDITOR" },
      { projectId: projectA.id, userId: viewer.id, role: "VIEWER" },
      { projectId: projectB.id, userId: outsider.id, role: "ADMIN" },
    ],
  });
  const dep = async (projectId: string, name: string) => {
    const camera = await prisma.camera.create({ data: { projectId, name, brand: "BUSHNELL" } });
    return prisma.deployment.create({
      data: {
        projectId,
        cameraId: camera.id,
        timezone: "Asia/Taipei",
        deploymentStart: new Date("2026-07-01T00:00:00Z"),
        deploymentEnd: new Date("2026-10-01T00:00:00Z"),
      },
    });
  };
  return { admin, editor, viewer, outsider, projectA, projectB, depA: await dep(projectA.id, "cam-a"), depB: await dep(projectB.id, "cam-b") };
}

/** A media row without going through the importer (no ffprobe/hashing needed). */
export function plainMedia(deploymentId: string, over: Partial<{ pcloudPath: string; sha256: string; size: number }> = {}) {
  return {
    deploymentId,
    type: "VIDEO" as const,
    originalFilename: "x.mov",
    sha256: over.sha256 ?? randomBytes(16).toString("hex"),
    sizeBytes: BigInt(over.size ?? 100),
    pcloudPath: over.pcloudPath ?? null,
    mimeType: "video/quicktime",
    cameraTimeRaw: new Date("2026-07-22T10:00:00Z"),
    cameraTimeSource: "CONTAINER" as const,
    containerTime: new Date("2026-07-22T10:00:00Z"), // recompute re-derives from the stored source times
    takenAt: new Date("2026-07-22T02:00:00Z"),
  };
}
