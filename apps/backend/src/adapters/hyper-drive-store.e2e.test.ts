import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { createHyperDriveStore } from "./hyper-drive-store.ts";

describe("close with a read in flight", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "justus-store-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("lets a read started just before close settle, with no unhandled rejection", async () => {
    const unhandled: unknown[] = [];
    function onUnhandled(reason: unknown) {
      unhandled.push(reason);
    }
    process.on("unhandledRejection", onUnhandled);
    try {
      const store = createHyperDriveStore(dir);
      const drive = await store.openOwn("album");
      await drive.put("/note.json", Buffer.from("{}"));

      const read = drive.readSmall("/note.json", 1024, { timeoutMs: 2000 });
      await store.close();

      // Either outcome is fine; what matters is that the read settles and nothing is left unhandled.
      await read.then(
        () => undefined,
        () => undefined,
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
