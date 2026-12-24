/** A start never takes a listed person off, whatever change of the album is owed for them. */
import { expect, it } from "vite-plus/test";
import { join } from "node:path";
import type { P2pEvent } from "../src/p2p-log.ts";
import { createPhotoStore, type PhotoStore } from "../src/photo-store.ts";
import {
  addFakeNode,
  albumKeyFor,
  createFakeHub,
  setFakeNodeConnected,
} from "./fakes/fake-world.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinAsMember,
  restarted,
} from "./fakes/fake-store-deps.ts";

type Phone = ReturnType<typeof fakeStoreDeps>;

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
  const benPhone = phone("Ben");
  const ben = createPhotoStore(benPhone);
  const cyrus = createPhotoStore(phone("Cy"));
  await Promise.all([ada, ben, cyrus].map((store) => store.ready()));
  const [createError, created] = await ada.createFolder("Trip");
  if (createError) throw new Error(createError.message);
  const { id, shareKey } = created.folder;
  const benKey = await joinAsMember(ada, id, ben, shareKey);
  const cyrusKey = await joinAsMember(ada, id, cyrus, shareKey);
  await ada.addBytes("ada.jpg", new Uint8Array([1, 7, 7]), id);
  await ben.addBytes("ben.jpg", new Uint8Array([2, 7, 7]), (await ben.folders()).folders[0]?.id);
  await expect.poll(() => namesOn(ada), { timeout: 5_000 }).toEqual(["ada.jpg", "ben.jpg"]);
  function count(name: string): number {
    return adasEvents.filter(({ event }) => event === name).length;
  }
  return { adaPhone, ada, benPhone, ben, benKey, cyrus, cyrusKey, id, shareKey, count };
}

/** The same album after Ada's Remove of Cy stopped halfway, off the lists but not noted as removed, and her app closed. */
async function cutOffAlbum() {
  const made = await album();
  const { adaPhone, shareKey } = made;
  const [failed, drive] = await adaPhone.drives.open(shareKey, {
    albumKey: albumKeyFor(adaPhone, { driveKey: shareKey }),
  });
  if (failed) throw failed;
  const put = drive.put.bind(drive);
  drive.put = (...args: Parameters<typeof put>) =>
    args[0] === "/removed-people.json" ? Promise.reject(new Error("disk full")) : put(...args);
  expect((await made.ada.removeMember(made.id, made.cyrusKey))[0]).not.toBeNull();
  await made.ada.close();
  drive.put = put;
  expect(savedRecord(adaPhone).moveOwed).toEqual([made.cyrusKey]);
  return made;
}

interface SaveOwedOptions {
  keys: string[];
}

/** Writes `keys` as the owed ones into the saved state of a closed app. */
function saveOwed(phone: Phone, options: SaveOwedOptions): void {
  const file = join(phone.storageDir, "justus.json");
  const saved = JSON.parse(String(phone.fs.readFileSync(file, "utf8")));
  saved.folders[0].moveOwed = options.keys;
  phone.fs.writeFileSync(file, JSON.stringify(saved));
}

async function albumOn(store: PhotoStore) {
  const folder = (await store.folders()).folders.find((found) => found.notice?.kind !== "removed");
  return folder && { shareKey: folder.shareKey, role: folder.role, driveKey: folder.driveKey };
}

it("a start leaves an owed person who is on the lists in the album, and finishes the Remove of one who is not", async () => {
  const { adaPhone, ben, benKey, cyrus, cyrusKey, shareKey } = await cutOffAlbum();
  saveOwed(adaPhone, { keys: [benKey, cyrusKey] });
  const ada = createPhotoStore(restarted(adaPhone));
  await ada.ready();
  await expect.poll(() => savedRecord(adaPhone).moveOwed, { timeout: 5_000 }).toBeUndefined();
  expect(await shareKeyOn(ada)).toBe(shareKey);
  await expect.poll(() => albumOn(cyrus), { timeout: 5_000 }).toBeUndefined();
  expect(await albumOn(ben)).toEqual({ shareKey, role: "member", driveKey: benKey });
  await expect.poll(() => namesOn(ada), { timeout: 5_000 }).toEqual(["ada.jpg", "ben.jpg"]);
  await Promise.all([ada, ben, cyrus].map((store) => store.close()));
}, 30_000);

it("a start with only listed people owed drops the marks and moves nothing", async () => {
  const { adaPhone, ada: before, ben, benKey, cyrus, shareKey, count } = await album();
  await before.close();
  saveOwed(adaPhone, { keys: [benKey] });
  const ada = createPhotoStore(restarted(adaPhone));
  await ada.ready();
  await expect.poll(() => savedRecord(adaPhone).moveOwed, { timeout: 5_000 }).toBeUndefined();
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(count("move.start")).toBe(0);
  expect(await albumOn(ben)).toEqual({ shareKey, role: "member", driveKey: benKey });
  await Promise.all([ada, ben, cyrus].map((store) => store.close()));
}, 30_000);
