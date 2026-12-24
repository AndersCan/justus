import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { createHyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { trackTmpPath } from "./tmp-dirs.ts";

it("finds the drives of one album on the disk, open or not", async () => {
  const dir = trackTmpPath(mkdtempSync(join(tmpdir(), "justus-stored-")));
  const trip = new Uint8Array(32).fill(1);
  const other = new Uint8Array(32).fill(2);
  const first = createHyperDriveStore(dir);
  await first.ready();
  const keys: string[] = [];
  for (const [namespace, albumKey] of [
    ["a", trip],
    ["b", trip],
    ["c", other],
    ["d", undefined],
  ] as const) {
    const drive = await first.openOwn(namespace, { albumKey });
    await drive.put("/photo", Buffer.from("hyperbee is only the name of a photo here"));
    keys.push(drive.key);
  }
  expect((await first.drivesUnder(trip)).toSorted()).toEqual(keys.slice(0, 2).toSorted());
  await first.close();

  const again = createHyperDriveStore(dir);
  await again.ready();
  expect((await again.drivesUnder(trip)).toSorted()).toEqual(keys.slice(0, 2).toSorted());
  expect(await again.drivesUnder(other)).toEqual([keys[2]]);
  // Still opens for use afterwards.
  const [error] = await again.open(keys[0], { timeoutMs: 2_000, albumKey: trip });
  expect(error).toBeNull();
  // Deletes them for good, also the one that was never opened in this run.
  await Promise.all(keys.slice(0, 2).map((key) => again.purge(key, { albumKey: trip })));
  expect(await again.drivesUnder(trip)).toEqual([]);
  expect(await again.drivesUnder(other)).toEqual([keys[2]]);
  await again.close();
});
