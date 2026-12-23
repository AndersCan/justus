/** An Admin whose phone was off through the handover, a Remove and the move still leaves the album when it comes back. */
import { describe, it, expect } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import { createFakeHub, addFakeNode, setFakeNodeConnected } from "./fakes/fake-world.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinAsMember,
  restarted,
} from "./fakes/fake-store-deps.ts";
import { handOver, holdsDone } from "./fakes/handed-over-album.ts";
import { moveAlbum } from "./fakes/move-album.ts";

type Ev = { event: string; fields: Record<string, unknown> };
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(check: () => boolean | Promise<boolean>, ms = 12_000) {
  const deadline = Date.now() + ms;
  while (!(await check()) && Date.now() < deadline) await sleep(25);
  expect(await check()).toBe(true);
}
function phone(hub: ReturnType<typeof createFakeHub>, deviceName: string, logs: Ev[] = []) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
  deps.log = (e: Ev) => logs.push(e);
  return { deps, node, store: createPhotoStore(deps) };
}
type Phone = ReturnType<typeof phone>;
const trip = async (p: Phone) => (await p.store.folders()).folders.find((f) => f.name === "Trip");

describe("an Admin whose phone was off through the handover, a Remove and the move", () => {
  it("leaves the album when it comes back, holding none of its photos", async () => {
    const hub = createFakeHub();
    const ada = phone(hub, "Ada");
    const ben = phone(hub, "Ben");
    const cy = phone(hub, "Cy");
    for (const p of [ada, ben, cy]) await p.store.ready();
    const created = await ada.store.createFolder("Trip");
    const { id: folderId, shareKey } = created[1]!.folder;
    await joinAsMember(ada.store, folderId, ben.store, shareKey);
    const cyKey = await joinAsMember(ada.store, folderId, cy.store, shareKey);
    await until(async () => {
      const m = (await ada.store.status()).members;
      return m.length === 3 && m.every((x: { identity?: string }) => x.identity !== undefined);
    });
    expect((await ada.store.addBytes("a.jpg", new Uint8Array([9, 8, 7]), folderId))[0]).toBeNull();
    const benFolder = (await trip(ben))!.id;
    await until(async () => (await ben.store.list({ all: true })).some((p) => p.name === "a.jpg"));

    // Hold Ben's note until Ada's phone is off.
    const held = { on: true };
    const prepare = () => holdsDone(ben.deps, held);
    await handOver({ from: ada, to: ben, folderId, prepare });
    await until(async () => (await trip(ben))?.role === "creator");
    await sleep(500);

    await ada.store.close();
    setFakeNodeConnected({ hub, node: ada.node, connected: false });
    held.on = false;
    expect((await ben.store.removeMember(benFolder, cyKey))[0]).toBeNull();
    expect((await trip(ben))?.shareKey).toBe(shareKey);
    expect(await moveAlbum(ben, { folderId: benFolder })).not.toBe(shareKey);

    setFakeNodeConnected({ hub, node: ada.node, connected: true });
    const back = createPhotoStore(restarted(ada.deps));
    await back.ready();
    await until(async () => (await back.folders()).folders.every((f) => f.name !== "Trip"));

    // The fake serves exactly what a phone stores: Ada's phone holds no photo bytes.
    const photosHeld: string[] = [];
    for (const [key, replica] of ada.node.replicas) {
      if (key === ada.node.ownKeys.get("")) continue;
      for (const [path, file] of replica.files) {
        if (/^\/(photos|thumbs)\//.test(path) && file.clearedSize === undefined)
          photosHeld.push(path);
      }
    }
    expect(photosHeld).toEqual([]);
    for (const s of [back, ben.store, cy.store]) await s.close();
  }, 60_000);
});
