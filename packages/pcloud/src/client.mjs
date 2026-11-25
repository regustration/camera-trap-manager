// Minimal pCloud HTTP API client (no dependencies, Node >= 20).
// US accounts use api.pcloud.com, EU accounts use eapi.pcloud.com.
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";

export class PCloudError extends Error {
  constructor(method, result, error) {
    super(`pCloud ${method} failed: ${result} ${error ?? ""}`.trim());
    this.method = method;
    this.result = result;
  }
}

export class PCloud {
  /** tokenParam: "access_token" for OAuth2 tokens, "auth" for tokens from passwordLogin(). */
  constructor({ host = "api.pcloud.com", token, tokenParam = "access_token" }) {
    if (!token) throw new Error("PCloud: token is required");
    this.base = `https://${host}`;
    this.token = token;
    this.tokenParam = tokenParam;
  }

  async #json(method, params = {}, init = {}) {
    const url = new URL(`${this.base}/${method}`);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }
    url.searchParams.set(this.tokenParam, this.token);
    const res = await fetch(url, init);
    const body = await res.json();
    if (body.result !== 0) throw new PCloudError(method, body.result, body.error);
    return body;
  }

  userinfo() {
    return this.#json("userinfo");
  }

  /** Create every segment of an absolute path like /CameraApp/inbox. Returns the folder metadata. */
  async ensureFolder(path) {
    let current = "/";
    let meta;
    for (const seg of path.split("/").filter(Boolean)) {
      const next = current === "/" ? `/${seg}` : `${current}/${seg}`;
      ({ metadata: meta } = await this.#json("createfolderifnotexists", { path: next }));
      current = next;
    }
    return meta;
  }

  listFolder(pathOrId) {
    return typeof pathOrId === "number"
      ? this.#json("listfolder", { folderid: pathOrId })
      : this.#json("listfolder", { path: pathOrId });
  }

  /** Streams a local file into `folderId`. Returns the file metadata. */
  async upload(localPath, folderId, filename) {
    const { size } = await stat(localPath);
    const { metadata } = await this.#json(
      "uploadfile",
      { folderid: folderId, filename, nopartial: 1 },
      {
        method: "POST",
        body: Readable.toWeb(createReadStream(localPath)),
        duplex: "half",
        headers: { "Content-Length": String(size), "Content-Type": "application/octet-stream" },
      },
    );
    return metadata[0];
  }

  checksum(fileId) {
    return this.#json("checksumfile", { fileid: fileId });
  }

  /** Temporary download/stream URL (supports Range). Expires; never persist it. */
  async fileLink(fileId) {
    const r = await this.#json("getfilelink", { fileid: fileId });
    return { url: `https://${r.hosts[0]}${r.path}`, expires: r.expires };
  }

  async thumbLink(fileId, size = "640x360") {
    const r = await this.#json("getthumblink", { fileid: fileId, size, type: "jpeg" });
    return `https://${r.hosts[0]}${r.path}`;
  }

  /** Move/rename inside the account. Instant, no re-upload. */
  moveFile(fileId, toPath) {
    return this.#json("renamefile", { fileid: fileId, topath: toPath });
  }

  deleteFile(fileId) {
    return this.#json("deletefile", { fileid: fileId });
  }

  deleteFolderRecursive(folderId) {
    return this.#json("deletefolderrecursive", { folderid: folderId });
  }

  /** diffid=0 (or omitted) => latest state marker; pass a stored diffid for changes since then. */
  diff(diffid, limit = 100) {
    return this.#json("diff", { diffid, limit });
  }

  createUploadLink(folderId, comment = "camera trap import") {
    return this.#json("createuploadlink", { folderid: folderId, comment });
  }
}

/**
 * Fallback when no OAuth app is available: log in with account credentials and get an `auth` token.
 * Credentials go in a POST body (never the URL) and are not stored; only the token is returned.
 */
export async function passwordLogin({ username, password, code, host = "api.pcloud.com" }) {
  const form = { getauth: "1", username, password };
  if (code) form.code = code; // two-factor code; the API answers 1022 "Please provide 'code'" without it
  const res = await fetch(`https://${host}/userinfo`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form),
  });
  const body = await res.json();
  if (body.result !== 0) throw new PCloudError("userinfo(login)", body.result, body.error);
  return { auth: body.auth, userid: body.userid, locationid: body.locationid };
}

/** Exchange an OAuth2 authorization code for an access token. */
export async function exchangeCode({ clientId, clientSecret, code, host = "api.pcloud.com" }) {
  const url = new URL(`https://${host}/oauth2_token`);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("client_secret", clientSecret);
  url.searchParams.set("code", code);
  const body = await (await fetch(url)).json();
  if (!body.access_token) throw new Error(`oauth2_token failed: ${JSON.stringify(body)}`);
  return body; // { access_token, token_type, uid, locationid? }
}
