import { describe, expect, it } from "vite-plus/test";
import { err, ok } from "@ekrooh/bare/core";
import { fakePorts, KEY, OTHER_KEY } from "../../test/members/fake-ports.ts";
import { PhotoError } from "../photo-error.ts";
import { removeMember } from "./remove-member.ts";

describe("removeMember", () => {
  it("takes off a Viewer who is also still moving, through the Viewers list", async () => {
    const { world, ports } = await fakePorts();
    world.viewers = {
      [KEY]: { key: KEY, name: "Mira", addedAt: 1 },
      [OTHER_KEY]: { key: OTHER_KEY, name: "Olle", addedAt: 1 },
    };
    world.moving = [KEY];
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
      "clearAnswer:none",
      `noteUnknownRemoval:${KEY}:Mira`,
      "noteFormer:Mira:none",
      `denyForSession:${KEY}`,
      `finishRemove:${KEY}`,
      "refreshMembers",
      `changed:{"cause":"enroll","memberKey":"${KEY}"}`,
    ]);
  });

  it("returns NOT_FOUND when only another key is on the Viewers list", async () => {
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
});
