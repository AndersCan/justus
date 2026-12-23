import { describe, expect, it } from "vite-plus/test";
import { err, ErrorCode, ok } from "@ekrooh/bare/core";
import { fakePorts, IDENTITY, KEY, OTHER_KEY, readJson } from "../../test/members/fake-ports.ts";
import { type Leaving, takeOffLists, type TakeOffOptions } from "./take-off-lists.ts";
import type { Drive } from "../ports/drive-store.ts";
import { DRIVE_PATH_REMOVED } from "../albums/removed-people.ts";
import { PhotoError } from "../photo-error.ts";

const LEAVING: Leaving = { name: "Nils", ids: new Set(["photo-1"]) };
const VIEWERS: TakeOffOptions["viewers"] = {
  [KEY]: { key: KEY, name: "Nils", addedAt: 5 },
  [OTHER_KEY]: { key: OTHER_KEY, name: "Sara", addedAt: 6 },
};
const MEMBERS = { version: 1, members: { [KEY]: { key: KEY, name: "Nils", addedAt: 5 } } };
const CHANGED = `changed:${JSON.stringify({ cause: "enroll", memberKey: KEY })}`;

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

/** Puts the Collaborators registry with the person listed on the album drive. */
async function seedMembers(drive: Drive): Promise<void> {
  await drive.put("/members.json", Buffer.from(JSON.stringify(MEMBERS)));
}

describe("takeOffLists contract", () => {
  it("marks the Remove as owed when the person is listed as a Collaborator", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    await seedMembers(ports.folderDrive);
    const result = await takeOffLists(ports, take({ isMember: true, removedName: "Nils" }));
    expect(world.calls).toEqual([
      `identityOf:${KEY}`,
      `markMoveOwed:${KEY}`,
      `leaving:${KEY}`,
      "clearAnswer:none",
      `noteUnknownRemoval:${KEY}:Nils`,
      "noteFormer:Nils:none",
      `denyForSession:${KEY}`,
      `finishRemove:${KEY}`,
      "refreshMembers",
      CHANGED,
    ]);
    expect(result).toEqual(ok({ ok: true }));
  });

  it("clears the person's accepted answer at the take-off, before the Remove ends", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    world.identity = IDENTITY;
    await seedMembers(ports.folderDrive);
    await takeOffLists(ports, take({ isMember: true, removedName: "Nils" }));
    const cleared = world.calls.indexOf(`clearAnswer:${IDENTITY}`);
    expect(cleared).toBeGreaterThan(-1);
    expect(cleared).toBeLessThan(world.calls.indexOf(`finishRemove:${KEY}`));
  });

  it("marks the Remove as owed when the person is listed as a Viewer", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    const result = await takeOffLists(
      ports,
      take({ isViewer: true, removedName: "Nils", viewers: VIEWERS }),
    );
    expect(world.calls).toEqual([
      `identityOf:${KEY}`,
      `markMoveOwed:${KEY}`,
      `leaving:${KEY}`,
      `keepViewers:${OTHER_KEY}`,
      "clearAnswer:none",
      `noteUnknownRemoval:${KEY}:Nils`,
      "noteFormer:Nils:none",
      `denyForSession:${KEY}`,
      `finishRemove:${KEY}`,
      "refreshMembers",
      CHANGED,
    ]);
    expect(result).toEqual(ok({ ok: true }));
  });

  it("does not mark the Remove owed when neither list holds the person and nothing is owed", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    const result = await takeOffLists(ports, take({ viewers: VIEWERS }));
    expect(world.calls).toEqual([
      `identityOf:${KEY}`,
      `leaving:${KEY}`,
      "clearAnswer:none",
      `denyForSession:${KEY}`,
      `finishRemove:${KEY}`,
      "refreshMembers",
      CHANGED,
    ]);
    expect(result).toEqual(ok({ ok: true }));
    expect(await readJson(ports.folderDrive, { path: "/members.json" })).toEqual(undefined);
    expect(await readJson(ports.folderDrive, { path: "/viewers.json" })).toEqual(undefined);
  });

  it("passes no leaver to the former list when the owed person holds no photos", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = undefined;
    const result = await takeOffLists(ports, take({ owed: true }));
    expect(world.calls).toEqual([
      `identityOf:${KEY}`,
      `leaving:${KEY}`,
      "clearAnswer:none",
      "noteFormer:none:none",
      `denyForSession:${KEY}`,
      `finishRemove:${KEY}`,
      "refreshMembers",
      CHANGED,
    ]);
    expect(result).toEqual(ok({ ok: true }));
  });

  it("notes an owed person as removed on the album drive", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    const result = await takeOffLists(ports, take({ owed: true }));
    expect(world.calls).toEqual([
      `identityOf:${KEY}`,
      `leaving:${KEY}`,
      "clearAnswer:none",
      "noteFormer:Nils:none",
      `denyForSession:${KEY}`,
      `finishRemove:${KEY}`,
      "refreshMembers",
      CHANGED,
    ]);
    expect(result).toEqual(ok({ ok: true }));
    expect(await readJson(ports.folderDrive, { path: DRIVE_PATH_REMOVED })).toEqual({
      version: 1,
      keys: [KEY],
      people: [{ key: KEY }],
    });
  });

  it("returns NOT_FOUND 'No such member' and clears the owed Remove when the Collaborator is not in the registry", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    const result = await takeOffLists(ports, take({ isMember: true, removedName: "Nils" }));
    expect(world.calls).toEqual([
      `identityOf:${KEY}`,
      `markMoveOwed:${KEY}`,
      `leaving:${KEY}`,
      `clearMoveOwed:${KEY}`,
    ]);
    expect(result).toEqual(err(PhotoError.NOT_FOUND, "No such member"));
  });

  it("throws the write error and clears the owed Remove when the registry cannot be written", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    await seedMembers(ports.folderDrive);
    world.failPutOn = "/members.json";
    await expect(
      takeOffLists(ports, take({ isMember: true, removedName: "Nils" })),
    ).rejects.toThrow("disk full");
    expect(world.calls).toEqual([
      `identityOf:${KEY}`,
      `markMoveOwed:${KEY}`,
      `leaving:${KEY}`,
      `clearMoveOwed:${KEY}`,
    ]);
  });

  it("takes the Collaborator out of the album registry", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    await seedMembers(ports.folderDrive);
    const result = await takeOffLists(ports, take({ isMember: true, removedName: "Nils" }));
    expect(await readJson(ports.folderDrive, { path: "/members.json" })).toEqual({
      version: 1,
      members: {},
    });
    expect(result).toEqual(ok({ ok: true }));
  });

  it("takes a person on both lists off the Collaborators list and then the Viewers list", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    await seedMembers(ports.folderDrive);
    const result = await takeOffLists(
      ports,
      take({ isMember: true, isViewer: true, removedName: "Nils", viewers: VIEWERS }),
    );
    expect(world.calls).toEqual([
      `identityOf:${KEY}`,
      `markMoveOwed:${KEY}`,
      `leaving:${KEY}`,
      `keepViewers:${OTHER_KEY}`,
      "clearAnswer:none",
      `noteUnknownRemoval:${KEY}:Nils`,
      "noteFormer:Nils:none",
      `denyForSession:${KEY}`,
      `finishRemove:${KEY}`,
      "refreshMembers",
      CHANGED,
    ]);
    expect(result).toEqual(ok({ ok: true }));
  });

  it("keeps the Remove owed when the Viewers write fails after the Collaborators list was written", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    await seedMembers(ports.folderDrive);
    world.failPutOn = "/viewers.json";
    const result = await takeOffLists(
      ports,
      take({ isMember: true, isViewer: true, removedName: "Nils", viewers: VIEWERS }),
    );
    expect(world.calls).toEqual([`identityOf:${KEY}`, `markMoveOwed:${KEY}`, `leaving:${KEY}`]);
    expect(result).toEqual(err(ErrorCode.HOST_ERROR, "Cannot remove: disk full"));
  });

  it("returns HOST_ERROR 'Cannot remove: No such Viewer' and clears the owed Remove when the Viewer is not on the list", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    const result = await takeOffLists(ports, take({ isViewer: true, removedName: "Nils" }));
    expect(world.calls).toEqual([
      `identityOf:${KEY}`,
      `markMoveOwed:${KEY}`,
      `leaving:${KEY}`,
      `clearMoveOwed:${KEY}`,
    ]);
    expect(result).toEqual(err(ErrorCode.HOST_ERROR, "Cannot remove: No such Viewer"));
  });

  it("returns HOST_ERROR and clears the owed Remove when the Viewers list cannot be written", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    world.failPutOn = "/viewers.json";
    const result = await takeOffLists(
      ports,
      take({ isViewer: true, removedName: "Nils", viewers: VIEWERS }),
    );
    expect(world.calls).toEqual([
      `identityOf:${KEY}`,
      `markMoveOwed:${KEY}`,
      `leaving:${KEY}`,
      `clearMoveOwed:${KEY}`,
    ]);
    expect(result).toEqual(err(ErrorCode.HOST_ERROR, "Cannot remove: disk full"));
  });

  it("returns HOST_ERROR and keeps the Remove owed when the person cannot be noted as removed", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    await seedMembers(ports.folderDrive);
    world.failPutOn = DRIVE_PATH_REMOVED;
    const result = await takeOffLists(ports, take({ isMember: true, removedName: "Nils" }));
    expect(world.calls).toEqual([`identityOf:${KEY}`, `markMoveOwed:${KEY}`, `leaving:${KEY}`]);
    expect(result).toEqual(err(ErrorCode.HOST_ERROR, "Cannot remove: disk full"));
  });

  it("notes the removal with the identity and the name it held when both are known", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    world.identity = IDENTITY;
    await seedMembers(ports.folderDrive);
    const result = await takeOffLists(ports, take({ isMember: true, removedName: "Nils" }));
    expect(world.calls).toEqual([
      `identityOf:${KEY}`,
      `markMoveOwed:${KEY}`,
      `leaving:${KEY}`,
      `clearAnswer:${IDENTITY}`,
      `noteRemoval:${IDENTITY}:Nils`,
      `noteFormer:Nils:${IDENTITY}`,
      `denyForSession:${KEY}`,
      `finishRemove:${KEY}`,
      "refreshMembers",
      CHANGED,
    ]);
    expect(result).toEqual(ok({ ok: true }));
  });

  it("does not note a removal when the name it held is unknown", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    world.identity = IDENTITY;
    const result = await takeOffLists(ports, take({ owed: true, removedName: undefined }));
    expect(world.calls).toEqual([
      `identityOf:${KEY}`,
      `leaving:${KEY}`,
      `clearAnswer:${IDENTITY}`,
      `noteFormer:Nils:${IDENTITY}`,
      `denyForSession:${KEY}`,
      `finishRemove:${KEY}`,
      "refreshMembers",
      CHANGED,
    ]);
    expect(result).toEqual(ok({ ok: true }));
  });

  it("returns HOST_ERROR with the reason when the Remove cannot be finished", async () => {
    const { world, ports } = await fakePorts();
    world.leaving = LEAVING;
    world.moveFailure = "Album is busy";
    await seedMembers(ports.folderDrive);
    const result = await takeOffLists(ports, take({ isMember: true, removedName: "Nils" }));
    expect(world.calls).toEqual([
      `identityOf:${KEY}`,
      `markMoveOwed:${KEY}`,
      `leaving:${KEY}`,
      "clearAnswer:none",
      `noteUnknownRemoval:${KEY}:Nils`,
      "noteFormer:Nils:none",
      `denyForSession:${KEY}`,
      `finishRemove:${KEY}`,
    ]);
    expect(result).toEqual(err(ErrorCode.HOST_ERROR, "Cannot remove: Album is busy"));
  });

  it("counts an empty reason as no failure", async () => {
    const { world, ports } = await fakePorts();
    world.moveFailure = "";
    await seedMembers(ports.folderDrive);
    const result = await takeOffLists(ports, take({ isMember: true, removedName: "Nils" }));
    expect(result).toEqual(ok({ ok: true }));
  });
});
