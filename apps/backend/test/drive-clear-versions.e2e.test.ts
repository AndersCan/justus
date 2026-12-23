/** A deleted photo's bytes are cleared from every version of every drive a phone holds, kept copies included. */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { createHyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { dropDeleted } from "../src/photos/drop.ts";
import type { Drive } from "../src/ports/drive-store.ts";

const MEGABYTE = 1024 * 1024;
const PHOTO = "/photos/p1.jpg";
const THUMB = "/thumbs/p1.jpg";
const KEPT = "/photos/p2.jpg";
const undo: Array<() => unknown> = [];
afterEach(async () => {
  for (const run of undo.splice(0).reverse()) await run();
});
function dir(): string {
  const made = mkdtempSync(join(tmpdir(), "justus-clear-versions-"));
  undo.push(() => rmSync(made, { recursive: true, force: true }));
  return made;
}
function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}
function link(a: any, b: any) {
  const s1: any = a.replicate(true);
  const s2: any = b.replicate(false);
  s1.on("error", () => {});
  s2.on("error", () => {});
  s1.pipe(s2).pipe(s1);
  undo.push(() => {
    s1.destroy();
    s2.destroy();
  });
}
function drop(
  input: Partial<Parameters<typeof dropDeleted>[0]> &
    Pick<Parameters<typeof dropDeleted>[0], "selfKey" | "selfDrive" | "removed">,
) {
  return dropDeleted({
    others: [],
    kept: [],
    spoolNames: [],
    forget: () => {},
    removeSpool: () => {},
    log: () => {},
    timeoutMs: 2_000,
    ...input,
  });
}
/** A fresh phone told only of `holder` asks for `path` at version `v`: true when it gets the bytes. */
async function servesBytes(
  holderKey: string,
  holder: any,
  v: number,
  path: string,
): Promise<boolean> {
  const n = createHyperDriveStore(dir());
  undo.push(() => n.close());
  link(holder, n);
  const [err, drive] = await n.openAt(holderKey, v, { timeoutMs: 6_000 });
  if (err || !drive) return false;
  return (await drive.download(path, { timeoutMs: 1_500 })) === "here";
}

describe("a deleted photo's bytes after the drop pass", () => {
  it("the adder's own drive keeps no old version of the photo", async () => {
    const m = createHyperDriveStore(dir());
    undo.push(() => m.close());
    const own = await m.openOwn("member-adder");
    await own.put(PHOTO, randomBytes(2 * MEGABYTE));
    await own.put(THUMB, randomBytes(100 * 1024));
    const v0 = own.version();
    await own.put(KEPT, randomBytes(MEGABYTE));
    await drop({ selfKey: own.key, selfDrive: own, removed: { [`${own.key}:p1`]: {} } });
    expect(await servesBytes(own.key, m, v0, PHOTO)).toBe(false);
    expect(await servesBytes(own.key, m, v0, THUMB)).toBe(false);
    expect(await servesBytes(own.key, m, own.version(), KEPT)).toBe(true);
  }, 60_000);

  it("a copy held by the Admin keeps no old version of the photo", async () => {
    const m = createHyperDriveStore(dir());
    const a = createHyperDriveStore(dir());
    const adminOwn = createHyperDriveStore(dir());
    undo.push(
      () => m.close(),
      () => a.close(),
      () => adminOwn.close(),
    );
    const own = await m.openOwn("member-m");
    await own.put(PHOTO, randomBytes(2 * MEGABYTE));
    await own.put(THUMB, randomBytes(100 * 1024));
    const v0 = own.version();
    await own.put(KEPT, randomBytes(MEGABYTE));
    const v1 = own.version();
    link(m, a);
    const [e, copy] = await a.open(own.key, { timeoutMs: 5_000 });
    if (e) throw e;
    while (copy.version() < v1) await sleep(25);
    expect(await copy.download(KEPT, { timeoutMs: 5_000 })).toBe("here");
    // The Admin's phone fetched the old version while M was online.
    const [oe, old] = await a.openAt(own.key, v0, { timeoutMs: 5_000 });
    if (oe || !old) throw oe ?? new Error("no copy at v0");
    expect(await old.download(PHOTO, { timeoutMs: 3_000 })).toBe("here");
    expect(await old.download(THUMB, { timeoutMs: 3_000 })).toBe("here");
    const [ae, adminDrive] = await adminOwn.openOwn("admin").then(
      (d: any) => [null, d] as const,
      (x: any) => [x, null] as const,
    );
    if (ae || !adminDrive) throw ae ?? new Error("no admin drive");
    await drop({
      others: [{ key: own.key, drive: copy as Drive }],
      selfKey: adminDrive.key,
      selfDrive: adminDrive,
      removed: { [`${own.key}:p1`]: {} },
    });
    expect(await servesBytes(own.key, a, v0, PHOTO)).toBe(false);
    expect(await servesBytes(own.key, a, v0, THUMB)).toBe(false);
    expect(await servesBytes(own.key, a, v1, KEPT)).toBe(true);
  }, 90_000);

  it.each([
    ["photo", PHOTO],
    ["video", "/photos/p1.mp4"],
  ])(
    "a kept viewer copy at a fixed version keeps no old version of the %s",
    async (_kind, path) => {
      const m = createHyperDriveStore(dir());
      const v = createHyperDriveStore(dir());
      const adminOwn = createHyperDriveStore(dir());
      undo.push(
        () => m.close(),
        () => v.close(),
        () => adminOwn.close(),
      );
      const own = await m.openOwn("member-m");
      await own.put(path, randomBytes(2 * MEGABYTE));
      await own.put(THUMB, randomBytes(100 * 1024));
      const v0 = own.version();
      await own.put(KEPT, randomBytes(MEGABYTE));
      const v1 = own.version();
      link(m, v);
      const [oe, kept] = await v.openAt(own.key, v1, { timeoutMs: 5_000 });
      if (oe || !kept) throw oe ?? new Error("no kept copy");
      expect(await kept.download(path, { timeoutMs: 3_000 })).toBe("here");
      expect(await kept.download(THUMB, { timeoutMs: 3_000 })).toBe("here");
      expect(await kept.download(KEPT, { timeoutMs: 3_000 })).toBe("here");
      const adminDrive = await adminOwn.openOwn("admin");
      await drop({
        kept: [{ key: own.key, drive: kept }],
        selfKey: adminDrive.key,
        selfDrive: adminDrive,
        removed: { [`${own.key}:p1`]: {} },
      });
      expect(await servesBytes(own.key, v, v0, path)).toBe(false);
      expect(await servesBytes(own.key, v, v0, THUMB)).toBe(false);
      expect(await servesBytes(own.key, v, v1, KEPT)).toBe(true);
      const listed: string[] = [];
      for await (const e of kept.list("/photos")) listed.push(e.path);
      expect(listed).toContain(KEPT);
      expect(await kept.download(KEPT, { timeoutMs: 3_000 })).toBe("here");
    },
    90_000,
  );
});
