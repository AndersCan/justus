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
const OLD_COVER = "1111222233334444".repeat(4);
const FOLDER = {
  version: 1,
  name: "Hytta",
  keyId: "0123456789abcdef",
  kind: "originals",
  keyring: KEYRING,
  later: { a: [1] },
};

function folder(): Promise<Drive> {
  return phone(createFakeHub()).drives.openOwn("folder/cover-unit");
}

function readText(drive: Drive) {
  return drive.readSmall("/folder.json", MAX_FOLDER_BYTES);
}

/** The text of FOLDER with a `later.pad` of `padLength` characters and `cover` set. */
function textWithPad(padLength: number): string {
  return JSON.stringify({ ...FOLDER, later: { pad: "x".repeat(padLength) }, cover: COVER });
}

function expectDone(result: OpenResult<void>) {
  expect(result[0]).toBeNull();
  expect(result[1]).toBeUndefined();
}

function expectError(result: OpenResult<void>) {
  expect(result[0]).toBeInstanceOf(Error);
  expect(result[1]).toBeNull();
}

describe("writeCover", () => {
  it("replaces an older cover with the new one and keeps the rest of the file", async () => {
    const drive = await folder();
    await drive.put("/folder.json", Buffer.from(JSON.stringify({ ...FOLDER, cover: OLD_COVER })));

    expectDone(await writeCover(drive, { cover: COVER }));
    expect(JSON.parse((await readText(drive)) ?? "")).toEqual({ ...FOLDER, cover: COVER });
  });

  it("writes new text of exactly MAX_FOLDER_BYTES bytes", async () => {
    const drive = await folder();
    const padLength = MAX_FOLDER_BYTES - textWithPad(0).length;
    await drive.put(
      "/folder.json",
      Buffer.from(JSON.stringify({ ...FOLDER, later: { pad: "x".repeat(padLength) } })),
    );

    expect(Buffer.byteLength(textWithPad(padLength))).toBe(MAX_FOLDER_BYTES);
    expectDone(await writeCover(drive, { cover: COVER }));
    expect(await readText(drive)).toBe(textWithPad(padLength));
  });

  it("one byte more than MAX_FOLDER_BYTES after the cover is set gives an error and writes nothing", async () => {
    const drive = await folder();
    const padLength = MAX_FOLDER_BYTES - textWithPad(0).length + 1;
    const text = JSON.stringify({ ...FOLDER, later: { pad: "x".repeat(padLength) } });
    await drive.put("/folder.json", Buffer.from(text));
    const before = drive.version();

    expectError(await writeCover(drive, { cover: COVER }));
    expect(drive.version()).toBe(before);
    expect(await readText(drive)).toBe(text);
  });

  it("an empty /folder.json gives an error and nothing is written", async () => {
    const drive = await folder();
    await drive.put("/folder.json", Buffer.from(""));
    const before = drive.version();

    expectError(await writeCover(drive, { cover: COVER }));
    expect(drive.version()).toBe(before);
  });

  it("a /folder.json that is a JSON string gives an error and nothing is written", async () => {
    const drive = await folder();
    await drive.put("/folder.json", Buffer.from('"folder"'));
    const before = drive.version();

    expectError(await writeCover(drive, { cover: COVER }));
    expect(drive.version()).toBe(before);
  });
});
