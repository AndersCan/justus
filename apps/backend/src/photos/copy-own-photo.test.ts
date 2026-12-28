import { describe, expect, it } from "vite-plus/test";
import type { Drive, DriveEntry } from "../ports/drive-store.ts";
import { createCancelSwitch } from "../video/cancel-switch.ts";
import { copyOwnPhoto, type CopyOwnPhotoOptions } from "./copy-own-photo.ts";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world.ts";

const PHOTO = "/photos/p1.mp4";
const SMALL = "/thumbs/p1.jpg";
const VIDEO = { codec: "avc1", durationMs: 1_000, width: 2, height: 2, quality: "default" };
const METADATA = { addedAt: 1, name: "Beach.mov", mime: "video/mp4", sha256: "aa", thumb: true };

async function albums(metadata: DriveEntry["metadata"] = METADATA) {
  const hub = createFakeHub();
  const drives = createFakeDriveStore({ hub, node: addFakeNode(hub) });
  const from = await drives.openOwn("from");
  const to = await drives.openOwn("to");
  await from.put(SMALL, Buffer.from("small"));
  await from.put(PHOTO, Buffer.from("video"), { metadata });
  /** Copies being written. */
  const notes = new Set<string>();
  const options: CopyOwnPhotoOptions = {
    from,
    to,
    id: "p1",
    kinds: { from: "copies", to: "copies" },
    newId: () => "p2",
    nextAddedAt: () => 50,
    hasRoom: () => true,
    unfinished: {
      begin: ({ id }) => notes.add(id),
      end: ({ id }) => notes.delete(id),
    },
    cancelSwitch: createCancelSwitch(),
    findStop: () => undefined,
    log: () => {},
  };
  return { from, to, options, notes };
}

async function pathsOn(drive: Drive): Promise<string[]> {
  const paths: string[] = [];
  for await (const { path } of drive.list("/")) paths.push(path);
  return paths.toSorted();
}

describe("copyOwnPhoto", () => {
  it("copies a video under a new id and time, with everything else it says of itself", async () => {
    const { to, options } = await albums({ ...METADATA, video: VIDEO });
    const metadata = { ...METADATA, video: VIDEO, addedAt: 50 };
    expect(await copyOwnPhoto(options)).toEqual({
      kind: "copied",
      id: "p2",
      ext: ".mp4",
      size: 5,
      metadata,
    });
    expect(await pathsOn(to)).toEqual(["/photos/p2.mp4", "/thumbs/p2.jpg"]);
    for await (const entry of to.list("/photos")) expect(entry.metadata).toEqual(metadata);
  });

  it("an id that only starts like the photo's is not found", async () => {
    const { options } = await albums();
    expect(await copyOwnPhoto({ ...options, id: "p" })).toEqual({ kind: "not-found" });
  });

  it("copies nothing when the phone is full", async () => {
    const { to, options } = await albums();
    expect(await copyOwnPhoto({ ...options, hasRoom: (bytes) => bytes < 5 })).toEqual({
      kind: "no-room",
    });
    expect(await pathsOn(to)).toEqual([]);
  });

  it("leaves nothing in the other album when the small copy is gone", async () => {
    const { from, to, options } = await albums();
    await from.del(SMALL);
    expect(await copyOwnPhoto(options)).toMatchObject({ kind: "failed" });
    expect(await pathsOn(to)).toEqual([]);
  });

  it("takes the small copy back when the photo itself cannot be written", async () => {
    const { to, options, notes } = await albums();
    const full: Drive = Object.create(to);
    full.writeStream = (path, file) => {
      if (path.startsWith("/photos/")) throw new Error("write failed");
      return to.writeStream(path, file);
    };
    expect(await copyOwnPhoto({ ...options, to: full })).toEqual({
      kind: "failed",
      reason: "photo: write failed",
    });
    expect(await pathsOn(to)).toEqual([]);
    expect([...notes]).toEqual([]);
  });

  it("says the phone is full when it cannot even note the copy, or fills up in it", async () => {
    const { to, options } = await albums();
    const full = Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
    const refuseAll = () => {
      throw full;
    };
    const unfinished = { ...options.unfinished, begin: refuseAll };
    expect(await copyOwnPhoto({ ...options, unfinished })).toEqual({ kind: "no-room" });
    const drive: Drive = Object.create(to);
    drive.writeStream = refuseAll;
    expect(await copyOwnPhoto({ ...options, to: drive })).toEqual({ kind: "no-room" });
    expect(await pathsOn(to)).toEqual([]);
  });

  it("asks before each file and each piece whether to stop, and leaves nothing then", async () => {
    const { to, options, notes } = await albums();
    for (const asksBeforeStop of [0, 1, 2, 3, 4, 5]) {
      let asked = 0;
      const findStop = () => (asked++ < asksBeforeStop ? undefined : { kind: "give-way" as const });
      expect(await copyOwnPhoto({ ...options, findStop })).toEqual({ kind: "give-way" });
      expect(await pathsOn(to)).toEqual([]);
      expect([...notes]).toEqual([]);
    }
  });

  it("a Stop in the last moment takes the copy back", async () => {
    const { to, options } = await albums();
    const cancelSwitch = createCancelSwitch();
    cancelSwitch.cancel();
    expect(await copyOwnPhoto({ ...options, cancelSwitch })).toMatchObject({ code: "cancelled" });
    expect(await pathsOn(to)).toEqual([]);
  });

  it("copies nothing into or out of an album of originals, or one whose kind is not known", async () => {
    const { to, options } = await albums();
    for (const kind of ["originals", "newer", "unread"] as const) {
      for (const kinds of [
        { from: kind, to: "copies" },
        { from: "copies", to: kind },
      ] as const) {
        expect(await copyOwnPhoto({ ...options, kinds })).toMatchObject({ kind: "failed" });
      }
    }
    expect(await pathsOn(to)).toEqual([]);
    const kinds = { from: "copies", to: "copies" } as const;
    expect(await copyOwnPhoto({ ...options, kinds })).toMatchObject({ kind: "copied" });
  });

  it("never copies a photo stored as an original, whatever the albums are said to hold", async () => {
    const original = { v: 1, format: "jpeg", bytes: 5, width: 2, height: 2, hdr: "no" };
    const { to, options } = await albums({ ...METADATA, original });
    const kinds = { from: "copies", to: "copies" } as const;
    expect(await copyOwnPhoto({ ...options, kinds })).toMatchObject({ kind: "failed" });
    expect(await pathsOn(to)).toEqual([]);
  });
});
