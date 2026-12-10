// How a report shares original files: one pCloud public link per media (permanent, unlike getfilelink URLs).
// The interface is small so tests pass a fake and never touch pCloud.
import type { PCloud } from "@ctm/pcloud";

export interface ShareableMedia {
  id: string;
  /** pCloud file id, when the importer recorded it. */
  pcloudFileId: bigint | null;
  /** Storage key relative to the storage root, e.g. originals/ab/ab12....mp4. */
  pcloudPath: string | null;
}

export interface ShareProvider {
  link(media: ShareableMedia): Promise<{ linkId: number; url: string }>;
  revoke(linkId: number): Promise<void>;
}

/**
 * Real provider. `storagePath` is where STORAGE_DIR sits inside the pCloud API app's root (e.g. /storage when the app is
 * "Specific folder only" and STORAGE_DIR=P:\Applications\camera-trap-manager\storage on pCloud Drive), so a media key maps to
 * `${storagePath}/${key}`.
 * Needs PCLOUD_ACCESS_TOKEN and PCLOUD_STORAGE_PATH; returns null when either is missing.
 */
export async function pcloudShareFromEnv(env: NodeJS.ProcessEnv = process.env): Promise<ShareProvider | null> {
  const token = env.PCLOUD_ACCESS_TOKEN?.trim();
  const storagePath = env.PCLOUD_STORAGE_PATH?.trim().replace(/\/+$/, "");
  if (!token || !storagePath) return null;
  const { PCloud } = await import("@ctm/pcloud");
  const client: PCloud = new PCloud({ host: env.PCLOUD_API_HOST?.trim() || "api.pcloud.com", token });
  return {
    async link(m) {
      let fileId: number | bigint | null = m.pcloudFileId;
      if (fileId === null) {
        if (!m.pcloudPath) throw new Error(`media ${m.id} has no stored original`);
        fileId = (await client.statPath(`${storagePath}/${m.pcloudPath}`)).fileid;
      }
      return client.publicLink(fileId);
    },
    async revoke(linkId) {
      await client.deletePublicLink(linkId);
    },
  };
}
