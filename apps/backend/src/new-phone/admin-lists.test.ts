import { beforeEach, describe, expect, it } from "vite-plus/test";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world";
import type { Drive } from "../ports/drive-store";
import { copyAdminLists, takeMissed } from "./admin-lists";

const BEN = "be".repeat(32);
const CAROL = "ca".repeat(32);
const DAN = "da".repeat(32);
const VERA = "fe".repeat(32);
const BEFORE = "1".repeat(64);

let lost: Drive;
let own: Drive;

beforeEach(async () => {
  const hub = createFakeHub();
  const drives = createFakeDriveStore({ hub, node: addFakeNode(hub) });
  lost = await drives.openOwn("lost");
  own = await drives.openOwn("own");
});

async function write(drive: Drive, files: { [path: string]: unknown }): Promise<void> {
  for (const [path, file] of Object.entries(files)) {
    await drive.put(path, Buffer.from(JSON.stringify(file)));
  }
}

async function read(drive: Drive, path: string): Promise<unknown> {
  const text = await drive.readSmall(path, 100_000);
  return text === undefined ? undefined : JSON.parse(text);
}

function listOf(...people: string[]) {
  return Object.fromEntries(people.map((key) => [key, { key, name: key.slice(0, 2), addedAt: 1 }]));
}

async function peopleOf(drive: Drive, path: "/members.json" | "/viewers.json"): Promise<string[]> {
  const file = await read(drive, path);
  const { members, viewers } = file as { members?: object; viewers?: object };
  return Object.keys(members ?? viewers ?? {});
}

function copy(options: { out?: string[] } = {}) {
  return copyAdminLists(lost, {
    to: own,
    earlier: { key: lost.key, name: "Ada" },
    isOut: (drive) => options.out?.includes(drive) ?? false,
  });
}

function listsOf(options: { members: string[]; viewers?: string[] }) {
  return {
    "/folder.json": { version: 1, name: "Garden" },
    "/members.json": { version: 1, members: listOf(...options.members) },
    "/viewers.json": { version: 1, viewers: listOf(...(options.viewers ?? [])) },
  };
}

describe("copyAdminLists", () => {
  it("copies the name and the people, and has the lost phone's drive first among the earlier ones", async () => {
    await write(lost, {
      ...listsOf({ members: [BEN], viewers: [VERA] }),
      "/earlier.json": { version: 1, earlier: [{ key: BEFORE, name: "Before" }] },
      "/removed.json": { version: 1, removed: { [`${BEN}:1`]: { memberKey: BEN, removedAt: 1 } } },
    });
    const [error, copied] = await copy();
    expect(error).toBeNull();
    expect(copied?.seen).toEqual([BEN, VERA]);
    expect(copied?.earlier.map(({ key }) => key)).toEqual([lost.key, BEFORE]);
    expect(await read(own, "/earlier.json")).toEqual({ version: 1, earlier: copied?.earlier });
    for (const path of ["/folder.json", "/removed.json", "/members.json"]) {
      expect(await read(own, path)).toEqual(await read(lost, path));
    }
    expect(await peopleOf(own, "/viewers.json")).toEqual([VERA]);
  });

  it("copies the list of deleted photos also after thousands of deletes", async () => {
    const deletes = Array.from({ length: 8_000 }, (_, i) => [
      `${BEN}:${i.toString(16).padStart(64, "0")}`,
      { memberKey: BEN, removedAt: i },
    ]);
    const removed = { version: 1, removed: Object.fromEntries(deletes) };
    await write(lost, { ...listsOf({ members: [BEN] }), "/removed.json": removed });
    const [error] = await copy();
    expect(error).toBeNull();
    const copied = await own.readSmall("/removed.json", 16 * 1024 * 1024);
    expect(JSON.parse(copied ?? "null")).toEqual(removed);
  });

  it("leaves out whom the lost phone took out", async () => {
    await write(lost, listsOf({ members: [BEN, CAROL], viewers: [VERA] }));
    const [, copied] = await copy({ out: [CAROL, VERA] });
    expect(await peopleOf(own, "/members.json")).toEqual([BEN]);
    expect(await peopleOf(own, "/viewers.json")).toEqual([]);
    // They were on the list: they do not come back as somebody missed.
    expect(copied?.seen).toContain(CAROL);
  });

  it("copies an album nobody joined yet, which has no list of members", async () => {
    await write(lost, { "/folder.json": { version: 1, name: "Garden" } });
    const [error, copied] = await copy();
    expect(error).toBeNull();
    expect(copied?.seen).toEqual([]);
    expect(await read(own, "/members.json")).toEqual({ version: 1, members: {} });
  });

  it("writes nothing before the album has arrived, or for one that was deleted", async () => {
    expect((await copy())[0]).toBeInstanceOf(Error);
    await write(lost, { ...listsOf({ members: [BEN] }), "/deleted.json": { version: 1, at: 1 } });
    expect((await copy())[0]).toBeInstanceOf(Error);
    expect(await read(own, "/members.json")).toBeUndefined();
  });
});

describe("takeMissed", () => {
  function look(options: { seen: string[]; out?: string[] }) {
    return takeMissed(lost, {
      to: own,
      seen: options.seen,
      isOut: (drive) => options.out?.includes(drive) ?? false,
    });
  }

  it("adds who is new on the old lists, and nobody who was taken off since or is out", async () => {
    await write(own, listsOf({ members: [BEN] }));
    await write(lost, listsOf({ members: [BEN, CAROL, DAN], viewers: [VERA] }));
    const [error, seen] = await look({ seen: [BEN, CAROL], out: [VERA] });
    expect(error).toBeNull();
    expect(seen).toEqual([BEN, CAROL, DAN]);
    expect((await peopleOf(own, "/members.json")).toSorted()).toEqual([BEN, DAN].toSorted());
    expect(await peopleOf(own, "/viewers.json")).toEqual([]);
  });

  it("takes over a role that the lost phone changed since, both ways", async () => {
    await write(own, listsOf({ members: [BEN], viewers: [VERA] }));
    await write(lost, listsOf({ members: [VERA] }));
    const kept = { key: BEN, name: "Ben", addedAt: 1, keptVersion: 7 };
    await write(lost, { "/viewers.json": { version: 1, viewers: { [BEN]: kept } } });
    const seen = [BEN, VERA];
    const [, after] = await look({ seen });
    expect(after).toEqual(seen);
    // Another list tells the caller that something changed.
    expect(after).not.toBe(seen);
    expect(await peopleOf(own, "/members.json")).toEqual([VERA]);
    expect(await read(own, "/viewers.json")).toEqual({ version: 1, viewers: { [BEN]: kept } });
    expect((await look({ seen }))[1]).toBe(seen);
  });

  it("changes no role of somebody who is out or off the list, or whose role was changed here", async () => {
    await write(own, listsOf({ members: [CAROL], viewers: [VERA] }));
    await write(lost, listsOf({ members: [VERA, BEN], viewers: [CAROL] }));
    const seen = [BEN, CAROL];
    expect((await look({ seen, out: [CAROL] }))[1]).toBe(seen);
    expect(await peopleOf(own, "/members.json")).toEqual([CAROL]);
    expect(await peopleOf(own, "/viewers.json")).toEqual([VERA]);
  });

  it("changes nothing when nobody is new", async () => {
    await write(own, listsOf({ members: [] }));
    await write(lost, listsOf({ members: [BEN] }));
    const version = own.version();
    const seen = [BEN];
    expect((await look({ seen }))[1]).toBe(seen);
    expect(own.version()).toBe(version);
  });

  it("hides the photos the lost phone deleted just before", async () => {
    const [first, second] = [1, 2].map((id) => ({
      [`${BEN}:${id}`]: { memberKey: BEN, removedAt: id },
    }));
    await write(own, {
      ...listsOf({ members: [BEN] }),
      "/removed.json": { version: 1, removed: first },
    });
    await write(lost, {
      ...listsOf({ members: [BEN] }),
      "/removed.json": { version: 1, removed: second },
    });
    await look({ seen: [BEN] });
    const removed = { ...first, ...second };
    expect(await read(own, "/removed.json")).toEqual({ version: 1, removed });
  });
});
