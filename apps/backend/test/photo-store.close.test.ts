/**
 * Regression test for issue #101: `close()` tore down update watchers and the
 * swarm/corestore but never unmounted the loopback routes or removed the
 * per-folder spool directories — so a shutdown leaked mounts and stale cache.
 *
 * The fix routes each runtime through `unmountRuntime` (which already unmounts
 * routes and `rm -rf`s the spool dir). This test asserts that after `close()`
 * no loopback routes remain mounted and the spool dir is gone.
 */
import { describe, it, expect } from "vite-plus/test";
import { join } from "node:path";
import { createPhotoStore } from "../src/photo-store.ts";
import { createFakeFiles } from "./fakes/fake-files.ts";
import { FakeLoopbackServer, fakeStoreDeps } from "./fakes/fake-store-deps.ts";

describe("#101 close() must unmount routes and remove spool dirs", () => {
  it("leaves no loopback mounts or spool dirs after shutdown", async () => {
    const files = createFakeFiles();
    const storageDir = files.mkdtempSync("/justus-101-");
    const cacheDir = join(storageDir, "cache");
    files.mkdirSync(cacheDir, { recursive: true });
    const server = new FakeLoopbackServer();

    const store = createPhotoStore(
      fakeStoreDeps({ storageDir, cacheDir, server, seedOnEmpty: false, fs: files }),
    );
    await store.ready();

    const created = await store.createFolder("Holidays");
    expect(created[0]).toBeNull();
    const folderId = created[1]!.folder.id;

    // Add a photo, pull the gallery and load it, so a loopback route serves it
    // and the spool dir is populated.
    const add = await store.addBytes("beach.jpg", new Uint8Array([1, 2, 3, 4]));
    expect(add[0]).toBeNull();
    const [photo] = await store.list();
    const route = new URL(photo!.url).pathname;
    expect((await server.getForTest(route)).status).toBe(200);

    // Sanity: something is actually served + spooled before we shut down.
    const spoolDir = join(cacheDir, "photos", folderId);
    expect(files.existsSync(spoolDir)).toBe(true);

    await store.close();

    // The bug: routes and spool dirs survived close().
    expect((await server.getForTest(route)).status).toBe(404);
    expect(files.existsSync(spoolDir)).toBe(false);
  });
});
