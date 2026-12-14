/**
 * Regression tests for issues #93/#97: `add(path)` used to read any filesystem
 * path with no containment check, so a caller could name e.g. /etc/passwd and
 * have its contents mounted on the loopback server (disclosure to the web
 * client) and replicated to peers. Import paths must resolve inside an allowed
 * root (`cacheDir`, where the native picker copies selections) and must not
 * escape it via `..` segments or symlinks.
 */
import { describe, it, expect } from "vite-plus/test";
import { join } from "node:path";
import { createPhotoStore, PhotoError } from "../src/photo-store.ts";
import { createFakeFiles, type FakeFiles } from "./fakes/fake-files.ts";
import { FakeLoopbackServer, fakeStoreDeps } from "./fakes/fake-store-deps.ts";

function buildStore(files: FakeFiles = createFakeFiles()) {
  const deps = fakeStoreDeps({ server: new FakeLoopbackServer(), storageDir: "/phone", fs: files });
  const store = createPhotoStore(deps);
  return { store, deps, files };
}

async function activeCreator(store: ReturnType<typeof createPhotoStore>) {
  await store.ready();
  const created = await store.createFolder("Pics");
  expect(created[0]).toBeNull();
  const folderId = (created[1] as { folder: { id: string } }).folder.id;
  await store.setActive(folderId);
  return folderId;
}

describe("#93/#97 add(path) must contain imports to allowed roots", () => {
  it("accepts a file inside cacheDir (the native picker's root)", async () => {
    const { store, deps, files } = buildStore();
    await activeCreator(store);
    const legit = join(deps.cacheDir, "photo.jpg");
    files.writeFileSync(legit, new Uint8Array([1, 2, 3, 4]));
    const res = await store.add(legit);
    expect(res[0]).toBeNull();
    await store.close();
  });

  it("rejects an absolute path outside the allowed root", async () => {
    const { store } = buildStore();
    await activeCreator(store);
    const res = await store.add("/etc/passwd");
    expect(res[0]?.code).toBe(PhotoError.FORBIDDEN);
    await store.close();
  });

  it("rejects `..` traversal out of the allowed root", async () => {
    const { store, deps, files } = buildStore();
    await activeCreator(store);
    // Plant a real file one level ABOVE cacheDir, then escape via `..`.
    const secret = join(deps.cacheDir, "..", "secret.txt");
    files.writeFileSync(secret, new Uint8Array([9, 9, 9]));
    const escaped = join(deps.cacheDir, "..", "secret.txt");
    const res = await store.add(escaped);
    expect(res[0]?.code).toBe(PhotoError.FORBIDDEN);
    await store.close();
  });

  it("rejects a symlink that points outside the allowed root", async () => {
    const { store, deps, files } = buildStore();
    await activeCreator(store);
    const link = join(deps.cacheDir, "escape");
    /**
     * Symlink inside the root but pointing at /etc: the walk must resolve it
     * to the target and reject before any bytes are read.
     */
    files.mkdirSync("/etc");
    files.symlinkSync("/etc", link);
    expect(files.existsSync(link)).toBe(true);
    const res = await store.add(join(link, "passwd"));
    expect(res[0]?.code).toBe(PhotoError.FORBIDDEN);
    await store.close();
  });

  it("rejects a symlink chain whose first hop stays inside the root", async () => {
    const { store, deps, files } = buildStore();
    await activeCreator(store);
    const outside = join(deps.cacheDir, "..", "outside.jpg");
    files.writeFileSync(outside, new Uint8Array([7, 7, 7]));
    // a -> b (inside the root), b -> outside.jpg: checking only the first hop
    // passes, and the read then follows the whole chain out of the root.
    files.symlinkSync(outside, join(deps.cacheDir, "b"));
    files.symlinkSync(join(deps.cacheDir, "b"), join(deps.cacheDir, "a"));
    const res = await store.add(join(deps.cacheDir, "a"));
    expect(res[0]?.code).toBe(PhotoError.FORBIDDEN);
    await store.close();
  });

  it("rejects a link into the root whose target passes through an escaping link", async () => {
    const { store, deps, files } = buildStore();
    await activeCreator(store);
    files.mkdirSync(join(deps.cacheDir, "..", "elsewhere"), { recursive: true });
    files.writeFileSync(join(deps.cacheDir, "..", "elsewhere", "x.jpg"), new Uint8Array([7]));
    // dir -> ../elsewhere (escapes); a -> dir/x.jpg (target string is inside).
    files.symlinkSync(join(deps.cacheDir, "..", "elsewhere"), join(deps.cacheDir, "dir"));
    files.symlinkSync(join(deps.cacheDir, "dir", "x.jpg"), join(deps.cacheDir, "a"));
    const res = await store.add(join(deps.cacheDir, "a"));
    expect(res[0]?.code).toBe(PhotoError.FORBIDDEN);
    await store.close();
  });

  it("accepts an import root reached through a symlinked ancestor (issue #129)", async () => {
    // macOS layout: /tmp -> /private/tmp, /var -> /private/var. The previous
    // walk started at `/` and flagged the symlinked ancestor, refusing legit
    // imports. Simulate it: a symlink (symAncestor -> realRoot) whose child is
    // the configured import root.
    const files = createFakeFiles();
    const realRoot = files.mkdtempSync("/justus-real-");
    const randomSuffix = Math.random().toString(36).slice(2);
    const symAncestor = `/justus-sym-${Date.now()}-${randomSuffix}`;
    files.symlinkSync(realRoot, symAncestor);
    const importRoot = join(symAncestor, "imports");
    files.mkdirSync(importRoot, { recursive: true });
    const deps = fakeStoreDeps({
      server: new FakeLoopbackServer(),
      storageDir: realRoot,
      cacheDir: importRoot,
      importRoots: [importRoot],
      fs: files,
    });
    const store = createPhotoStore(deps);
    await activeCreator(store);
    const legit = join(importRoot, "photo.jpg");
    files.writeFileSync(legit, new Uint8Array([1, 2, 3, 4]));
    const res = await store.add(legit);
    expect(res[0]).toBeNull();
    await store.close();
  });
});
