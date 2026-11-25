// Thumbnails and the browsing proxy (720p H.264 + AAC). Originals are 20-140 MB at up to 37 Mbps with
// PCM audio, which browsers handle poorly; the proxy is ~2-3 Mbps and plays everywhere.
import { spawn } from "node:child_process";

export const THUMB_WIDTH = 640;
export const PROXY_MAX_HEIGHT = 720;
export const PROXY_MAX_FPS = 30;

/** A frame a quarter of the way in: the first frame of an IR night clip is often empty or dark. */
export function thumbnailSeekSec(durationSec: number | null | undefined): number {
  if (!durationSec || durationSec <= 0) return 0;
  return Math.min(durationSec * 0.25, Math.max(durationSec - 0.5, 0));
}

const QUIET = ["-hide_banner", "-loglevel", "error", "-y"];

export function buildThumbnailArgs(input: string, output: string, durationSec?: number | null): string[] {
  return [
    ...QUIET,
    "-ss",
    thumbnailSeekSec(durationSec).toFixed(2),
    "-i",
    input,
    "-frames:v",
    "1",
    "-vf",
    `scale=${THUMB_WIDTH}:-2`,
    "-q:v",
    "4",
    output,
  ];
}

export interface ProxyOptions {
  /** Source frame rate; anything above 30 is halved to keep the file small. */
  fps?: number | null;
  hasAudio: boolean;
}

export function buildProxyArgs(input: string, output: string, opts: ProxyOptions): string[] {
  // Comma inside min() must be escaped for the filtergraph parser. -2 keeps the width even.
  const scale = `scale=-2:min(${PROXY_MAX_HEIGHT}\\,ih)`;
  const vf = opts.fps && opts.fps > PROXY_MAX_FPS + 0.5 ? `fps=${PROXY_MAX_FPS},${scale}` : scale;
  return [
    ...QUIET,
    "-i",
    input,
    "-map",
    "0:v:0",
    ...(opts.hasAudio ? ["-map", "0:a:0"] : []),
    "-vf",
    vf,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "27",
    "-maxrate",
    "3M",
    "-bufsize",
    "6M",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    ...(opts.hasAudio ? ["-c:a", "aac", "-b:a", "96k", "-ac", "2"] : ["-an"]),
    output,
  ];
}

export async function runFfmpeg(
  args: string[],
  opts: { timeoutMs?: number; ffmpegPath?: string } = {},
): Promise<void> {
  const bin = opts.ffmpegPath ?? process.env.FFMPEG_PATH ?? "ffmpeg";
  await new Promise<void>((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    let stderr = "";
    child.stderr.on("data", (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-2000);
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`ffmpeg timed out after ${opts.timeoutMs ?? 600_000} ms`));
    }, opts.timeoutMs ?? 600_000);
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`cannot run ${bin}: ${e.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with ${code}: ${stderr.trim().slice(-500)}`));
    });
  });
}
