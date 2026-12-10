import { describe, expect, it } from "vite-plus/test";
import { err, ErrorCode, ok } from "@ekrooh/bare/core";
import { fakePorts, IDENTITY, KEY, OTHER_KEY } from "../../test/members/fake-ports.ts";
import { PhotoError } from "../photo-error.ts";
import { removeMember } from "./remove-member.ts";

/** KEY on the Collaborators list and on the album drive, with a known identity. */
async function collaborator() {
  const fixture = await fakePorts();
  const { world, ports } = fixture;
  world.registry = { version: 1, members: { [KEY]: { key: KEY, name: "Nils", addedAt: 1 } } };
  await ports.folderDrive.put("/members.json", Buffer.from(JSON.stringify(world.registry)));
  world.identity = IDENTITY;
  world.leaving = { name: "Nils", ids: new Set() };
  return fixture;
}

describe("removeMember", () => {
  it("passes the Admin check before the handover and key checks", async () => {
    const { world, ports } = await fakePorts();
    const result = await removeMember(ports, {
      memberKey: "x",
      isAdmin: false,
      handedOver: false,
    });
    expect(result).toEqual(err(PhotoError.NOT_CREATOR, "Only the Admin can remove a member"));
    expect(world.calls).toEqual([]);
  });

  it("returns INVALID_KEY for an empty member key", async () => {
    const { world, ports } = await fakePorts();
    const result = await removeMember(ports, {
      memberKey: "",
      isAdmin: true,
      handedOver: false,
    });
    expect(result).toEqual(err(PhotoError.INVALID_KEY, "Member key must be a 64-char hex key"));
    expect(world.calls).toEqual([]);
  });

  it("returns INVALID_KEY for a 64-character key with a space in it", async () => {
    const { world, ports } = await fakePorts();
    const result = await removeMember(ports, {
      memberKey: " " + "a".repeat(63),
      isAdmin: true,
      handedOver: false,
    });
    expect(result).toEqual(err(PhotoError.INVALID_KEY, "Member key must be a 64-char hex key"));
    expect(world.calls).toEqual([]);
  });

  it("returns INVALID_KEY for a non-hex key without reading any list", async () => {
    const { world, ports } = await fakePorts();
    world.registry = { version: 1, members: { [KEY]: { key: KEY, name: "Nils", addedAt: 1 } } };
    const result = await removeMember(ports, {
      memberKey: "z".repeat(64),
      isAdmin: true,
      handedOver: false,
    });
    expect(result).toEqual(err(PhotoError.INVALID_KEY, "Member key must be a 64-char hex key"));
    expect(world.calls).toEqual([]);
  });

  it("accepts mixed-case hex and passes the lower-case key to the ports", async () => {
    const { world, ports } = await fakePorts();
    world.moving = [KEY];
    const result = await removeMember(ports, {
      memberKey: "A".repeat(32) + "a".repeat(32),
      isAdmin: true,
      handedOver: false,
    });
    expect(result).toEqual(ok({ ok: true }));
    expect(world.calls).toEqual([
      "refreshViewers",
      "readRegistry",
      `leaving:${KEY}`,
      `denyForSession:${KEY}`,
      `moveAfterRemove:${KEY}`,
      "refreshMembers",
      `changed:{"cause":"enroll","memberKey":"${KEY}"}`,
    ]);
  });

  it("returns NOT_FOUND when another person is listed but this key is not", async () => {
    const { world, ports } = await fakePorts();
    world.viewers = { [OTHER_KEY]: { key: OTHER_KEY, name: "Olle", addedAt: 1 } };
    const result = await removeMember(ports, {
      memberKey: KEY,
      isAdmin: true,
      handedOver: false,
    });
    expect(result).toEqual(err(PhotoError.NOT_FOUND, "No such member"));
    expect(world.calls).toEqual(["refreshViewers", "readRegistry"]);
  });

  it("takes off an owed key that no list holds, with no removal note", async () => {
    const { world, ports } = await fakePorts();
    world.owed = [KEY];
    world.identity = IDENTITY;
    const result = await removeMember(ports, {
      memberKey: KEY,
      isAdmin: true,
      handedOver: false,
    });
    expect(result).toEqual(ok({ ok: true }));
    expect(world.calls).toEqual([
      "refreshViewers",
      "readRegistry",
      `leaving:${KEY}`,
      `identityOf:${KEY}`,
      `noteFormer:none:${IDENTITY}`,
      `denyForSession:${KEY}`,
      `moveAfterRemove:${KEY}`,
      "refreshMembers",
      `changed:{"cause":"enroll","memberKey":"${KEY}"}`,
    ]);
  });

  it("refuses this phone's own key even when a list also holds it", async () => {
    const { world, ports } = await fakePorts();
    world.selfKeys = [KEY];
    world.registry = { version: 1, members: { [KEY]: { key: KEY, name: "Nils", addedAt: 1 } } };
    const result = await removeMember(ports, {
      memberKey: KEY.toUpperCase(),
      isAdmin: true,
      handedOver: false,
    });
    expect(result).toEqual(err(PhotoError.INVALID_KEY, "You cannot remove yourself"));
    expect(world.calls).toEqual([]);
  });

  it("names the removal by the Collaborators name when the key is on both lists", async () => {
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
      `markMoveOwed:${KEY}`,
      `leaving:${KEY}`,
      `identityOf:${KEY}`,
      `noteRemoval:${IDENTITY}:Nils`,
      `noteFormer:Nils:${IDENTITY}`,
      `denyForSession:${KEY}`,
      `moveAfterRemove:${KEY}`,
      "refreshMembers",
      `changed:{"cause":"enroll","memberKey":"${KEY}"}`,
    ]);
  });

  it("returns HOST_ERROR with the move failure when a Viewer is removed", async () => {
    const { world, ports } = await fakePorts();
    world.viewers = { [KEY]: { key: KEY, name: "Mira", addedAt: 1 } };
    world.moveFailure = "relay offline";
    world.leaving = { name: "Mira", ids: new Set() };
    const result = await removeMember(ports, {
      memberKey: KEY,
      isAdmin: true,
      handedOver: false,
    });
    expect(result).toEqual(err(ErrorCode.HOST_ERROR, "Cannot remove: relay offline"));
    expect(world.calls).toEqual([
      "refreshViewers",
      "readRegistry",
      `markMoveOwed:${KEY}`,
      `leaving:${KEY}`,
      "keepViewers:",
      `identityOf:${KEY}`,
      "noteFormer:Mira:none",
      `denyForSession:${KEY}`,
      `moveAfterRemove:${KEY}`,
    ]);
  });
});
