import { describe, expect, it } from "vite-plus/test";
import { err } from "@ekrooh/bare/core";
import { fakePorts, KEY, OTHER_KEY } from "../../test/members/fake-ports.ts";
import { PhotoError } from "../photo-error.ts";
import { removeMember } from "./remove-member.ts";

describe("removeMember", () => {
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
