/** A blocked person's photos stay hidden after a start, before their drive says again whose it is. */
import { expect, it } from "vite-plus/test";
import { writeDeviceList, writeMyPerson } from "../src/devices/device-texts.ts";
import { devicesToJson, hearDevices, NO_DEVICES } from "../src/devices/known-devices.ts";
import { addFakeNode, createFakeDriveStore } from "./fakes/fake-world.ts";
import { doraWithAPhoto, photosOn, savedAlbum, turnOff, turnOn } from "./fakes/limited-phone.ts";

it("hides their photos when the file that names them cannot be read yet", async () => {
  const { ada, dora, doraKey, doraId } = await doraWithAPhoto();
  await expect.poll(() => savedAlbum(ada.deps).holders?.[doraKey]).toBe(doraId);
  await Promise.all([turnOff(ada), turnOff(dora)]);
  const blocked = new Set<string>();
  ada.deps.isBlocked = (identity) => blocked.has(identity);
  const again = await turnOn(ada, { devices: false });
  await expect.poll(() => photosOn(again), { timeout: 5_000 }).toEqual(["dora.jpg"]);

  blocked.add(doraId);
  expect(await photosOn(again)).toEqual([]);

  blocked.delete(doraId);
  expect(await photosOn(again)).toEqual(["dora.jpg"]);
  await turnOff(again);
});

it("hides the photos of a computer that a blocked person took off their list", async () => {
  const { ada, dora, doraId } = await doraWithAPhoto();
  const eve = createFakeDriveStore({ hub: ada.hub, node: addFakeNode(ada.hub) });
  const person = (await eve.openOwn()).key.toLowerCase();
  interface ListOptions {
    listed: string[];
  }
  async function listOf(counter: number, options: ListOptions) {
    const { listed } = options;
    const computers = listed.map((identity) => ({ identity, name: "Mac" }));
    const text = { v: 1, person, from: person, counter, computers, shutOut: [] } as const;
    const [error, list] = await writeDeviceList(
      (each: Uint8Array) => eve.signAsIdentity(each),
      text,
    );
    if (error) throw error;
    return list;
  }
  const text = { v: 1, person, from: doraId, counter: 1 } as const;
  const [error, word] = await writeMyPerson(
    (each: Uint8Array) => dora.deps.drives.signAsIdentity(each),
    text,
  );
  if (error) throw error;
  const verify = eve.verifyIdentity.bind(eve);
  const options = { verify, self: "" };
  const listed = { person, lists: [await listOf(1, { listed: [doraId] })], words: [word] };
  const off = { person, lists: [await listOf(2, { listed: [] })], words: [] };
  const known = hearDevices(hearDevices(NO_DEVICES, { ...options, bundle: listed }), {
    ...options,
    bundle: off,
  });
  await Promise.all([turnOff(ada), turnOff(dora)]);
  const { fs, path, storageDir } = ada.deps;
  fs.writeFileSync(path.join(storageDir, "devices.json"), JSON.stringify(devicesToJson(known)));
  const blocked = new Set<string>();
  ada.deps.isBlocked = (identity) => blocked.has(identity);
  const again = await turnOn(ada, { devices: true });
  await expect.poll(() => photosOn(again), { timeout: 5_000 }).toEqual(["dora.jpg"]);
  blocked.add(person);
  expect(await photosOn(again)).toEqual([]);
  await turnOff(again);
});
