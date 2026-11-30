import { describe, expect, it } from "vitest";
import { jpegSize } from "../src/jpeg.ts";

// SOI, an APP0 segment (length 4: two payload bytes), then SOF0 for 640x360, then the end marker.
const jpeg = (sof = 0xc0) =>
  Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, sof, 0x00, 0x11, 0x08, 0x01, 0x68, 0x02, 0x80, 0x03, 0xff, 0xd9]);

describe("jpegSize", () => {
  it("reads width and height from the frame header, skipping other segments", () => {
    expect(jpegSize(jpeg())).toEqual({ width: 640, height: 360 });
    expect(jpegSize(jpeg(0xc2))).toEqual({ width: 640, height: 360 }); // progressive
  });

  it("is not fooled by DHT (c4) and returns null for anything that is not a JPEG", () => {
    expect(jpegSize(jpeg(0xc4))).toBeNull();
    expect(jpegSize(new Uint8Array())).toBeNull();
    expect(jpegSize(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(jpegSize(jpeg().slice(0, 12))).toBeNull(); // cut off inside the header
  });
});
