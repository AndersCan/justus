/**
 * An album shares a display copy and a thumbnail the adding device made; the
 * original never leaves that device. Members fetch each copy only when it is
 * shown: listing an album downloads nothing.
 */
import { describe, it, expect } from "vite-plus/test";
import { join } from "node:path";
import { createPhotoStore, PhotoError } from "../src/photo-store.ts";
import { readTakenAt } from "../../../packages/core/src/photos/exif-date.ts";
import { FakeLoopbackServer, fakeStoreDeps } from "./fakes/fake-store-deps.ts";

function buildStore() {
  const server = new FakeLoopbackServer();
  const deps = fakeStoreDeps({ server });
  const store = createPhotoStore(deps);
  return { store, deps, server };
}

async function activeCreator(store: ReturnType<typeof createPhotoStore>) {
  await store.ready();
  const created = await store.createFolder("Trip");
  expect(created[0]).toBeNull();
  const folderId = (created[1] as { folder: { id: string } }).folder.id;
  await store.setActive(folderId);
  return folderId;
}

/** Stage files the way a native host does: original + its two copies. */
interface StageOptions {
  tag: string;
  original?: number[];
}

function stage(deps: ReturnType<typeof fakeStoreDeps>, options: StageOptions) {
  const { tag } = options;
  const original = options.original ?? [1, 2, 3, tag.length];
  const files = {
    original: join(deps.cacheDir, `${tag}-original.heic`),
    display: join(deps.cacheDir, `${tag}-display.jpg`),
    thumb: join(deps.cacheDir, `${tag}-thumb.jpg`),
  };
  deps.fs.writeFileSync(files.original, new Uint8Array(original));
  deps.fs.writeFileSync(files.display, new Uint8Array([10, 11, 12, 13, 14, 15]));
  deps.fs.writeFileSync(files.thumb, new Uint8Array([20, 21]));
  return files;
}

describe("shared copies", () => {
  it("stores the display copy and thumbnail, never the original", async () => {
    const { store, deps, server } = buildStore();
    await activeCreator(store);
    const staged = stage(deps, { tag: "a" });
    const [error, photo] = await store.add(staged.display, "IMG_0001.HEIC", undefined, {
      thumb: staged.thumb,
      original: staged.original,
      takenAt: "2026-07-01T12:30:00+02:00",
    });
    expect(error).toBeNull();
    expect(photo!.name).toBe("IMG_0001.HEIC");
    expect(photo!.mime).toBe("image/jpeg");
    expect(photo!.size).toBe(6);
    expect(photo!.takenAt).toBe("2026-07-01T12:30:00+02:00");
    expect(photo!.thumbUrl).toBeDefined();

    const display = await server.getForTest(new URL(photo!.url).pathname);
    expect([...display.body]).toEqual([10, 11, 12, 13, 14, 15]);
    expect(display.headers["Content-Type"]).toBe("image/jpeg");
    const thumb = await server.getForTest(new URL(photo!.thumbUrl!).pathname);
    expect([...thumb.body]).toEqual([20, 21]);

    // The host's staging files are spent once the album holds the photo.
    expect(
      deps.fs.existsSync(staged.original) ||
        deps.fs.existsSync(staged.display) ||
        deps.fs.existsSync(staged.thumb),
    ).toBe(false);
    await store.close();
  });

  it("writes the date taken into the stored display copy", async () => {
    const { store, deps, server } = buildStore();
    await activeCreator(store);
    const staged = stage(deps, { tag: "dated" });
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 1, 2, 3]);
    deps.fs.writeFileSync(staged.display, jpeg);
    const [error, photo] = await store.add(staged.display, "IMG_0002.JPG", undefined, {
      thumb: staged.thumb,
      original: staged.original,
      takenAt: "2026-07-01T12:30:00+02:00",
    });
    expect(error).toBeNull();
    if (!photo) throw new Error("add returned no photo");

    const display = await server.getForTest(new URL(photo.url).pathname);
    expect(readTakenAt(display.body)).toBe("2026-07-01T12:30:00+02:00");
    expect(photo.size).toBe(display.body.length);
    expect(photo.size).toBeGreaterThan(jpeg.length);
    await store.close();
  });

  it("stores a copy without a date byte-identical to the staged file", async () => {
    const { store, deps, server } = buildStore();
    await activeCreator(store);
    const staged = stage(deps, { tag: "undated" });
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 1, 2, 3]);
    deps.fs.writeFileSync(staged.display, jpeg);
    const [error, photo] = await store.add(staged.display, "IMG_0003.JPG", undefined, {
      thumb: staged.thumb,
      original: staged.original,
    });
    expect(error).toBeNull();
    if (!photo) throw new Error("add returned no photo");

    const display = await server.getForTest(new URL(photo.url).pathname);
    expect([...display.body]).toEqual([...jpeg]);
    expect(photo.size).toBe(jpeg.length);
    await store.close();
  });

  it("lists the thumbnail for every photo", async () => {
    const { store, deps } = buildStore();
    await activeCreator(store);
    const staged = stage(deps, { tag: "b" });
    const [, added] = await store.add(staged.display, "b.jpg", undefined, {
      thumb: staged.thumb,
      original: staged.original,
    });
    const [listed] = await store.list();
    expect(listed!.thumbUrl).toBe(added!.thumbUrl);
    expect(listed!.url).toBe(added!.url);
    await store.close();
  });

  it("dedupes on the original, though each encode of it differs", async () => {
    const { store, deps } = buildStore();
    await activeCreator(store);
    const first = stage(deps, { tag: "c", original: [7, 7, 7] });
    const [, a] = await store.add(first.display, "c.heic", undefined, {
      thumb: first.thumb,
      original: first.original,
    });
    const again = stage(deps, { tag: "d", original: [7, 7, 7] });
    deps.fs.writeFileSync(again.display, new Uint8Array([99]));
    const [, b] = await store.add(again.display, "c.heic", undefined, {
      thumb: again.thumb,
      original: again.original,
    });
    expect(b!.id).toBe(a!.id);
    expect(await store.list()).toHaveLength(1);
    await store.close();
  });

  it("takes the original's hash from a Web layer that kept the original", async () => {
    const { store, deps } = buildStore();
    await activeCreator(store);
    const sha256 = "ab".repeat(32);
    const one = stage(deps, { tag: "e" });
    const [, a] = await store.add(one.display, "e.jpg", undefined, { thumb: one.thumb, sha256 });
    expect(a!.sha256).toBeUndefined(); // only listed photos surface it
    const two = stage(deps, { tag: "f" });
    deps.fs.writeFileSync(two.display, new Uint8Array([42]));
    const [, b] = await store.add(two.display, "e.jpg", undefined, { thumb: two.thumb, sha256 });
    expect(b!.id).toBe(a!.id);
    await store.close();
  });

  it("refuses a copy in a format not every member can show", async () => {
    const { store, deps } = buildStore();
    await activeCreator(store);
    const display = join(deps.cacheDir, "x.heic");
    const thumb = join(deps.cacheDir, "x-thumb.jpg");
    deps.fs.writeFileSync(display, new Uint8Array([1]));
    deps.fs.writeFileSync(thumb, new Uint8Array([2]));
    const [error] = await store.add(display, "x.heic", undefined, { thumb });
    expect(error?.code).toBe(PhotoError.UNSUPPORTED_FORMAT);
    // A failed add keeps the staged files, so Retry can use them.
    expect(deps.fs.existsSync(display)).toBe(true);
    await store.close();
  });

  it("contains the thumbnail and original paths like the display copy", async () => {
    const { store, deps } = buildStore();
    await activeCreator(store);
    const staged = stage(deps, { tag: "g" });
    const [error] = await store.add(staged.display, "g.jpg", undefined, {
      thumb: staged.thumb,
      original: "/etc/passwd",
    });
    expect(error?.code).toBe(PhotoError.FORBIDDEN);
    await store.close();
  });

  it("removes the thumbnail with the photo", async () => {
    const { store, deps, server } = buildStore();
    await activeCreator(store);
    const staged = stage(deps, { tag: "h" });
    const [, photo] = await store.add(staged.display, "h.jpg", undefined, {
      thumb: staged.thumb,
      original: staged.original,
    });
    const [error] = await store.remove(photo!.id);
    expect(error).toBeNull();
    expect(await store.list()).toHaveLength(0);
    // The thumb's route is still registered, but its bytes are gone.
    const thumb = await server.getForTest(new URL(photo!.thumbUrl!).pathname);
    expect(thumb.status).not.toBe(200);
    await store.close();
  });
});

describe("loading on demand", () => {
  it("listing an album spools nothing; loading a photo spools only it", async () => {
    const { store, deps, server } = buildStore();
    const folderId = await activeCreator(store);
    await store.addBytes("one.jpg", new Uint8Array([1, 1]));
    await store.addBytes("two.jpg", new Uint8Array([2, 2]));
    const spoolDir = join(deps.cacheDir, "photos", folderId);

    const photos = await store.list();
    expect(photos).toHaveLength(2);
    await store.status();
    expect(deps.fs.existsSync(spoolDir)).toBe(false);

    const loaded = await server.getForTest(new URL(photos[0]!.url).pathname);
    expect(loaded.status).toBe(200);
    expect(deps.fs.readdirSync(spoolDir)).toHaveLength(1);
    await store.close();
  });
});
