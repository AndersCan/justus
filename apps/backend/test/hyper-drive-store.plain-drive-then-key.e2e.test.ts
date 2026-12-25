import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { trackTmpPath } from "./tmp-dirs.ts";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Hypercore from "hypercore";
import { afterAll, describe, expect, it } from "vite-plus/test";

/** A reopen that hangs must fail the test, not the whole run. */
const SETTLE_MS = 5_000;

const tmpDirs: string[] = [];
const closers: Array<() => Promise<void>> = [];

function makeDir(prefix: string): string {
  const dir = trackTmpPath(mkdtempSync(join(tmpdir(), prefix)));
  tmpDirs.push(dir);
  return dir;
}

/** Resolves with what the call settled to, or "hung" when it is still pending after SETTLE_MS. */
async function settleWithin<T>(
  pending: Promise<T>,
): Promise<
  { state: "resolved"; value: T } | { state: "rejected"; error: unknown } | { state: "hung" }
> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const hung = new Promise<{ state: "hung" }>((resolve) => {
    timer = setTimeout(() => resolve({ state: "hung" }), SETTLE_MS);
  });
  const outcome = pending.then(
    (value) => ({ state: "resolved" as const, value }),
    (error: unknown) => ({ state: "rejected" as const, error }),
  );
  try {
    return await Promise.race([outcome, hung]);
  } finally {
    clearTimeout(timer);
  }
}

afterAll(async () => {
  // A store whose drive hung on reopen may never close: do not let teardown hang the run.
  await Promise.all(closers.map((close) => settleWithin(close().catch(() => {})).catch(() => {})));
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true });
}, 30_000);

interface WritePlainOwnDriveOptions {
  namespace: string;
  photo?: string;
}

/**
 * The phone's own drive `ask/<code>` is first made with no album key and written,
 * then released. Opening it with an album key is what joining does when the ask
 * was made before drives waited for the album key.
 */
async function writePlainOwnDrive(
  store: HyperDriveStore,
  options: WritePlainOwnDriveOptions,
): Promise<void> {
  const plain = await store.openOwn(options.namespace);
  await plain.put("/device.json", Buffer.from("plain"));
  if (options.photo) await plain.put("/photos/a.jpg", Buffer.from(options.photo));
  await store.release(plain);
}

/** Connects two phones; the call it resolves to ends that. */
async function connect(one: HyperDriveStore, other: HyperDriveStore): Promise<() => void> {
  const [left, right] = [true, false].map((isFirst) => Hypercore.createProtocolStream(isFirst));
  left.pipe(right).pipe(left);
  const ends = [left.noiseStream, right.noiseStream];
  for (const end of ends) end.on("error", () => {});
  await Promise.all(ends.map((end) => end.opened));
  one.replicate(ends[0]);
  other.replicate(ends[1]);
  return () => {
    for (const end of ends) end.destroy();
  };
}

describe("own drive first written without a key, then opened with an album key", () => {
  it("opens empty under the same drive key, and is this phone's to write from then on", async () => {
    const dir = makeDir("plain-then-key-a-");
    const store: HyperDriveStore = createHyperDriveStore(dir);
    await writePlainOwnDrive(store, { namespace: "ask/none-then-key" });
    const key = await store.keyOf("ask/none-then-key");

    const albumKey = randomBytes(32);
    const drive = await store.openOwn("ask/none-then-key", { albumKey });
    expect({ key: drive.key, device: await drive.readSmall("/device.json", 100) }).toEqual({
      key,
      device: undefined,
    });
    await drive.put("/device.json", Buffer.from("new"));
    await drive.put("/photos/a.jpg", Buffer.from("photo"));
    await store.release(drive);
    await store.close();

    // A later start of the app finds the drive under its key, and leaves it alone.
    const later: HyperDriveStore = createHyperDriveStore(dir);
    closers.push(() => later.close());
    const again = await later.openOwn("ask/none-then-key", { albumKey });
    expect(again.key).toBe(key);
    expect(await again.readSmall("/device.json", 100)).toBe("new");
    expect(await again.readSmall("/photos/a.jpg", 100)).toBe("photo");
  }, 30_000);

  it("a plain drive with a photo in it is left as it was", async () => {
    const store: HyperDriveStore = createHyperDriveStore(makeDir("plain-then-key-d-"));
    closers.push(() => store.close());
    await writePlainOwnDrive(store, { namespace: "ask/used", photo: "photo" });

    const opened = await settleWithin(store.openOwn("ask/used", { albumKey: randomBytes(32) }));
    expect(opened.state).not.toBe("hung");
    if (opened.state === "resolved") await store.release(opened.value);

    const plain = await store.openOwn("ask/used");
    expect(await plain.readSmall("/device.json", 100)).toBe("plain");
    expect(await plain.readSmall("/photos/a.jpg", 100)).toBe("photo");
  }, 30_000);

  /** No error is expected here: about one wrong key in forty reads the first block as something valid. */
  it("opening it with another key than it was written with settles, and so does a second open", async () => {
    const store: HyperDriveStore = createHyperDriveStore(makeDir("plain-then-key-b-"));
    closers.push(() => store.close());

    const keyA = randomBytes(32);
    const keyB = randomBytes(32);
    const own = await store.openOwn("ask/key-a-then-b", { albumKey: keyA });
    await own.put("/device.json", Buffer.from("key A"));
    await store.release(own);

    const first = await settleWithin(store.openOwn("ask/key-a-then-b", { albumKey: keyB }));
    expect(first.state).not.toBe("hung");

    const second = await settleWithin(store.openOwn("ask/key-a-then-b", { albumKey: keyB }));
    expect(second.state).not.toBe("hung");
    await Promise.all(
      [first, second].map((opened) =>
        opened.state === "resolved" ? store.release(opened.value) : undefined,
      ),
    );

    const again = await store.openOwn("ask/key-a-then-b", { albumKey: keyA });
    expect(await again.readSmall("/device.json", 100)).toBe("key A");
  }, 30_000);

  it("another phone's copy of a plain drive with a photo in it is kept", async () => {
    const [owner, friend] = ["f", "g"].map((name) =>
      createHyperDriveStore(makeDir(`plain-then-key-${name}-`)),
    );
    if (!owner || !friend) throw new Error("two phones");
    closers.push(
      () => owner.close(),
      () => friend.close(),
    );
    const own = await owner.openOwn("ask/used");
    await own.put("/device.json", Buffer.from("plain"));
    await own.put("/photos/a.jpg", Buffer.from("photo"));
    const disconnect = await connect(owner, friend);
    const [openErr, copy] = await friend.open(own.key, { timeoutMs: 5_000 });
    if (openErr) throw openErr;
    await expect.poll(() => copy.readSmall("/photos/a.jpg", 100), { timeout: 5_000 }).toBe("photo");
    await friend.release(copy);
    disconnect();

    const [, keyed] = await friend.open(own.key, { timeoutMs: 1_000, albumKey: randomBytes(32) });
    if (keyed) await friend.release(keyed);
    const [againErr, again] = await friend.open(own.key, { timeoutMs: 1_000 });
    if (againErr) throw againErr;
    // The first read right after an open can find nothing yet.
    await expect
      .poll(() => again.readSmall("/photos/a.jpg", 100), { timeout: 5_000 })
      .toBe("photo");
  }, 30_000);

  it("opening one by its key fails or opens each time, and never waits for the open before it", async () => {
    const store: HyperDriveStore = createHyperDriveStore(makeDir("plain-then-key-e-"));
    closers.push(() => store.close());
    await writePlainOwnDrive(store, { namespace: "ask/by-key", photo: "photo" });
    const key = await store.keyOf("ask/by-key");

    const first = await store.open(key, { timeoutMs: 1_000, albumKey: randomBytes(32) });
    if (first[1]) await store.release(first[1]);
    const [error] = await store.open(key, { timeoutMs: 1_000, albumKey: randomBytes(32) });
    expect(error?.message ?? "").not.toContain("timeout");
  }, 30_000);

  it("a failed open leaves the phone's other drives as they were, each its own", async () => {
    const store: HyperDriveStore = createHyperDriveStore(makeDir("plain-then-key-c-"));
    closers.push(() => store.close());
    const main = await store.openOwn();
    await main.put("/self.json", Buffer.from("main"));
    await writePlainOwnDrive(store, { namespace: "ask/fails", photo: "photo" });
    const failed = await settleWithin(store.openOwn("ask/fails", { albumKey: randomBytes(32) }));
    expect(failed.state).not.toBe("hung");

    const albumKey = randomBytes(32);
    const other = await store.openOwn("ask/other", { albumKey });
    await other.put("/self.json", Buffer.from("other"));
    await store.release(other);
    const again = await store.openOwn("ask/other", { albumKey });
    expect(await again.readSmall("/self.json", 100)).toBe("other");
    expect(await main.readSmall("/self.json", 100)).toBe("main");
    const keys = [main.key, again.key, await store.keyOf("ask/fails")];
    expect(new Set(keys).size).toBe(3);
    expect(again.key).toBe(await store.keyOf("ask/other"));
  }, 30_000);
});
