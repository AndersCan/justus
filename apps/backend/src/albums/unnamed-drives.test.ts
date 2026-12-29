import { expect, it } from "vite-plus/test";
import type { AlbumLists } from "../photos/copies-on-lists";
import type { Drive } from "../ports/drive-store";
import { takeOffUnnamed } from "./unnamed-drives";

const [BEN, CY, DORA, OLD] = ["b", "c", "d", "0"].map((digit) => digit.repeat(64)) as [
  string,
  string,
  string,
  string,
];
const KEY_ID = "ab".repeat(8);

function person(key: string, name: string) {
  return { key, name, addedAt: 1 };
}

const LISTS: AlbumLists = {
  members: { [BEN]: person(BEN, "Ben"), [CY]: person(CY, "Cy") },
  viewers: { [DORA]: { ...person(DORA, "Dora"), keptVersion: 7 } },
  earlier: [{ key: OLD, name: "Ben" }],
};

/** A drive whose write number `failsAt` fails. */
function folder(options: { failsAt?: number } = {}) {
  const files = new Map<string, string>();
  let writes = 0;
  const drive = {
    readSmall: (path: string) => Promise.resolve(files.get(path)),
    put: (path: string, bytes: Uint8Array) => {
      writes += 1;
      if (writes === options.failsAt) return Promise.reject(new Error("the disk is full"));
      files.set(path, Buffer.from(bytes).toString());
      return Promise.resolve();
    },
  } as unknown as Drive;
  const read = (path: string) => JSON.parse(files.get(path) ?? "null");
  return { drive, read };
}

function takeOff(drive: Drive, unnamed: readonly string[]) {
  return takeOffUnnamed(drive, { lists: LISTS, unnamed, keyIdOf: () => KEY_ID, log: () => {} });
}

const EARLIER = [
  { key: OLD, name: "Ben" },
  { key: CY, name: "Cy", keyId: KEY_ID },
  { key: DORA, name: "Dora", keptVersion: 7, keyId: KEY_ID },
];

it("takes the drives off both lists, notes them as removed, and goes on reading their photos", async () => {
  const { drive, read } = folder();
  expect(await takeOff(drive, [CY, DORA])).toEqual([null, EARLIER]);
  expect(read("/members.json")).toEqual({ version: 1, members: { [BEN]: LISTS.members[BEN] } });
  expect(read("/viewers.json")).toEqual({ version: 1, viewers: {} });
  expect(read("/removed-people.json")).toMatchObject({ version: 1, keys: [CY, DORA] });
  expect(read("/earlier.json")).toEqual({ version: 1, earlier: EARLIER });
});

it("keeps no drive for a Viewer who never added a photo", async () => {
  const { drive } = folder();
  const viewers = { [DORA]: person(DORA, "Dora") };
  const lists = { ...LISTS, viewers };
  const options = { lists, unnamed: [DORA], keyIdOf: () => KEY_ID, log: () => {} };
  expect(await takeOffUnnamed(drive, options)).toEqual([null, LISTS.earlier]);
});

it.each([1, 2, 3, 4, 5])(
  "says why write %i failed, and never lists less than it keeps",
  async (failsAt) => {
    const { drive, read } = folder({ failsAt });
    const [error] = await takeOff(drive, [CY, DORA]);
    expect(error).toContain("the disk is full");
    const kept = read("/earlier.json")?.earlier ?? [];
    const isListChanged = read("/members.json") !== null || read("/viewers.json") !== null;
    expect(kept).toEqual(isListChanged || kept.length > 0 ? EARLIER : []);
    expect(await takeOff(drive, [CY, DORA])).toEqual([null, EARLIER]);
    expect(read("/viewers.json")).toEqual({ version: 1, viewers: {} });
  },
);

it("keeps isSharingOff of a Collaborator and a Viewer who stay on the lists", async () => {
  const { drive, read } = folder();
  const lists: AlbumLists = {
    members: {
      [BEN]: { ...person(BEN, "Ben"), isSharingOff: true },
      [CY]: person(CY, "Cy"),
    },
    viewers: { [DORA]: { ...person(DORA, "Dora"), keptVersion: 7, isSharingOff: true } },
    earlier: [],
  };
  const options = { lists, unnamed: [CY], keyIdOf: () => KEY_ID, log: () => {} };
  const result = await takeOffUnnamed(drive, options);
  expect(result[0]).toBeNull();
  expect(result[1]).toEqual([{ key: CY, name: "Cy", keyId: KEY_ID }]);
  expect(read("/members.json")).toEqual({
    version: 1,
    members: { [BEN]: { key: BEN, name: "Ben", addedAt: 1, isSharingOff: true } },
  });
  expect(read("/viewers.json")).toEqual({
    version: 1,
    viewers: {
      [DORA]: { key: DORA, name: "Dora", addedAt: 1, keptVersion: 7, isSharingOff: true },
    },
  });
});
