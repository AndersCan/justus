/** The list of deleted photos only grows: after thousands of deletes the Admin can still delete, and nothing comes back. */
import { expect, it } from "vite-plus/test";
import { albumKeyFor } from "./fakes/fake-world.ts";
import { doraWithAPhoto, fileOn } from "./fakes/limited-phone.ts";

const MB = 1024 * 1024;

it("the Admin deletes somebody's photo from an album with a very long list of deletes", async () => {
  const { ada, id, shareKey, doraKey } = await doraWithAPhoto();
  const photos = async () => (await ada.store.list({ all: true })).map(({ name }) => name);
  await expect.poll(photos, { timeout: 8_000 }).toEqual(["dora.jpg"]);
  const removed = Object.fromEntries(
    Array.from({ length: 8_000 }, (_, i) => [
      `${doraKey}:${i.toString(16).padStart(64, "0")}`,
      { memberKey: doraKey, removedAt: i },
    ]),
  );
  const list = { drive: shareKey, path: "/removed.json" };
  const [failed, own] = await ada.deps.drives.open(shareKey, {
    timeoutMs: 1_000,
    albumKey: albumKeyFor(ada.deps, { driveKey: shareKey, folderId: id }),
  });
  if (failed) throw failed;
  await own.put(list.path, Buffer.from(JSON.stringify({ version: 1, removed })));
  expect(fileOn(ada, list).length).toBeGreaterThan(MB);

  const [photo] = await ada.store.list({ all: true });
  const [error] = await ada.store.remove(photo?.id ?? "", id);
  expect(error).toBeNull();
  await expect.poll(photos, { timeout: 8_000 }).toEqual([]);
  const saved = JSON.parse(fileOn(ada, list)).removed;
  expect(Object.keys(saved)).toHaveLength(8_001);
});
