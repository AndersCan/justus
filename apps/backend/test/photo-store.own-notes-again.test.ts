/** The phone cannot read its own notes of what it holds when the app starts, as when its disk is busy. */
import { afterEach, expect, it, vi } from "vite-plus/test";
import { join } from "node:path";
import type { P2pEvent } from "../src/p2p-log.ts";
import { createPhotoStore } from "../src/photo-store.ts";
import { addFakeNode, createFakeHub } from "./fakes/fake-world.ts";
import { FakeLoopbackServer, fakeStoreDeps, restarted } from "./fakes/fake-store-deps.ts";

afterEach(() => vi.useRealTimers());

async function phoneWithAlbum() {
  const hub = createFakeHub();
  const node = addFakeNode(hub);
  const deps = fakeStoreDeps({ hub, node, deviceName: "Ada", server: new FakeLoopbackServer() });
  const before = createPhotoStore(deps);
  await before.ready();
  await before.createFolder("Trip");
  const file = join(deps.cacheDir, "one.jpg");
  deps.fs.writeFileSync(file, new Uint8Array([1, 2, 3]));
  await before.add(file, "one.jpg");
  await before.close();
  return { deps };
}

it("reads its own notes again after a minute, and tells the page", async () => {
  const { deps } = await phoneWithAlbum();

  const disk = { isBusy: true, reads: 0 };
  const again = restarted(deps);
  const open = again.drives.open.bind(again.drives);
  again.drives.open = async (...args: Parameters<typeof open>) => {
    const opened = await open(...args);
    const drive = opened[1];
    if (!drive) return opened;
    const readSmall = drive.readSmall.bind(drive);
    drive.readSmall = async (...read: Parameters<typeof readSmall>) => {
      if (read[0] === "/holding.json") {
        disk.reads++;
        if (disk.isBusy) throw new Error("busy");
      }
      return readSmall(...read);
    };
    return opened;
  };
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const changed = vi.fn();
  const ada = createPhotoStore({ ...again, onChanged: changed });
  await ada.ready();
  const holders = async () => (await ada.list({ all: true })).map((photo) => photo.holders);
  await vi.waitFor(async () => expect(await holders()).toEqual([undefined]));

  await vi.advanceTimersByTimeAsync(60_000);
  expect(await holders()).toEqual([undefined]);

  disk.isBusy = false;
  changed.mockClear();
  // The second wait is twice as long.
  await vi.advanceTimersByTimeAsync(60_000);
  expect(await holders()).toEqual([undefined]);
  await vi.advanceTimersByTimeAsync(60_000);
  await vi.waitFor(() =>
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({ cause: "holders" })),
  );
  expect(await holders()).toEqual([expect.objectContaining({ kind: "inAlbum" })]);

  const { reads } = disk;
  await vi.advanceTimersByTimeAsync(600_000);
  expect(disk.reads).toBe(reads);
  await ada.close();
});

it("does not look again in an album that is locked", async () => {
  const { deps } = await phoneWithAlbum();
  const stateFile = join(deps.storageDir, "justus.json");
  const saved: { folders: { albumKeys?: unknown }[] } = JSON.parse(
    deps.fs.readFileSync(stateFile, "utf8"),
  );
  for (const folder of saved.folders) folder.albumKeys = [{ id: "not-a-key-id", key: "damaged" }];
  deps.fs.writeFileSync(stateFile, JSON.stringify(saved));

  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const events: P2pEvent[] = [];
  const ada = createPhotoStore({
    ...restarted(deps),
    log: (each: P2pEvent) => void events.push(each),
  });
  await ada.ready();
  await ada.list({ all: true });
  function looks(): number {
    return events.filter(({ event }) => event === "holders.read").length;
  }
  await vi.waitFor(() => expect(looks()).toBeGreaterThan(0));
  const before = looks();
  await vi.advanceTimersByTimeAsync(600_000);
  expect(looks()).toBe(before);
  await ada.close();
});
