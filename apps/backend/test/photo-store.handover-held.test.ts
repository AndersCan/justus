/**
 * After a handover the new Admin's phone holds the leaving Admin's photos in full, and says so
 * before anyone opens one.
 */
import { describe, it, expect } from "vite-plus/test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPhotoStore } from "../src/photo-store.ts";
import type { P2pEvent } from "../src/p2p-log.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import { createFakeHub, addFakeNode, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { FakeLoopbackServer, fakeStoreDeps, joinAsMember } from "./fakes/fake-store-deps.ts";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(check: () => boolean | Promise<boolean>, ms = 12_000) {
  const deadline = Date.now() + ms;
  while (!(await check()) && Date.now() < deadline) await sleep(25);
  expect(await check()).toBe(true);
}

async function threePhones(options: { benHeldPutFails?: boolean } = {}) {
  const hub = createFakeHub();
  const logs: P2pEvent[] = [];
  const phone = (deviceName: string, log?: (e: P2pEvent) => void) => {
    const node = addFakeNode(hub);
    setFakeNodeConnected({ hub, node, connected: true });
    const deps = fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer(), log });
    return { deps, store: createPhotoStore(deps) };
  };
  const ada = phone("Ada");
  const ben = phone("Ben", (e) => logs.push(e));
  const cy = phone("Cy");
  if (options.benHeldPutFails) {
    const openOwn = ben.deps.drives.openOwn.bind(ben.deps.drives);
    ben.deps.drives.openOwn = async (namespace?: string) => {
      const drive = await openOwn(namespace);
      const put = drive.put.bind(drive);
      drive.put = async (path: string, body: Uint8Array, opts?: Parameters<Drive["put"]>[2]) => {
        if (path.startsWith("/held/")) throw new Error("disk full");
        return put(path, body, opts);
      };
      return drive;
    };
  }
  for (const p of [ada, ben, cy]) await p.store.ready();
  const created = await ada.store.createFolder("Trip");
  const folderId = created[1]!.folder.id;
  const shareKey = created[1]!.folder.shareKey;
  for (const n of [1, 2, 3]) {
    const display = join(ada.deps.cacheDir, `p${n}.jpg`);
    const thumb = join(ada.deps.cacheDir, `t${n}.jpg`);
    writeFileSync(display, new Uint8Array([n, 2, 3]));
    writeFileSync(thumb, new Uint8Array([n, 5]));
    expect((await ada.store.add(display, `p${n}.jpg`, folderId, { thumb }))[0]).toBeNull();
  }
  const benKey = await joinAsMember(ada.store, folderId, ben.store, shareKey);
  const cyKey = await joinAsMember(ada.store, folderId, cy.store, shareKey);
  await until(async () => (await ada.store.status()).members.length === 3);
  expect((await ada.store.handOver(folderId, benKey))[0]).toBeNull();
  const folderOf = async (p: typeof ben) =>
    (await p.store.folders()).folders.find((f) => f.name === "Trip")!;
  await until(async () => (await folderOf(ben)).role === "creator", 30_000);
  return { ada, ben, cy, benKey, cyKey, logs, folderOf };
}

describe("a handover records the fetched photos as held", () => {
  it("Ben's phone holds Ada's three photos in full and Cy's phone names Ben, before any is opened", async () => {
    const { ada, ben, cy, benKey, cyKey, folderOf } = await threePhones();
    await until(async () => {
      const photos = await ben.store.list((await folderOf(ben)).id);
      return (
        photos.length === 3 && photos.every((p) => p.holders?.kind === "inAlbum" && p.holders.here)
      );
    }, 15_000);
    const cyFolder = await folderOf(cy);
    await until(async () => {
      const photos = await cy.store.list(cyFolder.id);
      return (
        photos.length === 3 &&
        photos.every(
          (p) =>
            p.holders?.kind === "inAlbum" &&
            p.holders.others.some((member: { key: string }) => member.key === benKey),
        )
      );
    }, 20_000);
    // Ben hands on to Cy: Ada's drive is an earlier Admin's, and Cy holds those photos too.
    expect((await ben.store.handOver((await folderOf(ben)).id, cyKey))[0]).toBeNull();
    await until(async () => {
      const photos = await cy.store.list(cyFolder.id);
      return (
        photos.length === 3 && photos.every((p) => p.holders?.kind === "inAlbum" && p.holders.here)
      );
    }, 30_000);
    for (const p of [ada, ben, cy]) await p.store.close();
  }, 120_000);

  it("a held write that fails still hands over, and logs it", async () => {
    const { ada, ben, cy, logs, folderOf } = await threePhones({ benHeldPutFails: true });
    expect((await folderOf(ben)).role).toBe("creator");
    expect(
      logs.some(
        (l) =>
          l.event === "error" &&
          l.fields.where === "holding.mark" &&
          String(l.fields.err).includes("disk full"),
      ),
    ).toBe(true);
    for (const p of [ada, ben, cy]) await p.store.close();
  }, 120_000);
});
