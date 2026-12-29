/** The app is frozen, as in the background, while the Admin's phone looks whose the listed drives are: that puts nobody out. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { Drive, DriveStore } from "../src/ports/drive-store.ts";
import { startOld } from "./old-data.helpers.ts";
import type { Peer } from "./p2p-scenarios.ts";
import { eventually, type Net, realNet } from "./real-peers.ts";

/** Longer than the look waits for a file. */
const FROZEN_MS = 5_500;
const NAME_FILE = "/device.json";

const freeze = vi.hoisted(() => ({ left: 0, count: 0 }));
vi.mock("../src/adapters/hyper-drive-store.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/adapters/hyper-drive-store.ts")>();
  /** Nothing runs, and the clock goes on. */
  function freezeApp(): void {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, FROZEN_MS);
  }
  const patched = new WeakSet<Drive>();
  function freezing(drive: Drive): void {
    if (patched.has(drive)) return;
    patched.add(drive);
    const readSmall = drive.readSmall.bind(drive);
    drive.readSmall = (...asked: Parameters<Drive["readSmall"]>) => {
      const reading = readSmall(...asked);
      const [path, , options] = asked;
      if (path === NAME_FILE && options?.timeoutMs === 5_000 && freeze.left > 0) {
        freeze.left -= 1;
        freeze.count += 1;
        setImmediate(freezeApp);
      }
      return reading;
    };
  }
  return {
    ...real,
    createHyperDriveStore(...args: Parameters<typeof real.createHyperDriveStore>) {
      const store = real.createHyperDriveStore(...args);
      const open = store.open.bind(store);
      store.open = async (...asked: Parameters<DriveStore["open"]>) => {
        const opened = await open(...asked);
        if (opened[1]) freezing(opened[1]);
        return opened;
      };
      return store;
    },
  };
});

let net: Net;
beforeEach(async () => {
  net = await realNet();
  Object.assign(freeze, { left: 0, count: 0 });
});
afterEach(() => net.destroy());

function savedAlbum(peer: Peer) {
  return JSON.parse(readFileSync(join(peer.storageDir, "justus.json"), "utf8")).folders[0];
}

async function expectAllIn(ada: Peer): Promise<void> {
  const { members }: { members: { name: string }[] } = await ada.store.status();
  expect(members.map(({ name }) => name).toSorted()).toEqual(["Ada", "Ben", "Cy"]);
  expect(savedAlbum(ada).outOwed).toBeUndefined();
}

async function untilLooked(ada: Peer): Promise<void> {
  await eventually(
    async () => savedAlbum(ada).areHoldersKnown,
    (isDone) => isDone === true,
    "Ada's phone looked whose the drives are",
    60_000,
  );
}

// Two reads for each of the two drives: with more than that the first look cannot tell, and the next start looks again.
it.each([1, 2, 3, 4])(
  "everybody stays when %i of the reads are frozen",
  async (reads) => {
    freeze.left = reads;
    const ada = await startOld(net, { state: "normal", name: "Ada" });
    await eventually(
      async () => freeze.left,
      (left) => left === 0 || savedAlbum(ada).areHoldersKnown === true,
      "the app was frozen",
      60_000,
    );
    expect(freeze.count).toBeGreaterThan(0);
    await expectAllIn(ada);
    await ada.stop();
    freeze.left = 0;
    const again = await net.peer("Ada", ada.storageDir);
    await untilLooked(again);
    await expectAllIn(again);
    expect(Object.keys(savedAlbum(again).holders)).toHaveLength(2);
  },
  180_000,
);
