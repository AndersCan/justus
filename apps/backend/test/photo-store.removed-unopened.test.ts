/**
 * A removed phone lists only the photos it holds in full: the ones it opened and
 * the ones it added. Phones share one hub on the checked fakes.
 */
import { describe, it, expect } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import {
  addFakeNode,
  albumKeyFor,
  createFakeHub,
  setFakeNodeConnected,
} from "./fakes/fake-world.ts";
import { FakeLoopbackServer, fakeStoreDeps } from "./fakes/fake-store-deps.ts";
import { smallPhoto } from "./small-photo.ts";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function until(done: () => boolean | Promise<boolean>, ms = 15_000): Promise<void> {
  for (let waited = 0; waited < ms && !(await done()); waited += 20) await sleep(20);
}

function phone(hub: ReturnType<typeof createFakeHub>, deviceName: string) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const server = new FakeLoopbackServer();
  const deps = fakeStoreDeps({ hub, node, deviceName, server });
  return { deps, node, server, store: createPhotoStore(deps) };
}
type Phone = ReturnType<typeof phone>;

const identityOf = (s: Phone) => (s.store.debugState() as { identityDrive: string }).identityDrive;

/** Anna's album with two photos, on Cleo's phone too. Cleo opened "sunset.jpg" and added one herself. */
async function cleoOpenedOne() {
  const hub = createFakeHub();
  const anna = phone(hub, "Anna");
  const cleo = phone(hub, "Cleo");
  for (const p of [anna, cleo]) await p.store.ready();
  const created = await anna.store.createFolder("Trip");
  const { id: folderId, shareKey, invite } = created[1]!.folder;
  await cleo.store.ask({ code: invite!.code, owner: identityOf(anna) });
  let requesterKey = "";
  await until(async () => {
    requesterKey = (await anna.store.requests()).requests[0]?.requesterKey ?? "";
    return requesterKey !== "";
  });
  expect((await anna.store.respond(folderId, requesterKey, true, "member"))[0]).toBeNull();
  await until(async () => (await cleo.store.folders()).folders.length === 1);
  const cleoId = (await cleo.store.folders()).folders[0].id;
  await anna.store.setActive(folderId);
  await cleo.store.setActive(cleoId);
  await anna.store.addBytes("sunset.jpg", smallPhoto(1, 2, 3, 4, 5));
  await anna.store.addBytes("dog.jpg", smallPhoto(6, 7, 8, 9, 10));
  await until(async () => (await cleo.store.list()).length === 2);
  const before = await cleo.store.list();
  const sunset = before.find((p) => p.name === "sunset.jpg")!;
  const dog = before.find((p) => p.name === "dog.jpg")!;
  await cleo.server.getForTest(new URL(sunset.url).pathname);
  await until(
    async () =>
      (await anna.store.list()).find((p) => p.name === "sunset.jpg")!.holders!.others.length === 1,
  );
  await cleo.store.addBytes("cleo.jpg", smallPhoto(11, 12, 13));
  async function remove() {
    expect((await anna.store.removeMember(folderId, requesterKey))[0]).toBeNull();
    await until(async () => (await cleo.store.folders()).folders[0]?.notice?.kind === "removed");
  }
  return { anna, cleo, shareKey, dog, remove };
}

describe("a removed phone", () => {
  it("lists and serves only the photos it holds in full", async () => {
    const { anna, cleo, dog, remove } = await cleoOpenedOne();
    await remove();
    await until(async () => (await cleo.store.list()).length === 2);
    const names = (await cleo.store.list()).map((p) => p.name).sort();
    expect(names).toEqual(["cleo.jpg", "sunset.jpg"]);
    const opened = (await cleo.store.list()).find((p) => p.name === "sunset.jpg")!;
    expect((await cleo.server.getForTest(new URL(opened.url).pathname)).status).toBe(200);
    expect((await cleo.server.getForTest(new URL(dog.url).pathname)).status).toBe(404);
    for (const p of [anna, cleo]) await p.store.close();
  }, 40_000);

  it("lists them at once when the version with its Remove never came whole", async () => {
    const { anna, cleo, shareKey, remove } = await cleoOpenedOne();
    await remove();
    const [, annasDrive] = await cleo.deps.drives.open(shareKey, {
      timeoutMs: 1_000,
      albumKey: albumKeyFor(cleo.deps, { driveKey: shareKey }),
    });
    if (!annasDrive) throw new Error("no copy of Anna's drive");
    const readSmall = annasDrive.readSmall.bind(annasDrive);
    const list = annasDrive.list.bind(annasDrive);
    annasDrive.readSmall = async (...[path, maxBytes, options]: Parameters<Drive["readSmall"]>) => {
      if (options?.wait === false) return readSmall(path, maxBytes, options);
      await sleep(options?.timeoutMs ?? 30_000);
      throw new Error("no answer");
    };
    annasDrive.list = (...[dir, options]: Parameters<Drive["list"]>) => {
      if (options?.older) return list(dir, options);
      throw new Error("BLOCK_NOT_AVAILABLE");
    };

    const started = Date.now();
    const names = (await cleo.store.list({ all: true })).map((p) => p.name).sort();
    expect({ names, isAtOnce: Date.now() - started < 1_000 }).toEqual({
      names: ["cleo.jpg", "sunset.jpg"],
      isAtOnce: true,
    });
    for (const p of [anna, cleo]) await p.store.close();
  }, 40_000);
});
