import type { InspectedPhoto, OriginalFacts } from "@justus/core";
import { describe, expect, it } from "vite-plus/test";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world.ts";
import type { Drive } from "../ports/drive-store.ts";
import { createOriginalOpener, type OriginalRef } from "./open-original.ts";

const PATH = "/photos/p1.jpg";
const BYTES = Buffer.from("the picked bytes");
const FACTS: OriginalFacts = {
  v: 1,
  format: "jpeg",
  bytes: BYTES.length,
  width: 4,
  height: 3,
  hdr: "no",
};
const ACCEPTED: InspectedPhoto = { ok: true, facts: FACTS, maybeMotion: false, codedPixels: 0 };
const wanted = { isWanted: () => true };

async function album(inspected: InspectedPhoto = ACCEPTED) {
  const hub = createFakeHub();
  const stored = await createFakeDriveStore({ hub, node: addFakeNode(hub) }).openOwn("album");
  await stored.put(PATH, BYTES);
  /** What was asked of the drive, in order. */
  const asked: string[] = [];
  const drive: Drive = Object.create(stored);
  drive.download = (path, options) => {
    asked.push("download");
    return stored.download(path, options);
  };
  drive.readRange = (path, range) => {
    if (range.start === 0) asked.push("read");
    return stored.readRange(path, range);
  };
  const answer = { inspected };
  const opener = createOriginalOpener({
    waitMs: 10,
    inspect() {
      asked.push("inspect");
      return Promise.resolve(answer.inspected);
    },
  });
  const photo: OriginalRef = { folderId: "f1", id: "p1", drive, path: PATH, facts: FACTS };
  return { stored, drive, asked, answer, opener, photo };
}

describe("opening an original", () => {
  it("fetches it whole, inspects it, and only then streams it from the drive", async () => {
    const { asked, opener, photo } = await album();
    const opened = await opener.open(photo, wanted);
    if (opened.kind !== "open") throw new Error(opened.kind);
    expect(asked).toEqual(["download", "inspect"]);
    expect([opened.size, opened.facts]).toEqual([BYTES.length, FACTS]);
    const chunks: Uint8Array[] = [];
    for await (const chunk of await opened.stream()) chunks.push(chunk);
    expect(Buffer.concat(chunks).equals(BYTES)).toBe(true);
    expect(opener.isRefused(photo)).toBe(false);
  });

  it("asks again while somebody wants it and no phone has sent it yet", async () => {
    const { drive, asked, opener, photo } = await album();
    const download = drive.download.bind(drive);
    drive.download = async (...args) =>
      asked.length < 2 ? (asked.push("late"), "timedOut") : download(...args);
    expect((await opener.open(photo, wanted)).kind).toBe("open");
    expect(asked).toEqual(["late", "late", "download", "inspect"]);
  });

  it("stops once nobody wants it", async () => {
    const { stored, asked, opener, photo } = await album();
    await stored.clear(PATH);
    const isWanted = () => asked.length < 2;
    expect(await opener.open(photo, { isWanted })).toEqual({ kind: "unwanted" });
    expect(asked).toEqual(["download", "download"]);
    expect(opener.isRefused(photo)).toBe(false);
  });

  it("does not inspect one that arrived when nobody wants it any more", async () => {
    const { asked, opener, photo } = await album();
    const isWanted = () => asked.length === 0;
    expect(await opener.open(photo, { isWanted })).toEqual({ kind: "unwanted" });
    expect(asked).toEqual(["download"]);
  });

  it("one that was deleted is missing, not refused", async () => {
    const { stored, opener, photo } = await album();
    await stored.del(PATH);
    expect(await opener.open(photo, wanted)).toEqual({ kind: "missing" });
    expect(opener.isRefused(photo)).toBe(false);
  });
});

describe("an original that is never opened", () => {
  const otherFacts: OriginalFacts = { v: 1, format: "other", bytes: BYTES.length, hdr: "unknown" };

  it.each<[string, InspectedPhoto]>([
    ["one that fails the inspection", { ok: false, why: "too-many-pixels" }],
    [
      "one of another kind than its record says",
      { ok: true, facts: otherFacts, maybeMotion: false, codedPixels: 0 },
    ],
  ])("%s is not streamed, is remembered, and keeps its bytes", async (_case, inspected) => {
    const { stored, asked, opener, photo } = await album(inspected);
    expect(await opener.open(photo, wanted)).toEqual({ kind: "cannotOpen" });
    expect(opener.isRefused(photo)).toBe(true);
    expect(await opener.open(photo, wanted)).toEqual({ kind: "cannotOpen" });
    expect(asked).toEqual(["download", "inspect"]);
    expect(await stored.has(PATH)).toBe(true);
  });

  it("one whose size is not the one in its record is refused before it is fetched", async () => {
    const { asked, opener, photo } = await album();
    const lying = { ...photo, facts: { ...FACTS, bytes: BYTES.length - 1 } };
    expect(await opener.open(lying, wanted)).toEqual({ kind: "cannotOpen" });
    expect(opener.isRefused(lying)).toBe(true);
    expect(asked).toEqual([]);
  });

  it.each<[string, OriginalFacts]>([
    ["kind", otherFacts],
    ["size", { ...FACTS, format: "png", width: 9_000, height: 9_000 }],
  ])(
    "one whose record says it is of a %s nobody opens still counts as held",
    async (_what, facts) => {
      const { asked, opener, photo } = await album();
      const unknown = { ...photo, facts };
      expect(await opener.open(unknown, wanted)).toEqual({ kind: "cannotOpen" });
      expect(opener.isRefused(unknown)).toBe(false);
      expect(asked).toEqual([]);
    },
  );

  it("one whose colours need too much memory still counts as held, and is inspected once", async () => {
    const facts: OriginalFacts = { ...FACTS, format: "png", width: 6_000, height: 6_000 };
    const inspected = { ok: true, facts, maybeMotion: false, codedPixels: 72_000_000 } as const;
    const { asked, opener, photo } = await album(inspected);
    const deep = { ...photo, facts };
    expect(opener.isShowable(deep)).toBe(true);
    const opened = [await opener.open(deep, wanted), await opener.open(deep, wanted)];
    expect(opened).toEqual([{ kind: "cannotOpen" }, { kind: "cannotOpen" }]);
    expect([opener.isShowable(deep), opener.isRefused(deep)]).toEqual([false, false]);
    expect(asked).toEqual(["download", "inspect"]);
  });

  it("a read that failed says nothing about the photo, so it is tried again", async () => {
    const { answer, opener, photo } = await album({ ok: false, why: "unreadable" });
    await expect(opener.open(photo, wanted)).rejects.toThrow("could not be read");
    expect(opener.isRefused(photo)).toBe(false);
    answer.inspected = ACCEPTED;
    expect((await opener.open(photo, wanted)).kind).toBe("open");
  });

  it("one refused in one album is not refused in another", async () => {
    const { opener, photo } = await album({ ok: false, why: "broken" });
    const other = await album();
    await opener.open(photo, wanted);
    other.drive.key = "bb".repeat(32);
    expect(opener.isRefused({ ...photo, drive: other.drive })).toBe(false);
  });
});

it("bytes that went away before the stream opened are an error, not an endless wait", async () => {
  const { stored, opener, photo } = await album();
  const opened = await opener.open(photo, wanted);
  if (opened.kind !== "open") throw new Error(opened.kind);
  await stored.clear(PATH);
  await expect(opened.stream()).rejects.toThrow("the photo is timedOut");
});
