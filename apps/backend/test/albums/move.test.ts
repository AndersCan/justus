import { describe, expect, it } from "vite-plus/test";
import type { Drive, DriveStore } from "../../src/ports/drive-store.ts";
import {
  addFakeNode,
  createFakeDriveStore,
  createFakeHub,
  type FakeHub,
  setFakeNodeConnected,
} from "../fakes/fake-world.ts";
import { clearMovedPhotos, copyOwnEntries, holdsAllPhotos } from "../../src/albums/move.ts";

const json = (value: unknown) => Buffer.from(JSON.stringify(value));

/** A connected phone on a fresh hub, with the hub itself for checks on what each drive was opened with. */
function phoneWithHub(): { hub: FakeHub; drives: DriveStore } {
  const hub = createFakeHub();
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  return { hub, drives: createFakeDriveStore({ hub, node }) };
}

function phone(): DriveStore {
  return phoneWithHub().drives;
}

async function listAll(drive: Drive) {
  const out: string[] = [];
  for await (const e of drive.list("/")) out.push(`${e.path}:${e.size}`);
  return out;
}

describe("copyOwnEntries and holdsAllPhotos", () => {
  async function twoDrives() {
    const drives = phone();
    const from = await drives.openOwn("old");
    const to = await drives.openOwn("new");
    for (const id of ["p1", "p2", "p3"]) {
      await from.put(`/photos/${id}.jpg`, Buffer.from(`photo-${id}`));
      await from.put(`/thumbs/${id}.jpg`, Buffer.from(`thumb-${id}`));
    }
    return { from, to };
  }

  it("copies photos and thumbnails except the removed ones", async () => {
    const { from, to } = await twoDrives();
    expect(await copyOwnEntries(from, to, new Set(["p2"]))).toBe(2);
    const paths = (await listAll(to))
      .map((e) => e.split(":")[0]!)
      .sort((a, b) => a.localeCompare(b));
    expect(paths).toEqual(["/photos/p1.jpg", "/photos/p3.jpg", "/thumbs/p1.jpg", "/thumbs/p3.jpg"]);
  });

  it("is repeatable: a second run copies nothing", async () => {
    const { from, to } = await twoDrives();
    await copyOwnEntries(from, to, new Set());
    expect(await copyOwnEntries(from, to, new Set())).toBe(0);
  });

  it("is repeatable after the source's photo bytes were cleared", async () => {
    const { from, to } = await twoDrives();
    await copyOwnEntries(from, to, new Set());
    await clearMovedPhotos(from);
    expect(await copyOwnEntries(from, to, new Set())).toBe(0);
  });

  it("keeps each copied photo's metadata", async () => {
    const drives = phone();
    const from = await drives.openOwn("old");
    const to = await drives.openOwn("new");
    await from.put("/photos/p1.jpg", Buffer.from("photo-p1"), { metadata: { takenAt: 42 } });
    await copyOwnEntries(from, to, new Set());
    const metadata: unknown[] = [];
    for await (const e of to.list("/photos")) metadata.push(e.metadata);
    expect(metadata).toEqual([{ takenAt: 42 }]);
  });

  it("a new photo does not make up for one that was not copied", async () => {
    const { from, to } = await twoDrives();
    await copyOwnEntries(from, to, new Set(["p3"]));
    await to.put("/photos/new.jpg", Buffer.from("photo-new"));
    await to.put("/thumbs/new.jpg", Buffer.from("thumb-new"));
    expect(await holdsAllPhotos(to, { of: from, deleted: new Set() })).toBe(false);
    expect(await holdsAllPhotos(to, { of: from, deleted: new Set(["p3"]) })).toBe(true);
  });

  it("a small copy still on its way is missing too", async () => {
    const { from, to } = await twoDrives();
    await copyOwnEntries(from, to, new Set());
    await to.del("/thumbs/p2.jpg");
    expect(await holdsAllPhotos(to, { of: from, deleted: new Set() })).toBe(false);
  });
});

describe("clearMovedPhotos", () => {
  async function drivePair() {
    const drives = phone();
    const from = await drives.openOwn("old");
    const to = await drives.openOwn("new");
    await from.put("/folder.json", json({ version: 1, name: "Trip" }));
    await from.put("/removed-people.json", json({ version: 1 }));
    return { from, to };
  }
  const here = (drive: Drive, path: string) => drive.download(path, { timeoutMs: 200 });

  it("clears every photo and thumbnail, and leaves the record files readable", async () => {
    const { from } = await drivePair();
    await from.put("/photos/a.jpg", Buffer.from("a"));
    await from.put("/thumbs/a.jpg", Buffer.from("t"));
    expect(await clearMovedPhotos(from)).toEqual([null, 2]);
    expect(await here(from, "/photos/a.jpg")).toBe("timedOut");
    expect(await here(from, "/thumbs/a.jpg")).toBe("timedOut");
    expect(await from.readSmall("/folder.json", 1000)).toContain("Trip");
    expect(await from.readSmall("/removed-people.json", 1000)).toContain("version");
  });

  it("with copiedTo keeps what is missing there, differs in size, or differs in sha256", async () => {
    const { from, to } = await drivePair();
    const meta = (sha256: string) => ({ metadata: { sha256 } });
    await from.put("/photos/same.jpg", Buffer.from("same"), meta("h1"));
    await from.put("/photos/missing.jpg", Buffer.from("missing"), meta("h2"));
    await from.put("/photos/size.jpg", Buffer.from("size"), meta("h3"));
    await from.put("/photos/hash.jpg", Buffer.from("hash"), meta("h4"));
    await from.put("/thumbs/same.jpg", Buffer.from("thumb"));
    await to.put("/photos/same.jpg", Buffer.from("same"), meta("h1"));
    await to.put("/photos/size.jpg", Buffer.from("size-bigger"), meta("h3"));
    await to.put("/photos/hash.jpg", Buffer.from("hash"), meta("other"));
    await to.put("/thumbs/same.jpg", Buffer.from("thumb"));
    expect(await clearMovedPhotos(from, { copiedTo: to })).toEqual([null, 2]);
    expect(await here(from, "/photos/same.jpg")).toBe("timedOut");
    expect(await here(from, "/thumbs/same.jpg")).toBe("timedOut");
    expect(await here(from, "/photos/missing.jpg")).toBe("here");
    expect(await here(from, "/photos/size.jpg")).toBe("here");
    expect(await here(from, "/photos/hash.jpg")).toBe("here");
  });

  it("returns clear-failed when a clear throws", async () => {
    const { from } = await drivePair();
    await from.put("/photos/a.jpg", Buffer.from("a"));
    const broken: Drive = {
      ...from,
      clear: async () => {
        throw new Error("disk gone");
      },
    };
    expect(await clearMovedPhotos(broken)).toEqual([
      { kind: "clear-failed", message: "disk gone" },
      null,
    ]);
  });
});
