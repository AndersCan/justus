import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { trackTmpPath } from "./tmp-dirs.ts";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  await plain.put("/self.json", Buffer.from("{}"));
  await store.release(plain);
}

/** Nothing here expects an error: about one wrong key in forty reads the first block as something valid. */
describe("own drive first written without a key, then opened with an album key", () => {
  it("opening it with a key settles, and so does a second open", async () => {
    const store: HyperDriveStore = createHyperDriveStore(makeDir("plain-then-key-a-"));
    closers.push(() => store.close());
    await writePlainOwnDrive(store, { namespace: "ask/none-then-key" });

    const first = await settleWithin(
      store.openOwn("ask/none-then-key", { albumKey: randomBytes(32) }),
    );
    expect(first.state).not.toBe("hung");

    const second = await settleWithin(
      store.openOwn("ask/none-then-key", { albumKey: randomBytes(32) }),
    );
    expect(second.state).not.toBe("hung");
  }, 30_000);

  it("opening it with another key than it was written with settles, and so does a second open", async () => {
    const store: HyperDriveStore = createHyperDriveStore(makeDir("plain-then-key-b-"));
    closers.push(() => store.close());

    const keyA = randomBytes(32);
    const keyB = randomBytes(32);
    const own = await store.openOwn("ask/key-a-then-b", { albumKey: keyA });
    await own.put("/self.json", Buffer.from("{}"));
    await store.release(own);

    const first = await settleWithin(store.openOwn("ask/key-a-then-b", { albumKey: keyB }));
    expect(first.state).not.toBe("hung");

    const second = await settleWithin(store.openOwn("ask/key-a-then-b", { albumKey: keyB }));
    expect(second.state).not.toBe("hung");
  }, 30_000);

  it("a failed open leaves the phone's other drives as they were, each its own", async () => {
    const store: HyperDriveStore = createHyperDriveStore(makeDir("plain-then-key-c-"));
    closers.push(() => store.close());
    const main = await store.openOwn();
    await main.put("/self.json", Buffer.from("main"));
    await writePlainOwnDrive(store, { namespace: "ask/fails" });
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
