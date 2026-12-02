/**
 * Ben hands the album to Cy while Cy's copy of Ada's drive is behind the version Ben holds:
 * Cy's phone does not say "ready" (Ben may be the only holder) until its copy catches up.
 */
import { describe, it, expect } from "vite-plus/test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPhotoStore } from "../src/photo-store.ts";
import type { P2pEvent } from "../src/p2p-log.ts";
import { createFakeHub, addFakeNode, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { FakeLoopbackServer, fakeStoreDeps, joinAsMember } from "./fakes/fake-store-deps.ts";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(check: () => boolean | Promise<boolean>, ms = 12_000) {
  const deadline = Date.now() + ms;
  while (!(await check()) && Date.now() < deadline) await sleep(25);
  expect(await check()).toBe(true);
}

describe("a handover to a phone whose copy of an earlier Admin's drive is behind", () => {
  it("waits for that drive to reach the sender's version, then says ready", async () => {
    const hub = createFakeHub();
    const cyEvents: P2pEvent[] = [];
    const phone = (deviceName: string, log?: (e: P2pEvent) => void) => {
      const node = addFakeNode(hub);
      setFakeNodeConnected({ hub, node, connected: true });
      const deps = fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer(), log });
      return { deps, store: createPhotoStore(deps) };
    };
    const ada = phone("Ada");
    const ben = phone("Ben");
    const cy = phone("Cy", (e) => cyEvents.push(e));
    let behind = false;
    const adaKeyBox: { hex?: string } = {};
    const open = cy.deps.drives.open.bind(cy.deps.drives);
    cy.deps.drives.open = async (...args: Parameters<typeof open>) => {
      const [err, drive] = await open(...args);
      if (err) return [err, null];
      const version = drive!.version.bind(drive);
      drive!.version = () => (behind && drive!.key === adaKeyBox.hex ? 0 : version());
      return [null, drive!];
    };
    for (const p of [ada, ben, cy]) await p.store.ready();
    const created = await ada.store.createFolder("Trip");
    const folderId = created[1]!.folder.id;
    const shareKey = created[1]!.folder.shareKey;
    const display = join(ada.deps.cacheDir, "p.jpg");
    const thumb = join(ada.deps.cacheDir, "t.jpg");
    writeFileSync(display, new Uint8Array([1, 2, 3]));
    writeFileSync(thumb, new Uint8Array([4, 5]));
    expect((await ada.store.add(display, "p.jpg", folderId, { thumb }))[0]).toBeNull();
    const benKey = await joinAsMember(ada.store, folderId, ben.store, shareKey);
    const cyKey = await joinAsMember(ada.store, folderId, cy.store, shareKey);
    await until(async () => (await ada.store.status()).members.length === 3);
    const folderOf = async (p: typeof ben) =>
      (await p.store.folders()).folders.find((f) => f.name === "Trip")!;
    adaKeyBox.hex = (await ada.store.status()).members.find(
      (m: { key: string }) => m.key !== benKey && m.key !== cyKey,
    )?.key;
    expect((await ada.store.handOver(folderId, benKey))[0]).toBeNull();
    await until(async () => (await folderOf(ben)).role === "creator", 30_000);

    behind = true;
    expect((await ben.store.handOver((await folderOf(ben)).id, cyKey))[0]).toBeNull();
    await until(() => cyEvents.some((e) => e.event === "handover.waiting"), 30_000);
    expect(cyEvents.some((e) => e.event === "handover.ready")).toBe(false);

    behind = false;
    await until(() => cyEvents.some((e) => e.event === "handover.ready"), 30_000);
    for (const p of [ada, ben, cy]) await p.store.close();
  }, 120_000);
});
