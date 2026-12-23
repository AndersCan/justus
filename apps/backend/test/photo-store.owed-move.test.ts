/** A Remove cut off before the album moved to a new key is finished once at the next start, and a start that cannot finish it leaves the album as it was. */
import { expect, it } from "vite-plus/test";
import { join } from "node:path";
import type { P2pEvent } from "../src/p2p-log.ts";
import { createPhotoStore, type PhotoStore } from "../src/photo-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinAsMember,
  restarted,
} from "./fakes/fake-store-deps.ts";

type Phone = ReturnType<typeof fakeStoreDeps>;

/** Makes the phone's next moves stop for ever where the new drive is made, as when the app closes there. */
function stopAtMove(phone: Phone): { reached: boolean } {
  const seen = { reached: false };
  const openOwn = phone.drives.openOwn.bind(phone.drives);
  phone.drives.openOwn = (...args: Parameters<typeof openOwn>) => {
    if (!args[0]?.includes("/m1-")) return openOwn(...args);
    seen.reached = true;
    return new Promise(() => {});
  };
  return seen;
}

function savedRecord(phone: Phone) {
  const file = join(phone.storageDir, "justus.json");
  return JSON.parse(String(phone.fs.readFileSync(file, "utf8"))).folders[0];
}

async function namesOn(store: PhotoStore): Promise<string[]> {
  const photos = await store.list({ all: true });
  const names = photos.map((photo) => photo.name);
  return names.toSorted();
}

async function shareKeyOn(store: PhotoStore): Promise<string | undefined> {
  return (await store.folders()).folders[0]?.shareKey;
}

/** Ada's album with Ben, Cy and a photo of Ada's and of Ben's. */
async function album() {
  const hub = createFakeHub();
  const adasEvents: P2pEvent[] = [];
  function phone(deviceName: string): Phone {
    const node = addFakeNode(hub);
    setFakeNodeConnected({ hub, node, connected: true });
    return fakeStoreDeps({
      hub,
      node,
      deviceName,
      server: new FakeLoopbackServer(),
      log: (event: P2pEvent) => {
        if (deviceName === "Ada") adasEvents.push(event);
      },
    });
  }
  const adaPhone = phone("Ada");
  const ada = createPhotoStore(adaPhone);
  const ben = createPhotoStore(phone("Ben"));
  const cyrus = createPhotoStore(phone("Cy"));
  await Promise.all([ada, ben, cyrus].map((store) => store.ready()));
  const [createError, created] = await ada.createFolder("Trip");
  if (createError) throw new Error(createError.message);
  const { id, shareKey } = created.folder;
  await joinAsMember(ada, id, ben, shareKey);
  const cyKey = await joinAsMember(ada, id, cyrus, shareKey);
  await ada.addBytes("ada.jpg", new Uint8Array([1, 7, 7]), id);
  await ben.addBytes("ben.jpg", new Uint8Array([2, 7, 7]), (await ben.folders()).folders[0]?.id);
  await expect.poll(() => namesOn(ada), { timeout: 5_000 }).toEqual(["ada.jpg", "ben.jpg"]);
  function count(name: string): number {
    return adasEvents.filter(({ event }) => event === name).length;
  }
  return { adaPhone, ada, ben, cyrus, cyKey, id, shareKey, count };
}

/** The same album after Ada removed Cy and her app closed before the move. */
async function cutOffAlbum() {
  const made = await album();
  const seen = stopAtMove(made.adaPhone);
  void made.ada.removeMember(made.id, made.cyKey);
  await expect.poll(() => seen.reached, { timeout: 5_000 }).toBe(true);
  await made.ada.close();
  expect(savedRecord(made.adaPhone).moveOwed).toEqual([made.cyKey]);
  return made;
}

it("the move runs once, and not again at the start after", async () => {
  const { adaPhone, ben, cyrus, shareKey, count } = await cutOffAlbum();
  const ada = createPhotoStore(restarted(adaPhone));
  await ada.ready();
  await expect.poll(() => count("move.owedDone"), { timeout: 5_000 }).toBe(1);
  const newKey = await shareKeyOn(ada);
  expect(newKey).not.toBe(shareKey);
  expect(await namesOn(ada)).toEqual(["ada.jpg", "ben.jpg"]);
  await expect.poll(() => shareKeyOn(ben), { timeout: 5_000 }).toBe(newKey);
  await ada.close();

  const again = createPhotoStore(restarted(adaPhone));
  await again.ready();
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(await shareKeyOn(again)).toBe(newKey);
  expect(count("move.start")).toBe(1);
  await Promise.all([again, ben, cyrus].map((store) => store.close()));
}, 30_000);

it("a start without room for the copy tries once and keeps the album; a later start with room finishes", async () => {
  const { adaPhone, ben, cyrus, cyKey, shareKey, count } = await cutOffAlbum();
  const roomy = adaPhone.fs.statfsSync;
  adaPhone.fs.statfsSync = (dir: string) => ({ ...roomy(dir), bavail: 0 });
  const full = createPhotoStore(restarted(adaPhone));
  await full.ready();
  await expect.poll(() => count("move.owedFailed"), { timeout: 5_000 }).toBe(1);
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  expect(count("move.owedFailed")).toBe(1);
  expect(await shareKeyOn(full)).toBe(shareKey);
  expect(await namesOn(full)).toEqual(["ada.jpg", "ben.jpg"]);
  expect(savedRecord(adaPhone).moveOwed).toEqual([cyKey]);
  await full.close();

  adaPhone.fs.statfsSync = roomy;
  const ada = createPhotoStore(restarted(adaPhone));
  await ada.ready();
  await expect.poll(() => shareKeyOn(ada), { timeout: 5_000 }).not.toBe(shareKey);
  expect(await namesOn(ada)).toEqual(["ada.jpg", "ben.jpg"]);
  await Promise.all([ada, ben, cyrus].map((store) => store.close()));
}, 30_000);

it("a repair that is itself cut off is finished by the start after it", async () => {
  const { adaPhone, ben, cyrus, shareKey } = await cutOffAlbum();
  const second = restarted(adaPhone);
  const seen = stopAtMove(second);
  const cut = createPhotoStore(second);
  await cut.ready();
  await expect.poll(() => seen.reached, { timeout: 5_000 }).toBe(true);
  // The start itself did not wait for the move.
  expect(await namesOn(cut)).toEqual(["ada.jpg", "ben.jpg"]);
  await cut.close();

  const ada = createPhotoStore(restarted(adaPhone));
  await ada.ready();
  await expect.poll(() => shareKeyOn(ada), { timeout: 5_000 }).not.toBe(shareKey);
  expect(await namesOn(ada)).toEqual(["ada.jpg", "ben.jpg"]);
  await Promise.all([ada, ben, cyrus].map((store) => store.close()));
}, 30_000);

it("a Remove cut off before the lists were written still takes the person out", async () => {
  const { adaPhone, ada: before, ben, cyrus, cyKey, shareKey } = await album();
  await before.close();
  const file = join(adaPhone.storageDir, "justus.json");
  const saved = JSON.parse(String(adaPhone.fs.readFileSync(file, "utf8")));
  saved.folders[0].moveOwed = [cyKey];
  adaPhone.fs.writeFileSync(file, JSON.stringify(saved));

  const ada = createPhotoStore(restarted(adaPhone));
  await ada.ready();
  await expect.poll(() => shareKeyOn(ada), { timeout: 5_000 }).not.toBe(shareKey);
  const newKey = await shareKeyOn(ada);
  await expect.poll(() => shareKeyOn(ben), { timeout: 5_000 }).toBe(newKey);
  async function cysNotice() {
    return (await cyrus.folders()).folders[0]?.notice?.kind;
  }
  await expect.poll(cysNotice, { timeout: 5_000 }).toBe("removed");
  const { moving = {}, movingUnknown = {} } = savedRecord(adaPhone);
  const names = [...Object.values(moving), ...Object.values(movingUnknown)];
  expect(JSON.stringify(names)).not.toContain(cyKey);
  await Promise.all([ada, ben, cyrus].map((store) => store.close()));
}, 30_000);
