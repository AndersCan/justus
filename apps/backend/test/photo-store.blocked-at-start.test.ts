/** A blocked person's photos stay hidden after a start, before their drive says again whose it is. */
import { expect, it } from "vite-plus/test";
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
