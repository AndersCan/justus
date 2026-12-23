/**
 * A lookup of what is on this phone that runs out of time, as on a slow disk or when the phone stops the
 * app in between. "Not known" must not be taken for "not here": the callers delete on that.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { tmpdir } from "node:os";
import Hyperdrive from "hyperdrive";
import { afterEach, expect, it } from "vite-plus/test";
import { createHyperDriveStore, type HyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { isTimeout } from "../src/ports/drive-timeout.ts";
import { createUnfinishedAdds } from "../src/video/unfinished-adds.ts";
import { createFakeFiles } from "./fakes/fake-files.ts";

interface LookupOptions {
  wait?: boolean;
}

const hyperdrive: { entry(name: string, options?: LookupOptions): Promise<unknown> } =
  Hyperdrive.prototype;
const realEntry = hyperdrive.entry;
const dirs: string[] = [];
const stores: Pick<HyperDriveStore, "close">[] = [];

afterEach(async () => {
  hyperdrive.entry = realEntry;
  await Promise.allSettled(stores.splice(0).map((store) => store.close()));
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

/** Lookups that never wait for a peer answer later than the 2 s they get. */
function answerLate(): void {
  hyperdrive.entry = async function (name, options) {
    if (options?.wait === false) await new Promise((resolve) => setTimeout(resolve, 2_500));
    return realEntry.call(this, name, options);
  };
}

async function driveWith(paths: readonly string[]) {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "late-lookup-"));
  dirs.push(dir);
  const store = createHyperDriveStore(path.join(dir, "store"));
  stores.push(store);
  const drive = await store.openOwn("album");
  for (const each of paths) await drive.put(each, new Uint8Array([1, 2, 3]));
  return drive;
}

it("a finished video stays when the look for it at start runs out of time", async () => {
  const drive = await driveWith(["/photos/v1.mp4", "/thumbs/v1.jpg"]);
  const files = createFakeFiles();
  const mark = `/adds/${drive.key}-v1`;
  files.mkdirSync("/adds", { recursive: true });
  files.writeFileSync(mark, "");
  const deps = { dir: "/adds", fs: files, path, log: () => {} };

  answerLate();
  await createUnfinishedAdds(deps).sweep(drive);
  hyperdrive.entry = realEntry;
  expect(await drive.has("/photos/v1.mp4")).toBe(true);
  expect(await drive.has("/thumbs/v1.jpg")).toBe(true);
  expect(files.existsSync(mark)).toBe(true);

  // The next start finds it whole and forgets the mark.
  await createUnfinishedAdds(deps).sweep(drive);
  expect(await drive.has("/photos/v1.mp4")).toBe(true);
  expect(files.existsSync(mark)).toBe(false);
}, 20_000);

it("keepOnly tells running out of time from a file that is not here", async () => {
  const drive = await driveWith(["/deleted.json"]);
  const [missing] = await drive.keepOnly("/other.json");
  expect(missing).not.toBeNull();
  expect(isTimeout(missing)).toBe(false);

  answerLate();
  const [late] = await drive.keepOnly("/deleted.json");
  expect(isTimeout(late)).toBe(true);
  hyperdrive.entry = realEntry;
  expect(await drive.has("/deleted.json")).toBe(true);
  expect((await drive.keepOnly("/deleted.json"))[0]).toBeNull();
}, 20_000);

it("counting the bytes here gives an error once its time is up, not 0", async () => {
  const drive = await driveWith(["/photos/v1.mp4"]);
  expect(await drive.bytesHere("/photos/v1.mp4")).toBe(3);

  answerLate();
  await expect(drive.bytesHere("/photos/v1.mp4")).rejects.toSatisfy(isTimeout);
}, 20_000);
