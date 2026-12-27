import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { jpeg, segment } from "../../../packages/core/src/photos/inspect/testing-photo.ts";
import { PhotoError } from "../src/photo-error.ts";
import { createPhotoStore, type PhotoStoreDeps } from "../src/photo-store.ts";
import { albumKeyIn } from "./p2p-scenarios.ts";
import { fakeStoreDeps } from "./fakes/fake-store-deps.ts";

const BYTES = Buffer.from(
  jpeg({ width: 400, height: 300, extra: [segment(0xef, new Uint8Array(20_000))] }),
);

async function phoneWithAlbum(overrides: Partial<PhotoStoreDeps> = {}) {
  const changes: string[] = [];
  const deps = fakeStoreDeps({ onChanged: ({ cause }) => changes.push(cause), ...overrides });
  const store = createPhotoStore(deps);
  await store.ready();
  const [failed, made] = await store.createFolder("Trip", { kind: "originals" });
  if (failed) throw failed;
  const { id: folderId } = made.folder;
  return { deps, store, folderId };
}

type Phone = Awaited<ReturnType<typeof phoneWithAlbum>>;

async function addTo({ deps, store, folderId }: Phone) {
  const folder = join(deps.cacheDir, "imports", "originals");
  deps.fs.mkdirSync(folder, { recursive: true });
  const path = join(folder, "beach.jpg");
  deps.fs.writeFileSync(path, BYTES);
  const [failed, added] = await store.addOriginal({ path, folderId });
  if (failed) throw failed;
  return added.photo;
}

async function storageOf({ store }: Phone) {
  const [failed, report] = await store.storage();
  if (failed) throw failed;
  return report;
}

async function noteOf({ deps }: Phone, photo: { id: string; member: { key: string } }) {
  const driveKey = photo.member.key;
  const saved = String(deps.fs.readFileSync(join(deps.storageDir, "justus.json"), "utf8"));
  const albumKey = albumKeyIn(saved, { driveKey });
  const [failed, drive] = await deps.drives.open(driveKey, { timeoutMs: 1_000, albumKey });
  if (failed) throw failed;
  return drive.readSmall(`/held/${photo.id}`, 100);
}

describe("clearing the originals of an album", () => {
  it("marks a photo that nobody else has, and keeps it", async () => {
    const phone = await phoneWithAlbum();
    const { id } = await addTo(phone);
    const { store, folderId } = phone;
    expect(await store.list()).toMatchObject([{ id, mark: "onlyHere", holders: { here: true } }]);

    const [failed, result] = await store.clearSpace({ folderId, ids: [id] });
    expect(failed).toBeNull();
    expect(result).toEqual({
      cleared: 0,
      freedBytes: 0,
      kept: [{ why: "nobodyConfirmed", count: 1 }],
    });
    expect(await store.list()).toMatchObject([{ id, mark: "onlyHere", holders: { here: true } }]);
    await store.close();
  });

  it("tells how far a clear is, also when it kept everything", async () => {
    const told: { done: number; total: number }[] = [];
    const phone = await phoneWithAlbum({
      onClearing: ({ done, total }) => told.push({ done, total }),
    });
    const { id } = await addTo(phone);
    const { store, folderId } = phone;
    await store.clearSpace({ folderId, ids: [id] });
    expect(told).toEqual([
      { done: 0, total: 1 },
      { done: 1, total: 1 },
    ]);
    await store.close();
  });

  it("refuses an album of smaller copies and one that is not here", async () => {
    const { store } = await phoneWithAlbum();
    const [, copies] = await store.createFolder("Copies");
    const [refused] = await store.clearSpace({ folderId: copies?.folder.id ?? "" });
    expect(refused?.code).toBe(PhotoError.FORBIDDEN);
    const [unknown] = await store.clearSpace({ folderId: "none" });
    expect(unknown?.code).toBe(PhotoError.NO_ACTIVE_FOLDER);
    await store.close();
  });

  it("clears and adds nothing until Justus was reopened when the store takes no writes", async () => {
    const phone = await phoneWithAlbum();
    await addTo(phone);
    const { store, folderId, deps } = phone;
    deps.drives.isLocked = () => Promise.resolve(true);
    const [refused] = await store.clearSpace({ folderId });
    expect(refused?.code).toBe(PhotoError.STORE_LOCKED);
    const [notCopied] = await store.addBytes("a.jpg", BYTES, folderId);
    expect(notCopied?.code).toBe(PhotoError.STORE_LOCKED);
    expect(await storageOf(phone)).toMatchObject({ needsRestart: true });
    await store.close();
  });

  it("counts what each album takes, with who else has its originals", async () => {
    const phone = await phoneWithAlbum();
    await addTo(phone);
    const report = await storageOf(phone);
    expect(report.albums).toMatchObject([
      { folderId: phone.folderId, name: "Trip", kind: "originals", isArchived: false },
    ]);
    const [album] = report.albums;
    expect(album?.bytes).toBeGreaterThanOrEqual(BYTES.length);
    expect(album?.marks).toMatchObject({
      onlyHere: { count: 1, bytes: BYTES.length },
      elsewhere: { count: 0 },
    });
    expect(report.totalBytes).toBeGreaterThan(0);
    await phone.store.close();
  });

  it("takes the note of an own photo away when it is deleted", async () => {
    const phone = await phoneWithAlbum();
    const photo = await addTo(phone);
    expect(await noteOf(phone, photo)).toBeDefined();
    const [failed] = await phone.store.remove(photo.id, phone.folderId);
    expect(failed).toBeNull();
    expect(await noteOf(phone, photo)).toBeUndefined();
    await phone.store.close();
  });
});
