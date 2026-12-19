/**
 * Reports: a member's report about a photo or a person reaches the Admin's
 * list, and only the Admin can list or dismiss them. Two real stores share a
 * fake hub, the same scene as photo-store.blocks.contract.test.ts.
 */
import { describe, expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import { createFakeHub, type FakeHub } from "./fakes/fake-world.ts";
import { type FakeStoreDeps, fakeStoreDeps, joinAsMember } from "./fakes/fake-store-deps.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

interface UntilOptions {
  ms?: number;
}

async function until(
  done: () => boolean | Promise<boolean>,
  options: UntilOptions = {},
): Promise<void> {
  const deadline = Date.now() + (options.ms ?? 3_000);
  while (!(await done()) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

interface BuildStoreOptions {
  hub: FakeHub;
  deps?: Partial<FakeStoreDeps>;
}

function buildStore(name: string, options: BuildStoreOptions) {
  const full = fakeStoreDeps({ hub: options.hub, deviceName: name, ...options.deps });
  return { store: createPhotoStore(full), deps: full };
}

function identityOf(store: { debugState(): unknown }): string {
  return (store.debugState() as { identityDrive: string }).identityDrive;
}

/** Anna (Admin) and Ben (a Collaborator on "Trip"). */
async function scene() {
  const hub = createFakeHub();
  const anna = buildStore("Anna", { hub });
  const ben = buildStore("Ben", { hub });
  await anna.store.ready();
  await ben.store.ready();
  const created = await anna.store.createFolder("Trip");
  const folder = created[1]?.folder;
  if (!folder) throw new Error("createFolder returned no folder");
  await joinAsMember(anna.store, folder.id, ben.store, folder.shareKey);
  await until(async () => {
    const members = (await anna.store.status()).members;
    return members.length === 2 && members.every((m: { identity?: string }) => m.identity);
  });
  async function close(): Promise<void> {
    await anna.store.close();
    await ben.store.close();
  }
  return {
    hub,
    anna,
    ben,
    folderId: folder.id,
    shareKey: folder.shareKey,
    benId: identityOf(ben.store),
    close,
  };
}

type Scene = Awaited<ReturnType<typeof scene>>;

/** Ben's own id for the shared album (ids differ per phone). */
async function benFolderIdOf(s: Scene): Promise<string> {
  let id = "";
  await until(async () => {
    const folders = (await s.ben.store.folders()).folders;
    id = folders.find((f) => f.shareKey === s.shareKey)?.id ?? "";
    return id !== "";
  });
  return id;
}

/** Ben adds a photo to the shared album; returns its id once Anna lists it. */
async function benAddsPhoto(s: Scene, name: string): Promise<string> {
  const benFolderId = await benFolderIdOf(s);
  const [err, photo] = await s.ben.store.addBytes(name, PNG, benFolderId);
  expect(err).toBeNull();
  if (!photo) throw new Error("Ben could not add the photo");
  await until(async () => (await s.anna.store.list()).map((p) => p.id).includes(photo.id));
  return photo.id;
}

async function annaFlagIds(s: Scene): Promise<string[]> {
  const [err, out] = await s.anna.store.flags({ folderId: s.folderId });
  expect(err).toBeNull();
  return (out?.flags ?? []).map((f) => f.id);
}

describe("a member's report", () => {
  it("about a photo reaches the Admin's list, then goes after dismiss", async () => {
    const s = await scene();
    const photoId = await benAddsPhoto(s, "ben.png");
    const [err, report] = await s.ben.store.report({
      folderId: await benFolderIdOf(s),
      about: { driveKey: s.benId, photoId },
      reason: "other",
      note: "Not for this album",
    });
    expect(err).toBeNull();
    if (!report) throw new Error("report returned no id");
    await until(async () => (await annaFlagIds(s)).includes(report.id));
    const [, listed] = await s.anna.store.flags({ folderId: s.folderId });
    const flag = listed?.flags.find((f) => f.id === report.id);
    expect(flag?.about.photoId).toBe(photoId);
    expect(flag?.note).toBe("Not for this album");

    const [dismissErr, dismissed] = await s.anna.store.dismissFlag({
      folderId: s.folderId,
      id: report.id,
    });
    expect(dismissErr).toBeNull();
    expect(dismissed?.ok).toBe(true);
    expect(await annaFlagIds(s)).not.toContain(report.id);
    await s.close();
  });

  it("about a person (no photo) reaches the Admin's list", async () => {
    const s = await scene();
    const [err, report] = await s.ben.store.report({
      folderId: await benFolderIdOf(s),
      about: { driveKey: s.benId },
      reason: "other",
    });
    expect(err).toBeNull();
    if (!report) throw new Error("report returned no id");
    await until(async () => (await annaFlagIds(s)).includes(report.id));
    expect(await annaFlagIds(s)).toContain(report.id);
    await s.close();
  });

  it("is refused for a member: only the Admin lists or dismisses", async () => {
    const s = await scene();
    const benFolderId = await benFolderIdOf(s);
    const [listErr] = await s.ben.store.flags({ folderId: benFolderId });
    expect(listErr?.code).toBe("justus.photos/not-creator");
    const [dismissErr] = await s.ben.store.dismissFlag({ folderId: benFolderId, id: "x" });
    expect(dismissErr?.code).toBe("justus.photos/not-creator");
    await s.close();
  });
});
