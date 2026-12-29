/** While a phone cannot read why somebody's photos are gone, it tells nobody that they were deleted. */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { eveAccepted, expectInAlbum, type Reach, turnOff, turnOn } from "./fakes/limited-phone.ts";

const PATIENT = { timeout: 15_000 };

it("a member who left is not told as a delete of photos while their note is unread", async () => {
  const album = await eveAccepted();
  const ada = await turnOn(album.ada, { devices: true });
  const dora = await turnOn(album.dora, { devices: true });
  const told: string[] = [];
  const { deps } = album.eve;
  deps.onChanged = ({ cause }) => told.push(cause ?? "");
  const reach: Reach = { devices: true, unread: new Set(["/left.json"]) };
  const eve = await turnOn(album.eve, reach);
  await Promise.all([expectInAlbum(dora), expectInAlbum(eve)]);

  const file = join(dora.deps.cacheDir, "dora.jpg");
  dora.deps.fs.writeFileSync(file, new Uint8Array([1, 2, 3]));
  const albumOnDora = (await dora.store.folders()).folders[0]?.id ?? "";
  expect((await dora.store.add(file, "dora.jpg", albumOnDora))[0]).toBeNull();
  const photos = async () => (await eve.store.list({ all: true })).map(({ name }) => name);
  await expect.poll(photos, PATIENT).toEqual(["dora.jpg"]);

  expect((await dora.store.leaveAlbum(albumOnDora))[0]).toBeNull();
  await expect.poll(photos, PATIENT).toEqual([]);
  await new Promise((resolve) => setTimeout(resolve, 3_000));
  expect(told).not.toContain("deleted");
  await Promise.all([ada, dora, eve].map(turnOff));
}, 60_000);

it("tells of a member's delete once the phone can read that they did not leave", async () => {
  const album = await eveAccepted();
  const ada = await turnOn(album.ada, { devices: true });
  const dora = await turnOn(album.dora, { devices: true });
  const told: string[] = [];
  album.eve.deps.onChanged = ({ cause }) => told.push(cause ?? "");
  const reach: Reach = { devices: true, unread: new Set(["/left.json"]) };
  const eve = await turnOn(album.eve, reach);
  await Promise.all([expectInAlbum(dora), expectInAlbum(eve)]);

  const file = join(dora.deps.cacheDir, "dora.jpg");
  dora.deps.fs.writeFileSync(file, new Uint8Array([1, 2, 3]));
  const albumOnDora = (await dora.store.folders()).folders[0]?.id ?? "";
  expect((await dora.store.add(file, "dora.jpg", albumOnDora))[0]).toBeNull();
  const photos = async () => (await eve.store.list({ all: true })).map(({ name }) => name);
  await expect.poll(photos, PATIENT).toEqual(["dora.jpg"]);

  const [photo] = await dora.store.list({ all: true });
  expect((await dora.store.remove(photo?.id ?? "", albumOnDora))[0]).toBeNull();
  await expect.poll(photos, PATIENT).toEqual([]);
  await new Promise((resolve) => setTimeout(resolve, 3_000));
  expect(told).not.toContain("deleted");
  reach.unread?.clear();
  await photos();
  await expect.poll(() => told, PATIENT).toContain("deleted");
  await Promise.all([ada, dora, eve].map(turnOff));
}, 60_000);

it("tells of the Admin's delete once the phone can read that the album is not deleted", async () => {
  const album = await eveAccepted();
  const ada = await turnOn(album.ada, { devices: true });
  const told: string[] = [];
  album.eve.deps.onChanged = ({ cause }) => told.push(cause ?? "");
  const reach: Reach = { devices: true, unread: new Set() };
  const eve = await turnOn(album.eve, reach);
  await expectInAlbum(eve);

  const file = join(ada.deps.cacheDir, "ada.jpg");
  ada.deps.fs.writeFileSync(file, new Uint8Array([1, 2, 3]));
  expect((await ada.store.add(file, "ada.jpg", album.id))[0]).toBeNull();
  const photos = async () => (await eve.store.list({ all: true })).map(({ name }) => name);
  await expect.poll(photos, PATIENT).toEqual(["ada.jpg"]);

  reach.unread?.add("/deleted.json");
  const [photo] = await ada.store.list({ all: true });
  expect((await ada.store.remove(photo?.id ?? "", album.id))[0]).toBeNull();
  await expect.poll(photos, PATIENT).toEqual([]);
  await new Promise((resolve) => setTimeout(resolve, 3_000));
  expect(told).not.toContain("deleted");
  reach.unread?.clear();
  await photos();
  await expect.poll(() => told, PATIENT).toContain("deleted");
  await Promise.all([ada, eve].map(turnOff));
}, 60_000);
