// Minimal pCloud HTTP API client (no dependencies, Node >= 20).
// US accounts use api.pcloud.com, EU accounts use eapi.pcloud.com.
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";

export class PCloudError extends Error {
  /** `extra` may only carry harmless fields (e.g. tfatype): errors get printed, so never put tokens in it. */
  constructor(method, result, error, extra = {}) {
    super(`pCloud ${method} failed: ${result} ${error ?? ""}`.trim());
    this.method = method;
    this.result = result;
    Object.assign(this, extra);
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

  /** File metadata by absolute path (e.g. "/CameraApp/storage/originals/ab/ab12.mp4"). Throws PCloudError 2009 if missing. */
  async statPath(path) {
    const { metadata } = await this.#json("stat", { path });
    return metadata;
  }

  /**
   * Permanent public share link of a file (https://u.pcloud.link/publink/show?code=...), unlike fileLink() it does not
   * expire. Asking again for a file that is already shared returns the same link. Returns { linkId, url }.
   */
  async publicLink(fileId) {
    const r = await this.#json("getfilepublink", { fileid: fileId });
    return { linkId: r.linkid, url: r.link };
  }

  /** Stops sharing: the link stops working at once. */
  deletePublicLink(linkId) {
    return this.#json("deletepublink", { linkid: linkId });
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
export async function passwordLogin({
  username,
  password,
  code,
  host = "api.pcloud.com",
  method,
  device = "camera-trap-manager",
  deviceid,
  os,
}) {
  // Which endpoint: the first call (no code) goes to /login, the call with a code to /userinfo. The split follows a
  // third-party client (techdiscoveryapps/pcloud-ugreen-nas) and is UNVERIFIED against pCloud: the official docs say
  // there is no `login` method. The idea is that /login makes pCloud send the code (SMS or notification on logged-in
  // devices) and that repeating /login with a code would send yet another one. On 2026-11-29 the old way (/userinfo for
  // both calls) sent no code at all. Pass `method` ("userinfo" or "login") to force one endpoint for both calls.
  const endpoint = method ?? (code ? "userinfo" : "login");
  const form = { getauth: "1", logout: "1", username, password, device };
  // /login answers 1141 "Please provide 'deviceid'" without it (observed 2026-11-29). Keep the same id between runs:
  // pCloud's "trusted device" idea only makes sense if the device looks the same each time.
  if (deviceid) form.deviceid = deviceid;
  // /login then answers 1149 "Please provide 'os'". The official docs list no values for it; the only value with any
  // evidence is 4, used by the third-party client above (no comment there says what it stands for).
  if (os !== undefined) form.os = String(os);
  // Two-factor code. Without it the API answers 1022 "Please provide 'code'". UNVERIFIED that `code` is the right
  // parameter: a recovery code sent as `code` on 2026-11-29 still got 1022.
  if (code) form.code = code;
  const res = await fetch(`https://${host}/${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form),
  });
  const body = await res.json();
  if (body.result !== 0) {
    // On 1022 the response may also hold a `token` (a 2FA step token): deliberately not kept, errors get printed.
    const extra = {};
    if (body.tfatype !== undefined) extra.tfatype = String(body.tfatype);
    // Field NAMES only (never values): shows whether pCloud sent a step token or anything else worth knowing.
    if ([1022, 2297].includes(body.result)) extra.fields = Object.keys(body).join(",");
    throw new PCloudError(`${endpoint}(login)`, body.result, body.error, extra);
  }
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
