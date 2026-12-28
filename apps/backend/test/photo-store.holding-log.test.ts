/**
 * Holding records are written, read and dropped as a photo is opened and
 * deleted. The log says what each read and each dropped hold did, so a
 * reader can tell a hold that stayed from one that was removed.
 */

import { describe, it, expect } from "vite-plus/test";
import { join } from "node:path";
import type { Drive } from "../src/ports/drive-store.ts";
import { createPhotoStore } from "../src/photo-store.ts";
import { short } from "../src/p2p-log.ts";
import {
  addFakeNode,
  albumKeyFor,
  createFakeHub,
  setFakeNodeConnected,
} from "./fakes/fake-world.ts";
import { FakeLoopbackServer, fakeStoreDeps, joinThroughAsk } from "./fakes/fake-store-deps.ts";
import { smallPhoto } from "./small-photo.ts";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function until(done: () => boolean | Promise<boolean>, ms = 4_000): Promise<void> {
  for (let waited = 0; waited < ms && !(await done()); waited += 20) await sleep(20);
}

function watched(
  deps: ReturnType<typeof fakeStoreDeps>,
  heldPuts: string[],
  quiet: {
    on: boolean;
    previews: boolean;
    delFails: boolean;
    delFailsFor?: string;
    slowHeldMs?: number;
    slowMarkerMs?: number;
    dels?: string[];
  },
) {
  {
    const openOwn = deps.drives.openOwn.bind(deps.drives);
    deps.drives.openOwn = async (namespace?: string, options?: Parameters<typeof openOwn>[1]) => {
      const drive = await openOwn(namespace, options);
      const del = drive.del.bind(drive);
      drive.del = async (path: string, ...rest: unknown[]) => {
        if (quiet.delFails && path.startsWith("/held/")) throw new Error("disk full");
        if (quiet.delFailsFor !== undefined && path === `/held/${quiet.delFailsFor}`)
          throw new Error("disk full");
        quiet.dels?.push(path);
        return (del as (...a: unknown[]) => Promise<void>)(path, ...rest);
      };
      const put = drive.put.bind(drive);
      drive.put = async (path: string, body: Uint8Array, opts?: Parameters<Drive["put"]>[2]) => {
        if (path.startsWith("/held/")) {
          heldPuts.push(path);
          // A Hyperdrive put appends the blob before the entry: a later del can land first.
          await sleep(quiet.slowHeldMs ?? 60);
        }
        if (path.startsWith("/previewed/") && quiet.slowHeldMs) await sleep(quiet.slowHeldMs);
        return put(path, body, opts);
      };
      return drive;
    };
    // Other phones' records stop answering while `quiet.on` is set.
    const open = deps.drives.open.bind(deps.drives);
    deps.drives.open = async (...args: Parameters<typeof open>) => {
      const result = await open(...args);
      const drive = result[1];
      if (!drive) return result;
      const list = drive.list.bind(drive);
      drive.list = (dir: string) =>
        quiet.previews && dir === "/previewed"
          ? { [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => {}) }) }
          : list(dir);
      const readSmall = drive.readSmall.bind(drive);
      drive.readSmall = async (...a: Parameters<Drive["readSmall"]>) => {
        if (quiet.on && a[0] === "/holding.json") throw new Error("unreachable");
        // A record read over the network takes a while; reads triggered meanwhile overlap.
        if (quiet.slowMarkerMs && a[0] === "/holding.json") await sleep(quiet.slowMarkerMs);
        return readSmall(...a);
      };
      return result;
    };
  }
  return deps;
}

function phone(
  hub: ReturnType<typeof createFakeHub>,
  deviceName: string,
  options: { oldApp?: boolean } = {},
) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const server = new FakeLoopbackServer();
  const pushes: { cause: string; folderId?: string }[] = [];
  const deps = fakeStoreDeps({
    hub,
    node,
    deviceName,
    server,
    onChanged: (e) => pushes.push(e as { cause: string }),
    log: (e: { event: string; fields: Record<string, unknown> }) => logs.push(e),
  });
  const heldPuts: string[] = [];
  const quiet: {
    on: boolean;
    previews: boolean;
    delFails: boolean;
    delFailsFor?: string;
    slowHeldMs?: number;
    slowMarkerMs?: number;
    dels?: string[];
  } = { on: false, previews: false, delFails: false };
  const logs: { event: string; fields: Record<string, unknown> }[] = [];
  watched(deps, heldPuts, quiet);
  if (options.oldApp) {
    // A phone from before holding records: its writes to them are lost.
    const openOwn = deps.drives.openOwn.bind(deps.drives);
    deps.drives.openOwn = async (namespace?: string, options?: Parameters<typeof openOwn>[1]) => {
      const drive = await openOwn(namespace, options);
      const put = drive.put.bind(drive);
      drive.put = async (path: string, body: Uint8Array, opts?: Parameters<Drive["put"]>[2]) => {
        if (path.startsWith("/holding.json") || path.startsWith("/held/")) return;
        return put(path, body, opts);
      };
      return drive;
    };
  }
  return { deps, node, server, pushes, heldPuts, quiet, logs, store: createPhotoStore(deps) };
}

async function album(options: { viewer?: boolean; oldApp?: boolean } = {}) {
  const hub = createFakeHub();
  const anna = phone(hub, "Anna");
  const nils = phone(hub, "Nils", { oldApp: options.oldApp });
  await anna.store.ready();
  await nils.store.ready();
  const created = await anna.store.createFolder("Trip");
  const folderId = created[1]!.folder.id;
  const shareKey = created[1]!.folder.shareKey;
  const nilsKey = await joinThroughAsk(anna.store, folderId, nils.store, shareKey);
  if (options.viewer) expect((await anna.store.makeViewer(folderId, nilsKey))[0]).toBeNull();
  const nilsFolderId = (await nils.store.folders()).folders.find(
    (f) => f.shareKey === shareKey,
  )!.id;
  await nils.store.setActive(nilsFolderId);
  await anna.store.setActive(folderId);
  await anna.store.addBytes("sunset.jpg", smallPhoto(1, 2, 3, 4, 5));
  const annaPhotoNamed = async (name: string) =>
    (await anna.store.list()).find((p) => p.name === name)!;
  const annaPhoto = async () => (await anna.store.list()).find((p) => p.name === "sunset.jpg")!;
  const nilsPhoto = async () =>
    (await nils.store.list(nilsFolderId)).find((p) => p.name === "sunset.jpg");
  await until(async () => (await nilsPhoto()) !== undefined);
  const close = async () => {
    await anna.store.close();
    await nils.store.close();
  };
  return {
    hub,
    anna,
    nils,
    folderId,
    nilsFolderId,
    nilsKey,
    annaPhoto,
    annaPhotoNamed,
    nilsPhoto,
    close,
  };
}

describe("holder reads and dropped holds are logged", () => {
  it("Nils's read of his own holder report is logged as holders.read with the same fields as other reads", async () => {
    const s = await album();
    // Nils joined through an ask, so his own album drive lives under the namespace
    // the saved record names (`selfNs`), not under `member/<shareKey>`.
    const saved = JSON.parse(
      s.nils.deps.fs.readFileSync(join(s.nils.deps.storageDir, "justus.json"), "utf8"),
    ) as { folders: { id: string; selfNs?: string }[] };
    const selfNs = saved.folders.find((f) => f.id === s.nilsFolderId)!.selfNs!;
    expect(selfNs).toBeTruthy();
    const drive = await s.nils.deps.drives.openOwn(selfNs, {
      albumKey: albumKeyFor(s.nils.deps, { driveKey: s.nilsKey }),
    });
    const own = short(drive.key);
    await until(() => s.nils.logs.some((l) => l.event === "holders.read" && l.fields.who === own));
    const read = s.nils.logs.find((l) => l.event === "holders.read" && l.fields.who === own)!;
    expect(Object.keys(read.fields).sort()).toEqual(
      ["folder", "ids", "kind", "prev", "previews", "who"].sort(),
    );
    expect(read.fields.folder).toBe(short(s.nilsFolderId));
    await s.close();
  });

  it("a hold written and then dropped as unheld logs holding.skip with why=unheld", async () => {
    const s = await album();
    const photo = (await s.nilsPhoto())!;
    s.nils.quiet.slowHeldMs = 1_500;
    s.nils.quiet.dels = [];
    await s.nils.server.getForTest(new URL(photo.url).pathname);
    await until(() => s.nils.heldPuts.length > 0);
    await s.anna.store.remove((await s.annaPhoto()).id);
    await until(() =>
      s.nils.logs.some((l) => l.event === "holding.skip" && l.fields.why === "unheld"),
    );
    const marked = s.nils.logs.findIndex(
      (l) => l.event === "holding.marked" && l.fields.wrote === true,
    );
    const skip = s.nils.logs.findIndex(
      (l) => l.event === "holding.skip" && l.fields.why === "unheld",
    );
    expect(marked).toBeGreaterThanOrEqual(0);
    expect(skip).toBeGreaterThan(marked);
    await s.close();
  }, 20_000);
});
