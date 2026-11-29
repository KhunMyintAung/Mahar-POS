import { expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

it("packages a valid favicon with RGBA PNG frames for Next/Turbopack", () => {
  const ico = fs.readFileSync(path.join(import.meta.dirname, "../src/app/favicon.ico"));
  expect(ico.readUInt16LE(0)).toBe(0);
  expect(ico.readUInt16LE(2)).toBe(1);
  const frames = ico.readUInt16LE(4);
  expect(frames).toBeGreaterThan(0);
  for (let n = 0; n < frames; n++) {
    const entry = 6 + n * 16;
    const size = ico.readUInt32LE(entry + 8);
    const offset = ico.readUInt32LE(entry + 12);
    expect(offset + size).toBeLessThanOrEqual(ico.length);
    const frame = ico.subarray(offset, offset + size);
    if (frame.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
      // ICO's PNG decoder requires RGBA (IHDR colour type 6), not RGB/palette.
      expect(frame[25], `favicon PNG frame ${n}`).toBe(6);
    } else {
      expect(frame.readUInt16LE(14)).toBe(32);
    }
  }
});
