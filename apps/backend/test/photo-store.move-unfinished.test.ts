/** The drives an earlier version was moving an album to when it was closed are deleted at the next start, and the album goes on. */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import { fakeStoreDeps, restarted } from "./fakes/fake-store-deps.ts";
import { albumKeyFor } from "./fakes/fake-world.ts";

/** Ada's album with one photo, her app closed. */
async function closedAlbum() {
  const deps = fakeStoreDeps({ deviceName: "Ada" });
  const store = createPhotoStore(deps);
  await store.ready();
  const { id, shareKey } = (await store.createFolder("Trip"))[1]!.folder;
  expect((await store.addBytes("one.jpg", new Uint8Array([1, 2, 3])))[0]).toBeNull();
  await store.close();
  return { deps: restarted(deps), id, shareKey };
}

type Deps = Awaited<ReturnType<typeof closedAlbum>>["deps"];

function unfinished(deps: Deps): string[] {
  const names: string[] = deps.fs.readdirSync(deps.storageDir).map(String);
  return names.filter((name) => name.startsWith("unfinished-move-"));
}

/** What the earlier version wrote before it filled the drive. */
function note(deps: Deps, move: { id: string; driveKey: string; albumKey: Uint8Array }) {
  const line = `${move.driveKey} ${Buffer.from(move.albumKey).toString("hex")}`;
  deps.fs.writeFileSync(join(deps.storageDir, `unfinished-move-${move.id}`), line);
}

async function opens(deps: Deps) {
  const store = createPhotoStore(deps);
  await store.ready();
  await expect.poll(() => unfinished(deps), { timeout: 5_000 }).toEqual([]);
  const { folders } = await store.folders();
  const names = (await store.list()).map(({ name }) => name);
  await store.close();
  return { shareKey: folders[0]?.shareKey, names };
}

it("a drive the album does not use is deleted", async () => {
  const { deps, id, shareKey } = await closedAlbum();
  const albumKey = Buffer.alloc(32, 7);
  const target = await deps.drives.openOwn(`folder/${id}/m1`, { albumKey });
  await target.put("/photos/one.jpg", Buffer.from("copy"));
  note(deps, { id, driveKey: target.key, albumKey });
  expect(await opens(deps)).toEqual({ shareKey, names: ["one.jpg"] });
  expect(deps.node.replicas.get(target.key)?.files.size ?? 0).toBe(0);
});

it("the drive the album uses by now is kept, though the note is still there", async () => {
  const { deps, id, shareKey } = await closedAlbum();
  const albumKey = Buffer.from(albumKeyFor(deps, { driveKey: shareKey })!);
  note(deps, { id, driveKey: shareKey, albumKey });
  expect(await opens(deps)).toEqual({ shareKey, names: ["one.jpg"] });
  expect(deps.node.replicas.get(shareKey)?.files.has("/device.json")).toBe(true);
});
