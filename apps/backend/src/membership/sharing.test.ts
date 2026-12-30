import { beforeEach, describe, expect, it } from "vite-plus/test";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world";
import type { Drive } from "../ports/drive-store";
import { DRIVE_PATH_MEMBERS, DRIVE_PATH_VIEWERS } from "./join";
import { parseRegistry, parseViewers, type RegistryFile, type ViewersFile } from "./records";
import { isSharingOffFor, setSharing, type SharingLists } from "./sharing";

const BEN = "be".repeat(32);
const ADA = "ad".repeat(32);
const CAL = "ca".repeat(32);

let drive: Drive;
/** The list that cannot be written now. */
let broken: string | undefined;
/** The paths written, in order. */
let written: string[];

beforeEach(async () => {
  const hub = createFakeHub();
  const own = await createFakeDriveStore({ hub, node: addFakeNode(hub) }).openOwn("album");
  broken = undefined;
  written = [];
  drive = {
    ...own,
    put(...args) {
      const [path] = args;
      if (path === broken) return Promise.reject(new Error("no space left on device"));
      written.push(path);
      return own.put(...args);
    },
  };
});

async function readLists(): Promise<SharingLists> {
  const [members, viewers] = await Promise.all(
    [DRIVE_PATH_MEMBERS, DRIVE_PATH_VIEWERS].map((path) => drive.readSmall(path, 100_000)),
  );
  return { registry: parseRegistry(members ?? null), viewers: parseViewers(viewers ?? null) };
}

interface WriteOptions {
  file: object;
}

async function write(path: string, options: WriteOptions): Promise<void> {
  await drive.put(path, Buffer.from(JSON.stringify({ version: 1, ...options.file })));
}

function registryOf(members: RegistryFile["members"]): RegistryFile {
  return { version: 1, members };
}

function viewersOf(viewers: ViewersFile["viewers"]): ViewersFile {
  return { version: 1, viewers };
}

interface MemberOptions {
  isSharingOff?: true;
  keptVersion?: number;
  color?: number;
}

function member(key: string, options: MemberOptions = {}) {
  return { key, name: "Member", addedAt: 1, ...options };
}

describe("isSharingOffFor", () => {
  it("is undefined when no key is on a list", () => {
    const none: SharingLists = { registry: registryOf({}), viewers: viewersOf({}) };
    expect(isSharingOffFor(none, { keys: [BEN] })).toBeUndefined();
  });

  it("is true when a listed key has Sharing off, also when another key has it on", () => {
    const oneOff: SharingLists = {
      registry: registryOf({ [BEN]: member(BEN, { isSharingOff: true }) }),
      viewers: viewersOf({ [ADA]: member(ADA) }),
    };
    expect(isSharingOffFor(oneOff, { keys: [ADA, BEN] })).toBe(true);
  });

  it("is false when every listed key has Sharing on", () => {
    const allOn: SharingLists = {
      registry: registryOf({ [BEN]: member(BEN) }),
      viewers: viewersOf({ [ADA]: member(ADA) }),
    };
    expect(isSharingOffFor(allOn, { keys: [BEN, ADA] })).toBe(false);
  });

  it("counts only the registry entry for a key on both lists", () => {
    const registryOn: SharingLists = {
      registry: registryOf({ [BEN]: member(BEN) }),
      viewers: viewersOf({ [BEN]: member(BEN, { isSharingOff: true }) }),
    };
    expect(isSharingOffFor(registryOn, { keys: [BEN] })).toBe(false);
    const registryOff: SharingLists = {
      registry: registryOf({ [BEN]: member(BEN, { isSharingOff: true }) }),
      viewers: viewersOf({ [BEN]: member(BEN) }),
    };
    expect(isSharingOffFor(registryOff, { keys: [BEN] })).toBe(true);
  });
});

describe("setSharing", () => {
  it("refuses a person on no list and writes nothing", async () => {
    const current = await readLists();
    const [error, result] = await setSharing(drive, { ...current, keys: [BEN], isOn: false });
    expect(error?.kind).toBe("no-such-member");
    expect(result).toBeNull();
    expect(written).toEqual([]);
  });

  it("sets isSharingOff on a Viewer and keeps every other field", async () => {
    await write(DRIVE_PATH_VIEWERS, {
      file: { viewers: { [BEN]: member(BEN, { keptVersion: 4, color: 3 }) } },
    });
    const [error, result] = await setSharing(drive, {
      ...(await readLists()),
      keys: [BEN],
      isOn: false,
    });
    expect(error).toBeNull();
    const expected = member(BEN, { keptVersion: 4, color: 3, isSharingOff: true });
    expect({
      returned: result?.viewers.viewers[BEN],
      stored: (await readLists()).viewers.viewers[BEN],
    }).toEqual({ returned: expected, stored: expected });
  });

  it("removes the field again when turned on, and keeps the other fields", async () => {
    await write(DRIVE_PATH_MEMBERS, {
      file: { members: { [BEN]: member(BEN, { isSharingOff: true, color: 2 }) } },
    });
    const [error, result] = await setSharing(drive, {
      ...(await readLists()),
      keys: [BEN],
      isOn: true,
    });
    expect(error).toBeNull();
    const expected = member(BEN, { color: 2 });
    expect({
      returned: result?.registry.members[BEN],
      stored: (await readLists()).registry.members[BEN],
    }).toEqual({ returned: expected, stored: expected });
  });

  it("changes the entries on both lists for a key on both", async () => {
    await write(DRIVE_PATH_MEMBERS, { file: { members: { [BEN]: member(BEN) } } });
    await write(DRIVE_PATH_VIEWERS, { file: { viewers: { [BEN]: member(BEN) } } });
    const [error] = await setSharing(drive, { ...(await readLists()), keys: [BEN], isOn: false });
    expect(error).toBeNull();
    const after = await readLists();
    expect({ registry: after.registry.members, viewers: after.viewers.viewers }).toEqual({
      registry: { [BEN]: member(BEN, { isSharingOff: true }) },
      viewers: { [BEN]: member(BEN, { isSharingOff: true }) },
    });
  });

  it("does not write a list in which nothing changes", async () => {
    await write(DRIVE_PATH_MEMBERS, { file: { members: { [BEN]: member(BEN) } } });
    await write(DRIVE_PATH_VIEWERS, {
      file: { viewers: { [ADA]: member(ADA, { isSharingOff: true }) } },
    });
    written = [];
    const current = await readLists();
    const [error, result] = await setSharing(drive, {
      ...current,
      keys: [BEN, ADA],
      isOn: true,
    });
    expect(error).toBeNull();
    expect(written).toEqual([DRIVE_PATH_VIEWERS]);
    expect(result?.registry).toBe(current.registry);
  });

  it("returns a write that throws as write-failed", async () => {
    await write(DRIVE_PATH_MEMBERS, { file: { members: { [BEN]: member(BEN) } } });
    broken = DRIVE_PATH_MEMBERS;
    const [error, result] = await setSharing(drive, {
      ...(await readLists()),
      keys: [BEN],
      isOn: false,
    });
    expect(error?.kind).toBe("write-failed");
    expect(result).toBeNull();
  });

  it("returns the lists as they are now when done", async () => {
    await write(DRIVE_PATH_VIEWERS, { file: { viewers: { [CAL]: member(CAL) } } });
    const [error, result] = await setSharing(drive, {
      ...(await readLists()),
      keys: [CAL],
      isOn: false,
    });
    expect(error).toBeNull();
    expect(result).toEqual(await readLists());
    expect(result && isSharingOffFor(result, { keys: [CAL] })).toBe(true);
  });
});
