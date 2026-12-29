import { createHash } from "node:crypto";
import { type InspectedPhoto, inspectPhoto } from "@justus/core";
import { describe, expect, it } from "vite-plus/test";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world.ts";
import { createFakeFiles } from "../../test/fakes/fake-files.ts";
import type { Drive, DriveWriter } from "../ports/drive-store.ts";
import {
  addOriginal,
  type AddOriginalDeps,
  isStagedOriginal,
  type ListedOriginal,
} from "./add-original.ts";
import type { ClearedList, ClearedRef } from "./cleared-list.ts";

const STAGING = "/cache/imports/originals";
const SHARED_IN = "/cache/shared-in";
const PICKED = `${STAGING}/pick.jpg`;
const THUMB = `${STAGING}/pick-thumb.jpg`;
const FILE = { path: PICKED, name: "Beach.HEIC", thumb: THUMB, takenAt: "2026-05-01T10:00:00" };
/** More than two pieces, each piece different. */
const BYTES = Uint8Array.from({ length: 150_000 }, (_, at) => (at * 7 + (at >> 16)) % 251);
const SHA256 = createHash("sha256").update(BYTES).digest("hex");
const MEGABYTE = 1024 * 1024;

type Format = "jpeg" | "heic" | "png" | "webp" | "other";

function accept(format: Format): InspectedPhoto {
  const facts = { v: 1, format, bytes: BYTES.length, hdr: "unknown" } as const;
  return { ok: true, facts, maybeMotion: false, codedPixels: 0 };
}

/** Its facts are fine: only a decoder would need too much memory. */
function hugePng(): InspectedPhoto {
  const size = { width: 10_000, height: 7_000 };
  const facts = { v: 1, format: "png", bytes: BYTES.length, ...size, hdr: "no" } as const;
  return { ok: true, facts, maybeMotion: false, codedPixels: 70_000_000 };
}

/** The list in memory, which logs each change. */
function fakeClearedList(refs: ClearedRef[] = []): ClearedList {
  const entries = new Map<string, ClearedRef>();
  const keyOf = (ref: ClearedRef) => `${ref.folderId}:${ref.driveKey}:${ref.id}`;
  for (const ref of refs) entries.set(keyOf(ref), ref);
  return {
    has: (ref) => entries.has(keyOf(ref)),
    add(added) {
      for (const ref of added) entries.set(keyOf(ref), ref);
    },
    remove: (ref) => void entries.delete(keyOf(ref)),
    owed: () => [...entries.values()],
    isCleanupOwed: () => false,
    setCleanupOwed: () => {},
  };
}

async function album(over: Partial<AddOriginalDeps> = {}) {
  const hub = createFakeHub();
  const drive = await createFakeDriveStore({ hub, node: addFakeNode(hub) }).openOwn("album");
  const fs = createFakeFiles();
  fs.mkdirSync(STAGING, { recursive: true });
  fs.writeFileSync(PICKED, BYTES);
  fs.writeFileSync(THUMB, "small");
  const deps: AddOriginalDeps = {
    folderId: "f1",
    drive,
    fs,
    stagingFolder: STAGING,
    sharedInFolder: SHARED_IN,
    cleared: fakeClearedList(),
    inspect: () => Promise.resolve(accept("jpeg")),
    hashFile: (path) =>
      Promise.resolve(createHash("sha256").update(fs.readFileSync(path)).digest("hex")),
    hashListed: () => Promise.resolve(SHA256),
    freeBytes: () => 1024 * MEGABYTE,
    listedAs: () => Promise.resolve([]),
    isHeldByConnected: () => Promise.resolve(false),
    fetchAgain: () => Promise.resolve(),
    deleteEntry: () => Promise.resolve(),
    newId: () => "p1",
    now: () => 50,
    log: () => {},
    ...over,
  };
  return { drive, fs, deps, staged: () => fs.readdirSync(STAGING) };
}

async function pathsOn(drive: Drive): Promise<string[]> {
  const paths: string[] = [];
  for await (const { path } of drive.list("/")) paths.push(path);
  return paths.toSorted();
}

describe("adding an original", () => {
  it("stores the picked bytes unchanged, with the grid picture, the facts and this phone's note", async () => {
    const { drive, deps, staged } = await album();
    const { facts } = accept("jpeg") as Extract<InspectedPhoto, { ok: true }>;
    expect(await addOriginal(FILE, deps)).toEqual({
      kind: "added",
      id: "p1",
      path: "/photos/p1.jpg",
      addedAt: 50,
      facts,
    });
    expect(await pathsOn(drive)).toEqual(["/held/p1", "/photos/p1.jpg", "/thumbs/p1.jpg"]);
    expect(Buffer.from((await drive.readBytes("/photos/p1.jpg")) ?? []).equals(BYTES)).toBe(true);
    for await (const entry of drive.list("/photos")) {
      expect(entry.metadata).toEqual({
        addedAt: 50,
        name: "Beach.HEIC",
        mime: "image/jpeg",
        sha256: SHA256,
        original: facts,
        thumb: true,
        takenAt: "2026-05-01T10:00:00",
      });
    }
    expect(staged()).toEqual([]);
  });

  it("writes the note last, once the whole photo is on the drive", async () => {
    const { drive, deps } = await album();
    const watched: Drive = Object.create(drive);
    let pathsBeforeNote: string[] = [];
    watched.put = async (path, ...rest) => {
      if (path.startsWith("/held/")) pathsBeforeNote = await pathsOn(drive);
      return drive.put(path, ...rest);
    };
    await addOriginal(FILE, { ...deps, drive: watched });
    expect(pathsBeforeNote).toEqual(["/photos/p1.jpg", "/thumbs/p1.jpg"]);
  });

  it("adds a photo without a grid picture or a date", async () => {
    const { drive, deps } = await album();
    await addOriginal({ path: PICKED, name: "Beach.HEIC" }, deps);
    expect(await pathsOn(drive)).toEqual(["/held/p1", "/photos/p1.jpg"]);
    for await (const { metadata } of drive.list("/photos")) {
      expect("thumb" in metadata || "takenAt" in metadata).toBe(false);
    }
  });

  it.each([
    ["jpeg", ".jpg"],
    ["heic", ".heic"],
    ["png", ".png"],
    ["webp", ".webp"],
    ["other", ".bin"],
  ] as const)("a %s file gets the extension %s, whatever it was called", async (format, ext) => {
    const { deps } = await album({ inspect: () => Promise.resolve(accept(format)) });
    expect(await addOriginal(FILE, deps)).toMatchObject({ path: `/photos/p1${ext}` });
  });
});

describe("a photo shared from another app", () => {
  async function share(batch: string) {
    const made = await album();
    const folder = `${SHARED_IN}/${batch}`;
    made.fs.mkdirSync(folder, { recursive: true });
    made.fs.writeFileSync(`${folder}/0.heic`, BYTES);
    made.fs.writeFileSync(`${folder}/copy-0-thumb.jpg`, "small");
    for (const name of ["copy-0.jpg", "1.video", "2.pdf", "3.jpg", "copy-3-thumb.jpg"]) {
      made.fs.writeFileSync(`${folder}/${name}`, BYTES);
    }
    const items = [
      { file: "0.heic", display: "copy-0.jpg", thumb: "copy-0-thumb.jpg" },
      { file: "1.video" },
      { file: "2.pdf" },
      { file: "3.jpg", thumb: "copy-3-thumb.jpg" },
    ];
    const list = { version: 1, id: batch, receivedAt: "2026-12-29T10:00:00Z", items };
    made.fs.writeFileSync(`${folder}/batch.json`, JSON.stringify(list));
    const file = { path: `${folder}/0.heic`, name: "a.heic", thumb: `${folder}/copy-0-thumb.jpg` };
    return { ...made, folder, file };
  }

  it("is stored byte for byte, and leaves the inbox", async () => {
    const { drive, fs, deps, folder, file } = await share("batch-1");
    expect(await addOriginal(file, deps)).toMatchObject({ kind: "added" });
    expect(Buffer.from((await drive.readBytes("/photos/p1.jpg")) ?? []).equals(BYTES)).toBe(true);
    expect(fs.readdirSync(folder)).not.toContain("0.heic");
    expect(fs.readdirSync(folder)).not.toContain("copy-0-thumb.jpg");
  });

  it.each([
    { what: "the list of the share", name: "batch.json" },
    { what: "a video, with the place it was taken", name: "1.video" },
    { what: "the copy to show", name: "copy-0.jpg" },
    { what: "a grid picture", name: "copy-0-thumb.jpg" },
    { what: "a file that is no photo", name: "2.pdf" },
    { what: "a file the share does not list", name: "4.jpg" },
    { what: "a photo with the grid picture of another", name: "0.heic", thumb: "copy-3-thumb.jpg" },
    { what: "a photo with another photo as its grid picture", name: "0.heic", thumb: "3.jpg" },
  ])("is no $what", async ({ name, thumb }) => {
    const { drive, fs, deps, folder } = await share("batch-1");
    fs.writeFileSync(`${folder}/4.jpg`, BYTES);
    const picture = thumb === undefined ? {} : { thumb: `${folder}/${thumb}` };
    const added = await addOriginal({ path: `${folder}/${name}`, name: "a", ...picture }, deps);
    expect(added).toEqual({ kind: "refused", why: "wrongFolder" });
    expect(await pathsOn(drive)).toEqual([]);
  });

  it("is refused from a share still being copied, deeper in a share, or beside the shares", async () => {
    const { drive, fs, deps, file } = await share(".tmp-batch-1");
    fs.mkdirSync(`${SHARED_IN}/batch-2/deep`, { recursive: true });
    const strays = [`${SHARED_IN}/loose.jpg`, `${SHARED_IN}/batch-2/deep/0.jpg`];
    for (const path of strays) fs.writeFileSync(path, BYTES);
    fs.symlinkSync(PICKED, `${SHARED_IN}/batch-2/link.jpg`);
    const items = [{ file: "link.jpg" }, { file: "deep/0.jpg" }];
    fs.writeFileSync(`${SHARED_IN}/batch-2/batch.json`, JSON.stringify({ version: 1, items }));
    for (const path of [file.path, ...strays, `${SHARED_IN}/batch-2/link.jpg`]) {
      const refused = { kind: "refused", why: "wrongFolder" };
      expect(await addOriginal({ path, name: "a" }, deps)).toEqual(refused);
    }
    expect(await pathsOn(drive)).toEqual([]);
  });
});

describe("a file in the wrong folder", () => {
  it("an original from anywhere else is refused, and stays where it is", async () => {
    const { drive, fs, deps } = await album();
    fs.writeFileSync("/cache/imports/copy.jpg", BYTES);
    fs.symlinkSync("/cache/imports/copy.jpg", `${STAGING}/link.jpg`);
    const paths = [
      "/cache/imports/copy.jpg",
      `${STAGING}/../copy.jpg`,
      `${STAGING}-2/copy.jpg`,
      `${STAGING}/link.jpg`,
    ];
    for (const path of paths) {
      expect(await addOriginal({ path, name: "a" }, deps)).toEqual({
        kind: "refused",
        why: "wrongFolder",
      });
    }
    expect(await addOriginal({ ...FILE, thumb: "/cache/imports/copy.jpg" }, deps)).toEqual({
      kind: "refused",
      why: "wrongFolder",
    });
    expect(await pathsOn(drive)).toEqual([]);
    expect(fs.existsSync("/cache/imports/copy.jpg")).toBe(true);
  });

  it("an add of smaller copies can tell a file from the folder for originals", () => {
    const options = { stagingFolder: STAGING };
    expect(isStagedOriginal(PICKED, options)).toBe(true);
    expect(isStagedOriginal("/cache/imports/pick.jpg", options)).toBe(false);
    expect(isStagedOriginal(STAGING, options)).toBe(false);
  });
});

describe("a photo that is not added", () => {
  const refusals: [string, InspectedPhoto, string][] = [
    ["broken", { ok: false, why: "broken" }, "notAPhoto"],
    ["animated", { ok: false, why: "animated" }, "notAPhoto"],
    ["over the size limit", { ok: false, why: "file-too-large" }, "tooLarge"],
    ["of too many pixels", { ok: false, why: "too-many-pixels" }, "tooLarge"],
    ["of too many pixels for a decoder", hugePng(), "tooLarge"],
    ["not readable just now", { ok: false, why: "unreadable" }, "writeFailed"],
  ];
  it.each(refusals)("%s: nothing is stored, and the file stays for a retry", async (...row) => {
    const [, inspected, why] = row;
    const { drive, deps, staged } = await album({ inspect: () => Promise.resolve(inspected) });
    expect(await addOriginal(FILE, deps)).toEqual({ kind: "refused", why });
    expect(await pathsOn(drive)).toEqual([]);
    expect(staged()).toHaveLength(2);
  });

  it("needs room for the file and 64 MB", async () => {
    const needed = BYTES.length + 64 * MEGABYTE;
    const { drive, deps } = await album({ freeBytes: () => needed - 1 });
    expect(await addOriginal(FILE, deps)).toEqual({ kind: "refused", why: "noSpace" });
    expect(await pathsOn(drive)).toEqual([]);
    const result = await addOriginal(FILE, { ...deps, freeBytes: () => needed });
    expect(result.kind).toBe("added");
  });
});

describe("a step of adding that fails leaves nothing of the photo", () => {
  const fail = () => Promise.reject(new Error("write failed"));

  function failingPut(drive: Drive, dir: string): Drive {
    const broken: Drive = Object.create(drive);
    broken.put = (path, ...rest) => (path.startsWith(dir) ? fail() : drive.put(path, ...rest));
    return broken;
  }

  function failingWriter(drive: Drive, change: Partial<DriveWriter>): Drive {
    const broken: Drive = Object.create(drive);
    broken.writeStream = (...args) => ({ ...drive.writeStream(...args), ...change });
    return broken;
  }

  const full = Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
  const steps: [string, (drive: Drive) => Partial<AddOriginalDeps>, string][] = [
    ["the hash", () => ({ hashFile: fail }), "writeFailed"],
    ["the look in the album", () => ({ listedAs: fail }), "writeFailed"],
    ["the grid picture", (drive) => ({ drive: failingPut(drive, "/thumbs/") }), "writeFailed"],
    ["a piece", (drive) => ({ drive: failingWriter(drive, { write: fail }) }), "writeFailed"],
    ["the end", (drive) => ({ drive: failingWriter(drive, { end: fail }) }), "writeFailed"],
    ["the note", (drive) => ({ drive: failingPut(drive, "/held/") }), "writeFailed"],
    ["an id no note can have", () => ({ newId: () => "a b" }), "writeFailed"],
    [
      "the last free byte",
      (drive) => ({ drive: failingWriter(drive, { write: () => Promise.reject(full) }) }),
      "noSpace",
    ],
  ];
  it.each(steps)("%s", async (_step, breakIt, why) => {
    const { drive, deps, staged } = await album();
    expect(await addOriginal(FILE, { ...deps, ...breakIt(drive) })).toEqual({
      kind: "refused",
      why,
    });
    expect(await pathsOn(drive)).toEqual([]);
    expect(staged()).toHaveLength(2);
  });

  it("a file that changed after it was inspected", async () => {
    const { drive, fs, deps } = await album();
    const hashFile = async (path: string) => {
      const sha256 = await deps.hashFile(path);
      fs.writeFileSync(PICKED, "short");
      return sha256;
    };
    expect(await addOriginal(FILE, { ...deps, hashFile })).toMatchObject({ why: "writeFailed" });
    expect(await pathsOn(drive)).toEqual([]);
  });

  it("staged files that cannot be deleted do not undo the add", async () => {
    const { drive, fs, deps } = await album();
    const stuck = {
      ...fs,
      rmSync: () => {
        throw new Error("EACCES");
      },
    };
    expect(await addOriginal(FILE, { ...deps, fs: stuck })).toMatchObject({ kind: "added" });
    expect(await pathsOn(drive)).toHaveLength(3);
  });
});

describe("a photo the album has already", () => {
  const REF = { folderId: "f1", driveKey: "aa", id: "old" };
  const mine: ListedOriginal = { ...REF, addedAt: 7, isMine: true, isHere: true };

  it("the same bytes added by somebody else, on this phone: nothing is stored", async () => {
    const { drive, deps, staged } = await album({
      listedAs: (sha256) => Promise.resolve(sha256 === SHA256 ? [{ ...mine, isMine: false }] : []),
    });
    expect(await addOriginal(FILE, deps)).toEqual({ kind: "alreadyHere", ref: REF });
    expect(await pathsOn(drive)).toEqual([]);
    expect(staged()).toEqual([]);
  });

  it.each<[string, Partial<ListedOriginal>, Partial<AddOriginalDeps>]>([
    [
      "on this phone, with other bytes",
      { isHere: true },
      { hashListed: () => Promise.resolve("0".repeat(64)) },
    ],
    [
      "on this phone, and it cannot be read",
      { isHere: true },
      { hashListed: () => Promise.reject(new Error("timed out")) },
    ],
    ["only on a connected phone", { isHere: false }, {}],
  ])("somebody else says theirs is the same photo, %s: it is stored", async (...row) => {
    const [, theirs, over] = row;
    const { drive, deps } = await album({
      isHeldByConnected: () => Promise.resolve(true),
      listedAs: () => Promise.resolve([{ ...mine, isMine: false, ...theirs }]),
      ...over,
    });
    expect(await addOriginal(FILE, deps)).toMatchObject({ kind: "added", id: "p1" });
    expect(Buffer.from((await drive.readBytes("/photos/p1.jpg")) ?? []).equals(BYTES)).toBe(true);
  });

  it("somebody else's that no connected phone has: stored as an own photo, and theirs stays", async () => {
    const deleted: ClearedRef[] = [];
    const { drive, deps } = await album({
      listedAs: () => Promise.resolve([{ ...mine, isMine: false, isHere: false }]),
      deleteEntry: (ref) => Promise.resolve(void deleted.push(ref)),
    });
    expect(await addOriginal(FILE, deps)).toMatchObject({ kind: "added", id: "p1", addedAt: 50 });
    expect(await pathsOn(drive)).toContain("/photos/p1.jpg");
    expect(deleted).toEqual([]);
  });

  it("an own one is gone, but somebody else's is here: nothing is stored", async () => {
    const theirs = { folderId: "f1", driveKey: "bb", id: "theirs" };
    const { drive, deps } = await album({
      listedAs: () =>
        Promise.resolve([
          { ...mine, isHere: false },
          { ...mine, ...theirs, isMine: false },
        ]),
    });
    expect(await addOriginal(FILE, deps)).toEqual({ kind: "alreadyHere", ref: theirs });
    expect(await pathsOn(drive)).toEqual([]);
  });

  it("an own photo that is still here: nothing is stored", async () => {
    const { drive, deps } = await album({ listedAs: () => Promise.resolve([mine]) });
    expect(await addOriginal(FILE, deps)).toEqual({ kind: "alreadyHere", ref: REF });
    expect(await pathsOn(drive)).toEqual([]);
  });

  /** An own photo that was cleared, with what happens to it noted in order. */
  async function clearedAlbum(over: Partial<AddOriginalDeps> = {}) {
    const steps: string[] = [];
    const cleared = fakeClearedList([REF]);
    const made = await album({
      cleared,
      listedAs: () => Promise.resolve([{ ...mine, isHere: false }]),
      async fetchAgain() {
        steps.push(cleared.has(REF) ? "fetch while listed" : "fetch");
      },
      async deleteEntry(ref) {
        const paths = await pathsOn(made.drive);
        steps.push(`delete ${ref.id} after ${paths.length} files`);
      },
      ...over,
    });
    return { ...made, cleared, steps };
  }

  it("an own cleared photo a connected phone holds is taken off the list and fetched", async () => {
    const { drive, deps, cleared, steps, staged } = await clearedAlbum({
      isHeldByConnected: () => Promise.resolve(true),
    });
    expect(await addOriginal(FILE, deps)).toEqual({ kind: "alreadyHere", ref: REF });
    expect(steps).toEqual(["fetch"]);
    expect(cleared.has(REF)).toBe(false);
    expect(await pathsOn(drive)).toEqual([]);
    expect(staged()).toEqual([]);
  });

  it("an own cleared photo nobody holds gets a new id and its old date, and then the old entry goes", async () => {
    const { drive, deps, cleared, steps } = await clearedAlbum();
    expect(await addOriginal(FILE, deps)).toMatchObject({ kind: "added", id: "p1", addedAt: 7 });
    expect(steps).toEqual(["delete old after 3 files"]);
    expect(cleared.has(REF)).toBe(false);
    for await (const { metadata } of drive.list("/photos")) expect(metadata.addedAt).toBe(7);
  });

  it("an own photo that is not here is stored again, also when the list of cleared ones lost it", async () => {
    const { deps, cleared, steps } = await clearedAlbum();
    cleared.remove(REF);
    expect(await addOriginal(FILE, deps)).toMatchObject({ kind: "added", id: "p1", addedAt: 7 });
    expect(steps).toEqual(["delete old after 3 files"]);
  });

  it("the phone that holds it goes away meanwhile: the picked file is stored", async () => {
    const { deps, steps } = await clearedAlbum({
      isHeldByConnected: () => Promise.resolve(true),
      fetchAgain: () => Promise.reject(new Error("gone")),
    });
    expect(await addOriginal(FILE, deps)).toMatchObject({ kind: "added", id: "p1", addedAt: 7 });
    expect(steps).toEqual(["delete old after 3 files"]);
  });

  it("the new photo cannot be stored: the old entry stays", async () => {
    const { deps, cleared, steps } = await clearedAlbum({ freeBytes: () => 0 });
    expect(await addOriginal(FILE, deps)).toEqual({ kind: "refused", why: "noSpace" });
    expect(steps).toEqual([]);
    expect(cleared.has(REF)).toBe(true);
  });

  it("the old entry cannot be deleted: the new photo stays", async () => {
    const { drive, deps, cleared } = await clearedAlbum({
      deleteEntry: () => Promise.reject(new Error("write failed")),
    });
    expect(await addOriginal(FILE, deps)).toMatchObject({ kind: "added", id: "p1" });
    expect(await pathsOn(drive)).toHaveLength(3);
    expect(cleared.has(REF)).toBe(true);
  });
});

it("with the real inspection: a file of no known kind is stored as it is", async () => {
  const { drive, deps } = await album({
    inspect: () =>
      inspectPhoto((offset, length) => Promise.resolve(BYTES.subarray(offset, offset + length)), {
        size: BYTES.length,
      }),
  });
  expect(await addOriginal(FILE, deps)).toMatchObject({ path: "/photos/p1.bin" });
  expect(await pathsOn(drive)).toContain("/photos/p1.bin");
});
