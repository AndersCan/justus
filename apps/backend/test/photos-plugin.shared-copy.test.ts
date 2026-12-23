/**
 * The `add` message takes a native host's staged file. A still picture that
 * arrives without its shareable copy is refused, and the staged file removed.
 */
import { describe, it, expect } from "vite-plus/test";
import { join } from "node:path";
import { createPhotoStore, PhotoError } from "../src/photo-store.ts";
import { createPhotosPlugin } from "../src/photos-plugin.ts";
import { FakeLoopbackServer, fakeStoreDeps } from "./fakes/fake-store-deps.ts";

function buildPlugin() {
  const deps = fakeStoreDeps({ server: new FakeLoopbackServer() });
  const store = createPhotoStore(deps);
  const bare = createPhotosPlugin({ store }).runtimes!.bare!;
  return { store, deps, add: bare.invoke! };
}

describe("photos.add with a staged file", () => {
  it("refuses a still picture without its copy and removes the staged file", async () => {
    const { store, deps, add } = buildPlugin();
    await store.ready();
    const created = await store.createFolder("Trip");
    const folderId = (created[1] as { folder: { id: string } }).folder.id;
    await store.setActive(folderId);
    const raw = join(deps.cacheDir, "raw.jpg");
    deps.fs.writeFileSync(raw, new Uint8Array([1, 2, 3]));

    const [error] = (await add(
      "photos.add",
      { path: raw, name: "raw.jpg" },
      { runtime: "bare", payload: new Uint8Array() },
    )) as [{ code?: string } | null, unknown];
    expect(error?.code).toBe(PhotoError.UNSUPPORTED_FORMAT);
    expect(deps.fs.existsSync(raw)).toBe(false);
    expect(await store.list()).toHaveLength(0);
    await store.close();
  });
});
