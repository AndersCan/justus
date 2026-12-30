/**
 * What a start of the app makes of a `justus.json` that is cut short, empty, unreadable or gone, and
 * what is left when the app is ended in the middle of a save. A real folder, the store on fake drives.
 */
import nodeFs from "node:fs";
import path, { join } from "node:path";
import { expect, test, vi } from "vite-plus/test";
import { createBlocksStore } from "../src/blocks-store.ts";
import { createFriendsStore } from "../src/friends-store.ts";
import { PhotoError } from "../src/photo-error.ts";
import { createPhotoStore, type PhotoStore } from "../src/photo-store.ts";
import type { Files } from "../src/ports/files.ts";
import { fakeStoreDeps, restarted, type FakeStoreDeps } from "./fakes/fake-store-deps.ts";
import { makeTmpDir } from "./tmp-dirs.ts";

const realFiles = nodeFs as unknown as Files;

const fileOf = (deps: FakeStoreDeps) => join(deps.storageDir, "justus.json");
const copyOf = (deps: FakeStoreDeps) => `${fileOf(deps)}.last`;
const read = (file: string) => nodeFs.readFileSync(file, "utf8");
const namesIn = (deps: FakeStoreDeps) => nodeFs.readdirSync(deps.storageDir).toSorted();

/** What was put aside. */
function damagedIn(deps: FakeStoreDeps): string[] {
  const names = namesIn(deps).filter((name) => name.startsWith("justus.json.damaged-"));
  return names.map((name) => read(join(deps.storageDir, name)));
}

async function albumsOf(store: PhotoStore): Promise<string[]> {
  const { folders } = await store.folders();
  return folders.map(({ name }) => name).toSorted();
}

async function started(deps: FakeStoreDeps): Promise<PhotoStore> {
  const store = createPhotoStore(deps);
  await store.ready();
  return store;
}

/** A phone with the album "Trip" on disk, and Justus closed. */
async function phoneWithTrip(): Promise<FakeStoreDeps> {
  const deps = fakeStoreDeps({ fs: realFiles, storageDir: makeTmpDir("justus-saved-") });
  const store = await started(deps);
  const [error] = await store.createFolder("Trip");
  expect(error).toBeNull();
  await store.close();
  return deps;
}

/** Starts Justus, and gives what it shows. */
async function startOnce(deps: FakeStoreDeps) {
  const store = await started(restarted(deps));
  const albums = await albumsOf(store);
  const { savedDamage } = await store.status();
  await store.createFolder("Next");
  await store.close();
  return { albums, savedDamage };
}

const DAMAGES: { name: string; damage: (whole: string) => string }[] = [
  { name: "cut short", damage: (whole) => whole.slice(0, -20) },
  { name: "empty", damage: () => "" },
  { name: "not JSON", damage: () => "\0\0\0\0" },
  { name: "a list", damage: () => "[]" },
  { name: "without albums", damage: () => "{}" },
];

test.each(DAMAGES)(
  "$name: the last good copy is used, the damaged file stays, and the person hears it once",
  async ({ damage }) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = await phoneWithTrip();
    const damaged = damage(read(fileOf(deps)));
    nodeFs.writeFileSync(fileOf(deps), damaged);
    expect(await startOnce(deps)).toEqual({ albums: ["Trip"], savedDamage: "restored" });
    expect(damagedIn(deps)).toEqual([damaged]);
    expect(logged.mock.calls.flat().join("\n")).toMatch(/justus\.json .*using the last good copy/);
    expect(await startOnce(deps)).toEqual({ albums: ["Next", "Trip"], savedDamage: undefined });
  },
);

test.each(DAMAGES)(
  "$name and no good copy: the start is empty, says so, and the damaged file stays",
  async ({ damage }) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = await phoneWithTrip();
    const damaged = damage(read(fileOf(deps)));
    nodeFs.writeFileSync(fileOf(deps), damaged);
    nodeFs.rmSync(copyOf(deps));
    expect(await startOnce(deps)).toEqual({ albums: [], savedDamage: "lost" });
    expect(damagedIn(deps)).toEqual([damaged]);
  },
);

test("a damaged list of blocked people is told, like damaged albums", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const deps = await phoneWithTrip();
  const { storageDir: dir } = deps;
  function open() {
    return createBlocksStore({ dir, files: realFiles, paths: path });
  }
  async function damageAtStart() {
    const { savedDamage } = await startOnce({ ...deps, blocksDamage: open().damage });
    return savedDamage;
  }
  await open().add("a".repeat(64), "Mallory");
  expect(await damageAtStart()).toBeUndefined();
  nodeFs.truncateSync(join(dir, "blocked.json"), 20);
  expect(await damageAtStart()).toBe("restored");
  nodeFs.rmSync(join(dir, "blocked.json.last"));
  expect(await damageAtStart()).toBe("lost");
});

test.each(["devices.json", "new-phones.json"])(
  "%s damaged can let somebody back in, so the person hears it",
  async (name) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = await phoneWithTrip();
    nodeFs.writeFileSync(join(deps.storageDir, name), "{");
    expect((await startOnce(deps)).savedDamage).toBe("lost");
  },
);

test.each(["devices.json", "new-phones.json", "friends.json"])(
  "%s that cannot be read is told before anything is saved again",
  async (name) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const deps = await phoneWithTrip();
    const { storageDir: dir } = deps;
    nodeFs.writeFileSync(join(dir, name), "{}");
    const files = withReadErrors(Infinity, { name });
    const friends = createFriendsStore({ dir, files, paths: path });
    const shown = await startOnce({ ...deps, fs: files, friendsDamage: () => friends.damage() });
    expect(shown).toEqual({ albums: ["Trip"], savedDamage: "lost" });
    expect(nodeFs.readFileSync(join(dir, name), "utf8")).toBe("{}");
  },
);

test("the first start is empty, and nothing is said", async () => {
  const deps = fakeStoreDeps({ fs: realFiles, storageDir: makeTmpDir("justus-saved-") });
  expect(await startOnce(deps)).toEqual({ albums: [], savedDamage: undefined });
});

/** The disk gives an error for the file the first `times` times. */
function withReadErrors(times: number, { name = "justus.json" } = {}): Files {
  let left = times;
  return {
    ...realFiles,
    readFileSync: ((file: string, ...rest: ["utf8"]) => {
      if (String(file).endsWith(name) && left > 0) {
        left -= 1;
        throw Object.assign(new Error("EIO: i/o error, read"), { code: "EIO" });
      }
      return nodeFs.readFileSync(file, ...rest);
    }) as unknown as Files["readFileSync"],
  };
}

test("a read error that passes changes nothing", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const deps = await phoneWithTrip();
  const shown = await startOnce({ ...deps, fs: withReadErrors(1) });
  expect(shown).toEqual({ albums: ["Trip"], savedDamage: undefined });
  expect(damagedIn(deps)).toEqual([]);
});

test("a read error that stays: the last good copy is used, the unread file stays, and the person hears it once", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const deps = await phoneWithTrip();
  const unread = read(fileOf(deps));
  const shown = await startOnce({ ...deps, fs: withReadErrors(Infinity) });
  expect(shown).toEqual({ albums: ["Trip"], savedDamage: "restored" });
  expect(damagedIn(deps)).toEqual([unread]);
  expect(await startOnce(deps)).toEqual({ albums: ["Next", "Trip"], savedDamage: undefined });
});

test("a read error that stays and no good copy: Justus says so and writes nothing, and the next start has everything", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const deps = await phoneWithTrip();
  nodeFs.rmSync(copyOf(deps));
  const before = namesIn(deps).filter((name) => name !== "cache");
  const texts = before.map((name) => read(join(deps.storageDir, name)));
  const store = await started(restarted({ ...deps, fs: withReadErrors(Infinity) }));
  await expect(store.folders()).rejects.toThrow("Could not read the saved data.");
  await expect(store.status()).rejects.toThrow("Could not read the saved data.");
  const [refused] = await store.createFolder("Next");
  expect(refused?.code).toBe(PhotoError.SAVED_DATA_UNREADABLE);
  await store.close();
  const after = namesIn(deps).filter((name) => name !== "cache");
  expect(after).toEqual(before);
  expect(after.map((name) => read(join(deps.storageDir, name)))).toEqual(texts);
  expect(await startOnce(deps)).toEqual({ albums: ["Trip"], savedDamage: undefined });
});

test("the copy holds what the file holds, so an album key that went is in neither", async () => {
  const deps = await phoneWithTrip();
  const store = await started(restarted(deps));
  const [trip] = (await store.folders()).folders;
  expect((await store.deleteAlbum(trip?.id ?? ""))[0]).toBeNull();
  await store.close();
  expect(read(copyOf(deps))).toBe(read(fileOf(deps)));
});

const STEPS = ["mkdirSync", "writeFileSync", "openSync", "fsyncSync", "renameSync"] as const;

/** Ends the app just before step `last` of saving `justus.json`: a text it was writing is there by half, and no later step happens. */
function endingAt(last: number, deps: FakeStoreDeps) {
  let step = 0;
  const files: Record<string, unknown> = { ...realFiles };
  for (const name of STEPS) {
    const real = nodeFs[name] as (...args: unknown[]) => unknown;
    files[name] = (...args: unknown[]) => {
      const [target, text] = args;
      const isOther = typeof target === "string" && !target.startsWith(fileOf(deps));
      if (isOther && target !== deps.storageDir) return real(...args);
      step += 1;
      if (step < last) return real(...args);
      if (step === last && name === "writeFileSync") {
        nodeFs.writeFileSync(String(target), String(text).slice(0, String(text).length / 2));
      }
      throw new Error("ended");
    };
  }
  return { files: files as unknown as Files, isEnded: () => step >= last };
}

test.each([
  { name: "a whole file", prepare: () => {} },
  {
    name: "a damaged file with a good copy",
    prepare: (deps: FakeStoreDeps) => nodeFs.truncateSync(fileOf(deps), 40),
  },
])(
  "$name: ended at any step of a save, the next start has the albums",
  async ({ prepare }) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let last = 0;
    let isEnded = true;
    while (isEnded) {
      last += 1;
      const deps = await phoneWithTrip();
      prepare(deps);
      const ending = endingAt(last, deps);
      const store = createPhotoStore({ ...restarted(deps), fs: ending.files });
      await store.ready().catch(() => {});
      await store.createFolder("Next").catch(() => {});
      await store.close().catch(() => {});
      isEnded = ending.isEnded();
      const { albums } = await startOnce(deps);
      expect(albums, `ended at step ${last}`).toContain("Trip");
      if (!isEnded) expect(albums).toEqual(["Next", "Trip"]);
    }
    // The start and the new album save at least once each: a run that ended at no step proves nothing.
    expect(last).toBeGreaterThan(10);
  },
  60_000,
);
