import { describe, expect, it } from "vite-plus/test";
import { err, ErrorCode, ok } from "@ekrooh/bare/core";
import { fakePorts, IDENTITY, KEY, OTHER_KEY } from "../../test/members/fake-ports.ts";
import { PhotoError } from "../photo-error.ts";
import { removeMember } from "./remove-member.ts";

/** KEY on the Collaborators list, written to the album drive too, with a known identity. */
async function collaborator() {
  const fixture = await fakePorts();
  const { world, ports } = fixture;
  world.registry = { version: 1, members: { [KEY]: { key: KEY, name: "Nils", addedAt: 1 } } };
  await ports.folderDrive.put("/members.json", Buffer.from(JSON.stringify(world.registry)));
  world.identity = IDENTITY;
  world.leaving = { name: "Nils", ids: new Set(["photo-1"]) };
  return fixture;
}

describe("removeMember contract", () => {
  it("returns NOT_CREATOR ahead of HANDOVER_REFUSED and INVALID_KEY when the phone is not the Admin", async () => {
    const { world, ports } = await fakePorts();
    const result = await removeMember(ports, {
      memberKey: "not-a-key",
      isAdmin: false,
      handedOver: true,
    });
    expect(result).toEqual(err(PhotoError.NOT_CREATOR, "Only the Admin can remove a member"));
    expect(world.calls).toEqual([]);
  });

  it("returns NOT_CREATOR when the phone is not the Admin", async () => {
    const { world, ports } = await fakePorts();
    const result = await removeMember(ports, {
      memberKey: KEY,
      isAdmin: false,
      handedOver: false,
    });
    expect(result).toEqual(err(PhotoError.NOT_CREATOR, "Only the Admin can remove a member"));
    expect(world.calls).toEqual([]);
  });

  it("returns HANDOVER_REFUSED when the album has been handed over", async () => {
    const { world, ports } = await fakePorts();
    const result = await removeMember(ports, {
      memberKey: KEY,
      isAdmin: true,
      handedOver: true,
    });
    expect(result).toEqual(err(PhotoError.HANDOVER_REFUSED, "The album has been handed over"));
    expect(world.calls).toEqual([]);
  });

  it("returns HANDOVER_REFUSED ahead of INVALID_KEY when the album has been handed over", async () => {
    const { world, ports } = await fakePorts();
    const result = await removeMember(ports, {
      memberKey: "not-a-key",
      isAdmin: true,
      handedOver: true,
    });
    expect(result).toEqual(err(PhotoError.HANDOVER_REFUSED, "The album has been handed over"));
    expect(world.calls).toEqual([]);
  });

  it("returns INVALID_KEY when the member key is 63 hex characters long", async () => {
    const { world, ports } = await fakePorts();
    const result = await removeMember(ports, {
      memberKey: "a".repeat(63),
      isAdmin: true,
      handedOver: false,
    });
    expect(result).toEqual(err(PhotoError.INVALID_KEY, "Member key must be a 64-char hex key"));
    expect(world.calls).toEqual([]);
  });

  it("returns INVALID_KEY when the member key is 65 hex characters long", async () => {
    const { world, ports } = await fakePorts();
    const result = await removeMember(ports, {
      memberKey: "a".repeat(65),
      isAdmin: true,
      handedOver: false,
    });
    expect(result).toEqual(err(PhotoError.INVALID_KEY, "Member key must be a 64-char hex key"));
    expect(world.calls).toEqual([]);
  });

  it("returns INVALID_KEY when the member key has a character that is not hex", async () => {
    const { world, ports } = await fakePorts();
    const result = await removeMember(ports, {
      memberKey: "g".repeat(64),
      isAdmin: true,
      handedOver: false,
    });
    expect(result).toEqual(err(PhotoError.INVALID_KEY, "Member key must be a 64-char hex key"));
    expect(world.calls).toEqual([]);
  });

  it("accepts an upper-case member key and passes its lower-case form to every port", async () => {
    const { world, ports } = await collaborator();
    const result = await removeMember(ports, {
      memberKey: KEY.toUpperCase(),
      isAdmin: true,
      handedOver: false,
    });
    expect(result).toEqual(ok({ ok: true }));
    expect(world.calls).toEqual([
      "refreshViewers",
      "readRegistry",
      `identityOf:${KEY}`,
      `markMoveOwed:${KEY}`,
      `leaving:${KEY}`,
      `clearAnswer:${IDENTITY}`,
      `noteRemoval:${IDENTITY}:Nils`,
      `noteFormer:Nils:${IDENTITY}`,
      `denyForSession:${KEY}`,
      `finishRemove:${KEY}`,
      "refreshMembers",
      `changed:{"cause":"enroll","memberKey":"${KEY}"}`,
    ]);
  });

  it("returns INVALID_KEY when the member key is this phone's own drive key", async () => {
    const { world, ports } = await fakePorts();
    world.selfKeys = [KEY];
    const result = await removeMember(ports, {
      memberKey: KEY,
      isAdmin: true,
      handedOver: false,
    });
    expect(result).toEqual(err(PhotoError.INVALID_KEY, "You cannot remove yourself"));
    expect(world.calls).toEqual([]);
  });

  it("returns INVALID_KEY when this phone's own drive key is given in upper case", async () => {
    const { world, ports } = await fakePorts();
    world.selfKeys = [KEY];
    const result = await removeMember(ports, {
      memberKey: KEY.toUpperCase(),
      isAdmin: true,
      handedOver: false,
    });
    expect(result).toEqual(err(PhotoError.INVALID_KEY, "You cannot remove yourself"));
    expect(world.calls).toEqual([]);
  });

  it("returns NOT_FOUND when no list holds the key and it is not moving or owed", async () => {
    const { world, ports } = await fakePorts();
    const result = await removeMember(ports, {
      memberKey: KEY,
      isAdmin: true,
      handedOver: false,
    });
    expect(result).toEqual(err(PhotoError.NOT_FOUND, "No such member"));
    expect(world.calls).toEqual(["refreshViewers", "readRegistry"]);
  });

  it("takes off a key that is still following an earlier move of the album, with their open invitations", async () => {
    const { world, ports } = await fakePorts();
    world.moving = [KEY];
    const result = await removeMember(ports, {
      memberKey: KEY,
      isAdmin: true,
      handedOver: false,
    });
    expect(result).toEqual(ok({ ok: true }));
    expect(world.calls).toEqual([
      "refreshViewers",
      "readRegistry",
      `identityOf:${KEY}`,
      `leaving:${KEY}`,
      "clearAnswer:none",
      `denyForSession:${KEY}`,
      `finishRemove:${KEY}`,
      "refreshMembers",
      `changed:{"cause":"enroll","memberKey":"${KEY}"}`,
    ]);
  });

  it("takes off a key whose Remove is owed, and skips the removal note when no list names it", async () => {
    const { world, ports } = await fakePorts();
    world.owed = [KEY];
    world.identity = IDENTITY;
    world.leaving = { name: "Nils", ids: new Set() };
    const result = await removeMember(ports, {
      memberKey: KEY,
      isAdmin: true,
      handedOver: false,
    });
    expect(result).toEqual(ok({ ok: true }));
    expect(world.calls).toEqual([
      "refreshViewers",
      "readRegistry",
      `identityOf:${KEY}`,
      `leaving:${KEY}`,
      `clearAnswer:${IDENTITY}`,
      `noteFormer:Nils:${IDENTITY}`,
      `denyForSession:${KEY}`,
      `finishRemove:${KEY}`,
      "refreshMembers",
      `changed:{"cause":"enroll","memberKey":"${KEY}"}`,
    ]);
  });

  it("takes a Collaborator off the lists, noting the removal and the former member", async () => {
    const { world, ports } = await collaborator();
    const result = await removeMember(ports, {
      memberKey: KEY,
      isAdmin: true,
      handedOver: false,
    });
    expect(result).toEqual(ok({ ok: true }));
    expect(world.calls).toEqual([
      "refreshViewers",
      "readRegistry",
      `identityOf:${KEY}`,
      `markMoveOwed:${KEY}`,
      `leaving:${KEY}`,
      `clearAnswer:${IDENTITY}`,
      `noteRemoval:${IDENTITY}:Nils`,
      `noteFormer:Nils:${IDENTITY}`,
      `denyForSession:${KEY}`,
      `finishRemove:${KEY}`,
      "refreshMembers",
      `changed:{"cause":"enroll","memberKey":"${KEY}"}`,
    ]);
  });

  it("notes the removal by drive key when the identity of the Collaborator is unknown", async () => {
    const { world, ports } = await collaborator();
    world.identity = undefined;
    const result = await removeMember(ports, {
      memberKey: KEY,
      isAdmin: true,
      handedOver: false,
    });
    expect(result).toEqual(ok({ ok: true }));
    expect(world.calls).toEqual([
      "refreshViewers",
      "readRegistry",
      `identityOf:${KEY}`,
      `markMoveOwed:${KEY}`,
      `leaving:${KEY}`,
      "clearAnswer:none",
      `noteUnknownRemoval:${KEY}:Nils`,
      "noteFormer:Nils:none",
      `denyForSession:${KEY}`,
      `finishRemove:${KEY}`,
      "refreshMembers",
      `changed:{"cause":"enroll","memberKey":"${KEY}"}`,
    ]);
  });

  it("removes a Viewer from the Viewers list and keeps the other viewers", async () => {
    const { world, ports } = await fakePorts();
    world.viewers = {
      [KEY]: { key: KEY, name: "Mira", addedAt: 1 },
      [OTHER_KEY]: { key: OTHER_KEY, name: "Olle", addedAt: 1 },
    };
    world.identity = IDENTITY;
    world.leaving = { name: "Mira", ids: new Set() };
    const result = await removeMember(ports, {
      memberKey: KEY,
      isAdmin: true,
      handedOver: false,
    });
    expect(result).toEqual(ok({ ok: true }));
    expect(world.calls).toEqual([
      "refreshViewers",
      "readRegistry",
      `identityOf:${KEY}`,
      `markMoveOwed:${KEY}`,
      `leaving:${KEY}`,
      `keepViewers:${OTHER_KEY}`,
      `clearAnswer:${IDENTITY}`,
      `noteRemoval:${IDENTITY}:Mira`,
      `noteFormer:Mira:${IDENTITY}`,
      `denyForSession:${KEY}`,
      `finishRemove:${KEY}`,
      "refreshMembers",
      `changed:{"cause":"enroll","memberKey":"${KEY}"}`,
    ]);
  });

  it("takes a person on both lists off both lists, named as the Collaborators list names them", async () => {
    const { world, ports } = await collaborator();
    world.viewers = { [KEY]: { key: KEY, name: "Mira", addedAt: 1 } };
    const result = await removeMember(ports, {
      memberKey: KEY,
      isAdmin: true,
      handedOver: false,
    });
    expect(result).toEqual(ok({ ok: true }));
    expect(world.calls).toEqual([
      "refreshViewers",
      "readRegistry",
      `identityOf:${KEY}`,
      `markMoveOwed:${KEY}`,
      `leaving:${KEY}`,
      "keepViewers:",
      `clearAnswer:${IDENTITY}`,
      `noteRemoval:${IDENTITY}:Nils`,
      `noteFormer:Nils:${IDENTITY}`,
      `denyForSession:${KEY}`,
      `finishRemove:${KEY}`,
      "refreshMembers",
      `changed:{"cause":"enroll","memberKey":"${KEY}"}`,
    ]);
  });

  it("clears the owed Remove and returns NOT_FOUND when the album drive has no such member", async () => {
    const { world, ports } = await fakePorts();
    world.registry = { version: 1, members: { [KEY]: { key: KEY, name: "Nils", addedAt: 1 } } };
    await ports.folderDrive.put(
      "/members.json",
      Buffer.from(JSON.stringify({ version: 1, members: {} })),
    );
    const result = await removeMember(ports, {
      memberKey: KEY,
      isAdmin: true,
      handedOver: false,
    });
    expect(result).toEqual(err(PhotoError.NOT_FOUND, "No such member"));
    expect(world.calls).toEqual([
      "refreshViewers",
      "readRegistry",
      `identityOf:${KEY}`,
      `markMoveOwed:${KEY}`,
      `leaving:${KEY}`,
      `clearMoveOwed:${KEY}`,
    ]);
  });

  it("rethrows an album write failure and clears the owed Remove", async () => {
    const { world, ports } = await collaborator();
    world.failPutOn = "/members.json";
    await expect(
      removeMember(ports, { memberKey: KEY, isAdmin: true, handedOver: false }),
    ).rejects.not.toThrow("skeleton-notimplemented");
    expect(world.calls).toEqual([
      "refreshViewers",
      "readRegistry",
      `identityOf:${KEY}`,
      `markMoveOwed:${KEY}`,
      `leaving:${KEY}`,
      `clearMoveOwed:${KEY}`,
    ]);
  });

  it("returns HOST_ERROR with the reason the Remove is unfinished and stops before refreshing members", async () => {
    const { world, ports } = await collaborator();
    world.moveFailure = "relay offline";
    const result = await removeMember(ports, {
      memberKey: KEY,
      isAdmin: true,
      handedOver: false,
    });
    expect(result).toEqual(err(ErrorCode.HOST_ERROR, "Cannot remove: relay offline"));
    expect(world.calls).toEqual([
      "refreshViewers",
      "readRegistry",
      `identityOf:${KEY}`,
      `markMoveOwed:${KEY}`,
      `leaving:${KEY}`,
      `clearAnswer:${IDENTITY}`,
      `noteRemoval:${IDENTITY}:Nils`,
      `noteFormer:Nils:${IDENTITY}`,
      `denyForSession:${KEY}`,
      `finishRemove:${KEY}`,
    ]);
  });
});
