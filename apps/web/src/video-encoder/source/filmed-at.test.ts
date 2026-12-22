import type { MetadataTags } from "mediabunny";
import { describe, expect, it } from "vite-plus/test";
import { filmedAt } from "./filmed-at";

const LOCAL_KEY = "com.apple.quicktime.creationdate";

function tags(raw?: Record<string, string>, creationTime?: Date): MetadataTags {
  return { raw, creationTime } as MetadataTags;
}

describe("filmedAt", () => {
  it("reads local time with a +0200 zone", () => {
    expect(filmedAt(tags({ [LOCAL_KEY]: "2026-05-01T10:20:30+0200" }))).toBe(
      "2026-05-01T10:20:30+02:00",
    );
  });

  it("reads local time with a +02:00 zone", () => {
    expect(filmedAt(tags({ [LOCAL_KEY]: "2026-05-01T10:20:30+02:00" }))).toBe(
      "2026-05-01T10:20:30+02:00",
    );
  });

  it("falls back to a UTC creation time", () => {
    expect(filmedAt(tags(undefined, new Date("2026-05-01T10:20:30.000Z")))).toBe(
      "2026-05-01T10:20:30+00:00",
    );
  });

  it("drops a 1904 creation time", () => {
    expect(filmedAt(tags(undefined, new Date("1904-01-01T00:00:00Z")))).toBeUndefined();
  });

  it("drops a 1970 creation time", () => {
    expect(filmedAt(tags(undefined, new Date("1970-01-01T00:00:00Z")))).toBeUndefined();
  });

  it("prefers the local time over the UTC creation time", () => {
    const created = new Date("2026-05-01T08:20:30.000Z");
    expect(filmedAt(tags({ [LOCAL_KEY]: "2026-05-01T10:20:30+0200" }, created))).toBe(
      "2026-05-01T10:20:30+02:00",
    );
  });
});
