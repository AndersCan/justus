import { afterEach, describe, expect, it } from "vite-plus/test";
import { err, ErrorCode, ok } from "@ekrooh/bare/core";
import { fakePorts, IDENTITY, KEY, OTHER_KEY, readJson } from "../../test/members/fake-ports.ts";
import {
  type Leaving,
  type MarkRemovalOptions,
  takeOffLists,
  type TakeOffOptions,
} from "./take-off-lists.ts";
import type { Drive } from "../ports/drive-store.ts";
import { DRIVE_PATH_REMOVED } from "../albums/removed-people.ts";

const LEAVING: Leaving = { name: "Nils", ids: new Set(["photo-1"]) };
const VIEWERS: TakeOffOptions["viewers"] = {
  [KEY]: { key: KEY, name: "Nils", addedAt: 5 },
  [OTHER_KEY]: { key: OTHER_KEY, name: "Sara", addedAt: 6 },
};

/** Options for one person; anything not given is false, undefined or empty. */
function take(overrides: Partial<TakeOffOptions>): TakeOffOptions {
  return {
    memberKey: KEY,
    isMember: false,
    isViewer: false,
    owed: false,
    removedName: undefined,
    viewers: {},
    ...overrides,
  };
}

interface SeedMembersOptions {
  /** Drive keys listed as Collaborators. */
  keys: string[];
}

/** Puts the Collaborators registry on the album drive with the given members. */
async function seedMembers(drive: Drive, options: SeedMembersOptions): Promise<void> {
  const members = Object.fromEntries(
    options.keys.map((key) => [key, { key, name: "Nils", addedAt: 5 }]),
  );
  await drive.put("/members.json", Buffer.from(JSON.stringify({ version: 1, members })));
}

const realNow = Date.now;

afterEach(() => {
  Date.now = realNow;
});

describe("takeOffLists", () => {
  it("notes the removal by drive key when the identity is unknown", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    await seedMembers(ports.folderDrive, { keys: [KEY] });
    const result = await takeOffLists(ports, take({ isMember: true, removedName: "Nils" }));
    expect(world.calls).toEqual([
      `identityOf:${KEY}`,
      `markMoveOwed:${KEY}:none:Nils`,
      `leaving:${KEY}`,
      "clearAnswer:none",
      "noteFormer:Nils:none",
      `denyForSession:${KEY}`,
      `finishRemove:${KEY}`,
      "refreshMembers",
      `changed:${JSON.stringify({ cause: "enroll", memberKey: KEY })}`,
    ]);
    expect(result).toEqual(ok({ ok: true }));
  });

  it("saves the removal with who, their name and the time it happens", async () => {
    Date.now = () => 1234;
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    world.identity = IDENTITY;
    await seedMembers(ports.folderDrive, { keys: [KEY] });
    const notes: MarkRemovalOptions[] = [];
    await takeOffLists(
      { ...ports, markMoveOwed: (_key, removal) => notes.push(removal) },
      take({ isMember: true, removedName: "Nils" }),
    );
    expect(notes).toEqual([{ identity: IDENTITY, name: "Nils", at: 1234 }]);
  });

  it("keeps only the other Viewers on the list it writes", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    await takeOffLists(ports, take({ isViewer: true, removedName: "Nils", viewers: VIEWERS }));
    expect(world.viewers).toEqual({ [OTHER_KEY]: VIEWERS[OTHER_KEY] });
  });

  it("keeps the other Collaborators when one is taken out", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    await seedMembers(ports.folderDrive, { keys: [KEY, OTHER_KEY] });
    await takeOffLists(ports, take({ isMember: true, removedName: "Nils" }));
    expect(await readJson(ports.folderDrive, { path: "/members.json" })).toEqual({
      version: 1,
      members: { [OTHER_KEY]: { key: OTHER_KEY, name: "Nils", addedAt: 5 } },
    });
  });

  it("returns the note's reason and keeps the Remove owed when the removed note cannot be written", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    world.failPutOn = DRIVE_PATH_REMOVED;
    const result = await takeOffLists(ports, take({ owed: true }));
    expect(world.calls).toEqual([`identityOf:${KEY}`, `leaving:${KEY}`]);
    expect(result).toEqual(err(ErrorCode.HOST_ERROR, "Cannot remove: disk full"));
  });

  it("returns the write failure as the reason when the Viewers list cannot be written", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    world.failPutOn = "/viewers.json";
    const result = await takeOffLists(
      ports,
      take({ isViewer: true, removedName: "Nils", viewers: VIEWERS }),
    );
    expect(result).toEqual(err(ErrorCode.HOST_ERROR, "Cannot remove: disk full"));
  });

  it("returns the reason unchanged when the Remove cannot be finished", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    world.moveFailure = "Album is busy";
    await seedMembers(ports.folderDrive, { keys: [KEY] });
    const result = await takeOffLists(ports, take({ isMember: true, removedName: "Nils" }));
    expect(result).toEqual(err(ErrorCode.HOST_ERROR, "Cannot remove: Album is busy"));
  });

  it("writes nothing when the list of removed people cannot be read", async () => {
    const { world, ports } = await fakePorts();
    await seedMembers(ports.folderDrive, { keys: [KEY] });
    await ports.folderDrive.put(DRIVE_PATH_REMOVED, Buffer.from("{not json"));
    const before = ports.folderDrive.version();
    const result = await takeOffLists(ports, take({ isMember: true, removedName: "Nils" }));
    expect(result).toEqual(
      err(ErrorCode.HOST_ERROR, "Cannot remove: the list of removed people cannot be read"),
    );
    expect(ports.folderDrive.version()).toBe(before);
    expect(world.calls).toEqual([]);
  });

  it("notes who the person is on the album drive and ends the Remove with it", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    world.identity = IDENTITY;
    await seedMembers(ports.folderDrive, { keys: [KEY] });
    const ended: Array<string | undefined> = [];
    await takeOffLists(
      {
        ...ports,
        finishRemove: (_key, options) => {
          ended.push(options.identity);
          return Promise.resolve(undefined);
        },
      },
      take({ isMember: true, removedName: "Nils" }),
    );
    expect(await readJson(ports.folderDrive, { path: DRIVE_PATH_REMOVED })).toEqual({
      version: 1,
      keys: [KEY],
      people: [{ key: KEY, identity: IDENTITY }],
    });
    expect(ended).toEqual([IDENTITY]);
  });
});
