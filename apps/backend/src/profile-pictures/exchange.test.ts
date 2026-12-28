import path from "node:path";
import { expect, test } from "vite-plus/test";
import { createPhotoStore } from "../photo-store.ts";
import { createPictureStore } from "./picture-store.ts";
import {
  type FakeLoopbackServer,
  fakeStoreDeps,
  joinAsMember,
} from "../../test/fakes/fake-store-deps.ts";
import { createFakeFiles } from "../../test/fakes/fake-files.ts";
import { createFakeHub, type FakeHub } from "../../test/fakes/fake-world.ts";
import { jpeg } from "../../../../packages/core/src/photos/inspect/testing-photo.ts";

interface PictureOptions {
  side: number;
  /** Behind the picture: tells one from another. */
  lastByte: number;
}

function pictureBytes(options: PictureOptions): Buffer {
  const { side, lastByte } = options;
  return Buffer.concat([jpeg({ width: side, height: side }), Buffer.from([lastByte])]);
}

function pictureUrl(options: PictureOptions): string {
  const text = pictureBytes(options).toString("base64");
  return `data:image/jpeg;base64,${text}`;
}

const ADA_PICTURE = pictureUrl({ side: 256, lastByte: 1 });
const BEN_PICTURE = pictureUrl({ side: 256, lastByte: 2 });
const WAIT = { timeout: 10_000 };

interface PhoneOptions {
  deviceName: string;
}

function phone(hub: FakeHub, options: PhoneOptions) {
  const { deviceName } = options;
  const friends = new Set<string>();
  const blocked = new Set<string>();
  const causes: string[] = [];
  const files = createFakeFiles();
  const dir = path.posix.join("/", `pictures-${deviceName}`);
  const pictureStore = createPictureStore({ dir, files, paths: path });
  const deps = fakeStoreDeps({
    hub,
    deviceName,
    pictureStore,
    isFriend: (identity) => friends.has(identity),
    isBlocked: (identity) => blocked.has(identity),
    onChanged: (change) => causes.push(change?.cause ?? ""),
  });
  const store = createPhotoStore(deps);
  const id = () => store.identity() ?? "";
  /** The last byte of the picture this phone keeps of somebody. */
  const pictureOf = (identity: string) => pictureStore.of(identity)?.at(-1);
  return { store, deps, friends, blocked, causes, id, pictureOf, pictureStore };
}

/** Ada's album with Ben in it, each with a picture. */
async function adaAndBen() {
  const hub = createFakeHub();
  const [ada, ben] = [phone(hub, { deviceName: "Ada" }), phone(hub, { deviceName: "Ben" })];
  await Promise.all([ada.store.ready(), ben.store.ready()]);
  expect((await ada.store.setPicture(ADA_PICTURE))[0]).toBeNull();
  expect((await ben.store.setPicture(BEN_PICTURE))[0]).toBeNull();
  const [failed, created] = await ada.store.createFolder("Trip");
  if (failed) throw new Error(failed.message);
  const { id: albumId, shareKey, invite } = created.folder;
  const benKey = await joinAsMember(ada.store, albumId, ben.store, shareKey);
  await expect.poll(() => ben.pictureOf(ada.id()), WAIT).toBe(1);
  await expect.poll(() => ada.pictureOf(ben.id()), WAIT).toBe(2);
  return { hub, ada, ben, albumId, benKey, code: invite?.code ?? "" };
}

test("people in an album get each other's picture, by member key, under a URL the screens can load", async () => {
  const { ada, ben, benKey } = await adaAndBen();
  const seen = await ada.store.pictures();
  const entry = seen.people.find((person) => person.identity === ben.id());
  expect(entry?.keys).toContain(benKey);
  expect(ada.causes).toContain("pictures");
  expect(seen.own).toMatch(/^http:\/\/localhost:0\/profile-pictures\/[0-9a-f]{32}\.jpg$/);
  expect(entry?.picture).not.toBe(seen.own);
  expect(JSON.stringify(seen)).not.toContain("base64");
});

test("a small file that says it is huge is not kept, and the picture sent after it is", async () => {
  const { ada, ben } = await adaAndBen();
  const kept: (number | undefined)[] = [];
  ben.causes.length = 0;
  await ada.store.setPicture(pictureUrl({ side: 20_000, lastByte: 9 }));
  await ada.store.setPicture(pictureUrl({ side: 1_024, lastByte: 3 }));
  await expect
    .poll(() => {
      kept.push(ben.pictureOf(ada.id()));
      return kept.at(-1);
    }, WAIT)
    .toBe(3);
  expect(kept).not.toContain(9);
  expect(ben.causes.filter((cause) => cause === "pictures")).toHaveLength(1);
});

test("a huge picture that an earlier version kept is shown as none", async () => {
  const { ada, ben } = await adaAndBen();
  const bytes = pictureBytes({ side: 20_000, lastByte: 9 });
  ben.pictureStore.set({ identity: ada.id(), bytes });
  const { own, people } = await ben.store.pictures();
  expect(own).toBeDefined();
  expect(people).toEqual([]);
});

test("a new picture replaces the old one on the other phone, and removing it clears it there", async () => {
  const { ada, ben } = await adaAndBen();
  await ada.store.setPicture(BEN_PICTURE);
  await expect.poll(() => ben.pictureOf(ada.id()), WAIT).toBe(2);
  await ada.store.setPicture();
  await expect.poll(() => ben.pictureOf(ada.id()), WAIT).toBeUndefined();
  expect((await ada.store.pictures()).own).toBeUndefined();
});

test("after a Remove neither phone keeps the other's picture", async () => {
  const { ada, ben, albumId, benKey } = await adaAndBen();
  expect((await ada.store.removeMember(albumId, benKey))[0]).toBeNull();
  await expect.poll(() => ada.pictureOf(ben.id()), WAIT).toBeUndefined();
  await expect.poll(() => ben.pictureOf(ada.id()), WAIT).toBeUndefined();
});

test("somebody who only asked to join gets no picture and theirs is not kept", async () => {
  const { hub, ada, code } = await adaAndBen();
  const eve = phone(hub, { deviceName: "Eve" });
  await eve.store.ready();
  await eve.store.setPicture(BEN_PICTURE);
  await eve.store.ask({ code, owner: ada.id() });
  await expect.poll(async () => (await ada.store.requests()).requests.length, WAIT).toBe(1);
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(eve.pictureOf(ada.id())).toBeUndefined();
  expect(ada.pictureOf(eve.id())).toBeUndefined();
});

test("blocking somebody drops their picture and takes ours back", async () => {
  const { ada, ben } = await adaAndBen();
  ada.blocked.add(ben.id());
  ada.store.blocksChanged();
  await expect.poll(() => ada.pictureOf(ben.id()), WAIT).toBeUndefined();
  await expect.poll(() => ben.pictureOf(ada.id()), WAIT).toBeUndefined();
});

test("a friend gets the picture without an album, once both added each other", async () => {
  const { hub, ada, code } = await adaAndBen();
  const cy = phone(hub, { deviceName: "Cy" });
  await cy.store.ready();
  // Asking connects the two phones.
  await cy.store.ask({ code, owner: ada.id() });
  await expect.poll(async () => (await ada.store.requests()).requests.length, WAIT).toBe(1);
  ada.friends.add(cy.id());
  ada.store.friendsChanged();
  expect(cy.pictureOf(ada.id())).toBeUndefined();
  cy.friends.add(ada.id());
  cy.store.friendsChanged();
  await expect.poll(() => cy.pictureOf(ada.id()), WAIT).toBe(1);
});

test("refuses what is not a small JPEG, and a staged photo outside the import folders", async () => {
  const { ada } = await adaAndBen();
  expect((await ada.store.setPicture("data:image/png;base64,iVA="))[0]).not.toBeNull();
  expect((await ada.store.setPicture("data:image/jpeg;base64,AAAA"))[0]).not.toBeNull();
  expect((await ada.store.pictures()).own).toBeDefined();
  expect((await ada.store.readStaged("/etc/passwd"))[0]).not.toBeNull();
  const picked = path.posix.join(ada.deps.cacheDir, "picked.jpg");
  ada.deps.fs.writeFileSync(picked, new Uint8Array([0xff, 0xd8, 0xff, 9]));
  const [error, staged] = await ada.store.readStaged(picked);
  expect(error).toBeNull();
  const route = staged?.picture.replace("http://localhost:0", "") ?? "";
  const server = ada.deps.server as unknown as FakeLoopbackServer;
  expect([...(await server.getForTest(route)).body]).toEqual([0xff, 0xd8, 0xff, 9]);
});
