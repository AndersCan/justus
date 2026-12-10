import { Readable, Writable } from "node:stream";
import { describe, expect, test, vi } from "vite-plus/test";
import type { LoopbackServer } from "@ekrooh/bare/runtime";
import { createLazyMedia } from "../src/lazy-media.ts";
import { spoolNameFor } from "../src/spool-name.ts";

describe("media request log lines", () => {
  test("the logged route leaves out the spool name, which encodes the album key", async () => {
    const driveKey = "a1b2c3d4e5f60718293a4b5c6d7e8f90112233445566778899aabbccddeeff00";
    const spoolName = spoolNameFor(driveKey, "photo-1", ".jpg");
    const route = `/photos/f0e1d2c3/${spoolName}`;

    const handlers = new Map<string, (req: unknown, res: unknown) => void>();
    const server = {
      registerRoute: (_method: string, r: string, handler: (req: unknown, res: unknown) => void) =>
        handlers.set(r, handler),
    } as unknown as LoopbackServer;
    const fs = {
      statSync: () => ({ size: 0 }),
      createReadStream: () => Readable.from([]),
    };
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const media = createLazyMedia(server, fs as never);
      media.serve(route, { mime: "image/jpeg", open: async () => "/spool/file.jpg" });

      const res = Object.assign(
        new Writable({
          write(_chunk, _enc, cb) {
            cb();
          },
        }),
        { writeHead: () => undefined },
      );
      handlers.get(route)!({}, res);
      await vi.waitFor(() => expect(info).toHaveBeenCalled());

      const lines = info.mock.calls.map((args) => String(args[0]));
      expect(lines).toEqual([expect.stringContaining("media request /photos/f0e1d2c3/")]);
      expect(lines.join("\n")).not.toContain(spoolName);
      expect(error).not.toHaveBeenCalled();
    } finally {
      info.mockRestore();
      error.mockRestore();
    }
  });
});
