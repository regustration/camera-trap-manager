import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface ProbeResult {
  durationSec: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  /** ffprobe creation_time string as written by the camera (wall clock labelled Z). */
  containerCreationTime: string | null;
  formatName: string | null;
  bitRate: number | null;
  raw: unknown;
}

function ratio(r: string | undefined): number | null {
  if (!r) return null;
  const [a, b] = r.split("/").map(Number);
  return a && b ? a / b : null;
}

export async function probeVideo(path: string, ffprobe = process.env.FFPROBE_PATH ?? "ffprobe"): Promise<ProbeResult> {
  const { stdout } = await run(
    ffprobe,
    ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", path],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  const j = JSON.parse(stdout) as {
    format?: { duration?: string; format_name?: string; bit_rate?: string; tags?: Record<string, string> };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      r_frame_rate?: string;
      tags?: Record<string, string>;
    }>;
  };
  const video = j.streams?.find((s) => s.codec_type === "video");
  const audio = j.streams?.find((s) => s.codec_type === "audio");
  const creation = j.format?.tags?.creation_time ?? video?.tags?.creation_time ?? null;
  return {
    durationSec: j.format?.duration ? Number(j.format.duration) : null,
    width: video?.width ?? null,
    height: video?.height ?? null,
    fps: ratio(video?.avg_frame_rate) ?? ratio(video?.r_frame_rate),
    videoCodec: video?.codec_name ?? null,
    audioCodec: audio?.codec_name ?? null,
    containerCreationTime: creation,
    formatName: j.format?.format_name ?? null,
    bitRate: j.format?.bit_rate ? Number(j.format.bit_rate) : null,
    raw: j,
  };
}
