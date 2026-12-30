import { describe, expect, it } from "vite-plus/test";
import { MAX_FOLDER_BYTES } from "../albums/keyring.ts";
import type { Drive, DriveStore, OpenResult } from "../ports/drive-store.ts";
import {
  addFakeNode,
  createFakeDriveStore,
  createFakeHub,
  type FakeHub,
  type FakeNode,
  setFakeNodeConnected,
} from "../../test/fakes/fake-world.ts";
import { writeCover } from "./write-cover.ts";

type Phone = { node: FakeNode; drives: DriveStore };

function phone(hub: FakeHub): Phone {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  return { node, drives: createFakeDriveStore({ hub, node }) };
}

const KEYRING = "0123456789abcdef".repeat(4);
const COVER = "fedcba9876543210".repeat(4);
const FOLDER = {
  version: 1,
  name: "Hytta",
  keyId: "0123456789abcdef",
  kind: "originals",
  keyring: KEYRING,
  later: { a: [1] },
};

/** An album's own folder drive, with no /folder.json yet. */
function folder(): Promise<Drive> {
  const hub = createFakeHub();
  return phone(hub).drives.openOwn("folder/cover");
}

interface SeedOptions {
  text: string;
}

/** Puts `options.text` as /folder.json. */
function seed(drive: Drive, options: SeedOptions): Promise<void> {
  return drive.put("/folder.json", Buffer.from(options.text));
}

function readText(drive: Drive) {
  return drive.readSmall("/folder.json", MAX_FOLDER_BYTES);
}

/** A drive whose `put` counts its calls and otherwise works as `drive` does. */
function countingPuts(drive: Drive) {
  let puts = 0;
  const counted: Drive = {
    ...drive,
    put: (...args: Parameters<Drive["put"]>) => {
      puts += 1;
      return drive.put(...args);
    },
  };
  return { drive: counted, puts: () => puts };
}

/** A /folder.json of exactly `bytes` UTF-8 bytes, padded in its `later` field. */
function folderOfBytes(bytes: number): string {
  const base = JSON.stringify({ ...FOLDER, later: { pad: "" } });
  const pad = "x".repeat(bytes - Buffer.byteLength(base));
  return JSON.stringify({ ...FOLDER, later: { pad } });
}

function expectError(result: OpenResult<void>) {
  expect(result[0]).toBeInstanceOf(Error);
  expect(result[1]).toBeNull();
}

function expectDone(result: OpenResult<void>) {
  expect(result[0]).toBeNull();
  expect(result[1]).toBeUndefined();
}

describe("writeCover", () => {
  it("a missing /folder.json gives an error, is never made anew, and nothing is written", async () => {
    const drive = await folder();
    const before = drive.version();

    expectError(await writeCover(drive, { cover: COVER }));
    expect(drive.version()).toBe(before);
    expect(await readText(drive)).toBeUndefined();
  });

  it("a /folder.json of exactly MAX_FOLDER_BYTES bytes is read", async () => {
    const drive = await folder();
    await seed(drive, { text: folderOfBytes(MAX_FOLDER_BYTES) });
    const before = drive.version();

    expectDone(await writeCover(drive, { cover: undefined }));
    expect(drive.version()).toBe(before);
  });

  it("a /folder.json over MAX_FOLDER_BYTES gives an error and nothing is written", async () => {
    const drive = await folder();
    await seed(drive, { text: folderOfBytes(MAX_FOLDER_BYTES + 1) });
    const before = drive.version();

    expectError(await writeCover(drive, { cover: undefined }));
    expect(drive.version()).toBe(before);
  });

  it("a /folder.json that is not JSON gives an error and nothing is written", async () => {
    const drive = await folder();
    await seed(drive, { text: "not json {" });
    const before = drive.version();

    expectError(await writeCover(drive, { cover: COVER }));
    expect(drive.version()).toBe(before);
  });

  it("a /folder.json that is not a JSON object gives an error when it is an array", async () => {
    const drive = await folder();
    await seed(drive, { text: "[1,2]" });
    const before = drive.version();

    expectError(await writeCover(drive, { cover: COVER }));
    expect(drive.version()).toBe(before);
  });

  it("a /folder.json that is not a JSON object gives an error when it is the JSON null", async () => {
    const drive = await folder();
    await seed(drive, { text: "null" });
    const before = drive.version();

    expectError(await writeCover(drive, { cover: COVER }));
    expect(drive.version()).toBe(before);
  });

  it("a /folder.json whose version is not the number 1 gives an error when it is 2", async () => {
    const drive = await folder();
    await seed(drive, { text: JSON.stringify({ ...FOLDER, version: 2 }) });
    const before = drive.version();

    expectError(await writeCover(drive, { cover: COVER }));
    expect(drive.version()).toBe(before);
  });

  it('a /folder.json whose version is not the number 1 gives an error when it is the string "1"', async () => {
    const drive = await folder();
    await seed(drive, { text: JSON.stringify({ ...FOLDER, version: "1" }) });
    const before = drive.version();

    expectError(await writeCover(drive, { cover: COVER }));
    expect(drive.version()).toBe(before);
  });

  it("a /folder.json whose version is not the number 1 gives an error when it has no version", async () => {
    const drive = await folder();
    const { name, keyId, kind, keyring, later } = FOLDER;
    await seed(drive, { text: JSON.stringify({ name, keyId, kind, keyring, later }) });
    const before = drive.version();

    expectError(await writeCover(drive, { cover: COVER }));
    expect(drive.version()).toBe(before);
  });

  it("a read that throws gives an error and nothing is written", async () => {
    const drive = await folder();
    await seed(drive, { text: JSON.stringify(FOLDER) });
    const before = drive.version();
    const broken: Drive = {
      ...drive,
      readSmall: () => Promise.reject(new Error("io")),
    };

    expectError(await writeCover(broken, { cover: COVER }));
    expect(drive.version()).toBe(before);
  });

  it("a write that throws gives an error and nothing is written", async () => {
    const drive = await folder();
    await seed(drive, { text: JSON.stringify(FOLDER) });
    const before = drive.version();
    const text = await readText(drive);
    const broken: Drive = {
      ...drive,
      put: () => Promise.reject(new Error("io")),
    };

    expectError(await writeCover(broken, { cover: COVER }));
    expect(drive.version()).toBe(before);
    expect(await readText(drive)).toEqual(text);
  });

  it("never rejects when the read and the write both throw", async () => {
    const drive = await folder();
    await seed(drive, { text: JSON.stringify(FOLDER) });
    const broken: Drive = {
      ...drive,
      readSmall: () => Promise.reject(new Error("io")),
      put: () => Promise.reject(new Error("io")),
    };

    const result = await writeCover(broken, { cover: COVER });
    expect(result[0]).toBeInstanceOf(Error);
    expect(result[1]).toBeNull();
  });

  it("a file whose cover is already exactly options.cover gives no error and writes nothing", async () => {
    const drive = await folder();
    await seed(drive, { text: JSON.stringify({ ...FOLDER, cover: COVER }) });
    const before = drive.version();

    expectDone(await writeCover(drive, { cover: COVER }));
    expect(drive.version()).toBe(before);
  });

  it("a file with no cover key and an unset options.cover gives no error and writes nothing", async () => {
    const drive = await folder();
    await seed(drive, { text: JSON.stringify(FOLDER) });
    const before = drive.version();

    expectDone(await writeCover(drive, { cover: undefined }));
    expect(drive.version()).toBe(before);
  });

  it("the new text over MAX_FOLDER_BYTES gives an error and nothing is written", async () => {
    const drive = await folder();
    await seed(drive, { text: JSON.stringify(FOLDER) });
    const before = drive.version();

    expectError(await writeCover(drive, { cover: "f".repeat(MAX_FOLDER_BYTES) }));
    expect(drive.version()).toBe(before);
  });

  it("the new text would be over MAX_FOLDER_BYTES in UTF-8 bytes, though it has fewer characters", async () => {
    const drive = await folder();
    await seed(drive, { text: JSON.stringify(FOLDER) });
    const before = drive.version();
    const cover = "å".repeat(Math.ceil(MAX_FOLDER_BYTES / 2) + 1);

    expect(cover.length).toBeLessThan(MAX_FOLDER_BYTES);
    expectError(await writeCover(drive, { cover }));
    expect(drive.version()).toBe(before);
  });

  it("the file is written with one put", async () => {
    const drive = await folder();
    await seed(drive, { text: JSON.stringify(FOLDER) });
    const counted = countingPuts(drive);

    expectDone(await writeCover(counted.drive, { cover: COVER }));
    expect(counted.puts()).toBe(1);
  });

  it("every other field as it was, unknown ones too", async () => {
    const drive = await folder();
    await seed(drive, { text: JSON.stringify({ ...FOLDER, unknown: { b: "c" } }) });

    expectDone(await writeCover(drive, { cover: COVER }));
    const written = JSON.parse((await readText(drive)) ?? "");
    expect(written).toEqual({ ...FOLDER, unknown: { b: "c" }, cover: COVER });
  });

  it("cover unset: its key gone", async () => {
    const drive = await folder();
    await seed(drive, { text: JSON.stringify({ ...FOLDER, cover: COVER }) });
    const counted = countingPuts(drive);

    expectDone(await writeCover(counted.drive, { cover: undefined }));
    expect(counted.puts()).toBe(1);
    expect(JSON.parse((await readText(drive)) ?? "")).toEqual(FOLDER);
  });

  it("a file whose cover held no good text is written with cover set", async () => {
    const drive = await folder();
    await seed(drive, { text: JSON.stringify({ ...FOLDER, cover: 42 }) });
    const counted = countingPuts(drive);

    expectDone(await writeCover(counted.drive, { cover: COVER }));
    expect(counted.puts()).toBe(1);
    expect(JSON.parse((await readText(drive)) ?? "")).toEqual({ ...FOLDER, cover: COVER });
  });

  it("a file whose cover held no good text, cover unset: its key gone", async () => {
    const drive = await folder();
    await seed(drive, { text: JSON.stringify({ ...FOLDER, cover: { wrong: true } }) });
    const counted = countingPuts(drive);

    expectDone(await writeCover(counted.drive, { cover: undefined }));
    expect(counted.puts()).toBe(1);
    expect(JSON.parse((await readText(drive)) ?? "")).toEqual(FOLDER);
  });
});
