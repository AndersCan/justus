import { describe, expect, it } from "vite-plus/test";
import { err, ok } from "@ekrooh/bare/core";
import { fakePorts, foundRequest, IDENTITY, KEY } from "../../test/members/fake-ports.ts";
import type { RegistryFile, ViewersFile } from "../membership/records.ts";
import { PhotoError } from "../photo-error.ts";
import { respond } from "./respond.ts";
import type { RespondOptions } from "./respond.ts";

const base: RespondOptions = {
  requesterKey: KEY,
  approve: true,
  role: "member",
  isAdmin: true,
  handedOver: false,
  hasInvite: true,
};

/** A Viewers list that already has `key` on it. */
function viewerAt(key: string): ViewersFile["viewers"] {
  const viewers: ViewersFile["viewers"] = JSON.parse(`{"${key}":{}}`);
  return viewers;
}

/** A Collaborators list that already has `key` on it. */
function enrolledMember(key: string): RegistryFile {
  const registry: RegistryFile = JSON.parse(`{"version":1,"members":{"${key}":{}}}`);
  return registry;
}

describe("respond", () => {
  it("refuses an empty role as INVALID_ROLE before calling any port", async () => {
    const { world, ports } = await fakePorts();
    const result = await respond(ports, { ...base, role: "" });
    expect(result).toEqual(err(PhotoError.INVALID_ROLE, "Role must be reader or member"));
    expect(world.calls).toEqual([]);
  });

  it("answers a No to a viewer who is already seated as ok without an enrolment error", async () => {
    const { world, ports } = await fakePorts();
    world.viewers = viewerAt(KEY);
    world.requesters[KEY] = { identity: IDENTITY, viaInvite: true };
    world.found = [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })];
    const result = await respond(ports, { ...base, approve: false });
    expect(result).toEqual(ok({ ok: true }));
    expect(world.calls).toEqual([
      "readRequests",
      "readRegistry",
      `recordAnswer:${IDENTITY}:declined`,
      `rememberDeclinedAsk:${IDENTITY}`,
      'changed:{"cause":"request"}',
      `deliverAnswers:${IDENTITY}`,
    ]);
  });

  it("answers a Yes for a viewer seated in the Viewers list as ALREADY_ENROLLED", async () => {
    const { world, ports } = await fakePorts();
    world.viewers = viewerAt(KEY);
    world.found = [];
    const result = await respond(ports, base);
    expect(result).toEqual(err(PhotoError.ALREADY_ENROLLED, "Member already enrolled"));
    expect(world.calls).toEqual(["readRequests", "readRegistry"]);
  });

  it("answers a Yes for an enrolled Collaborator as ALREADY_ENROLLED even with the reader role", async () => {
    const { world, ports } = await fakePorts();
    world.registry = enrolledMember(KEY);
    world.found = [];
    const result = await respond(ports, { ...base, role: "reader" });
    expect(result).toEqual(err(PhotoError.ALREADY_ENROLLED, "Member already enrolled"));
    expect(world.calls).toEqual(["readRequests", "readRegistry"]);
  });

  it("answers a No with no identity known and no request as a plain decline, not a cancellation", async () => {
    const { world, ports } = await fakePorts();
    world.found = [];
    const result = await respond(ports, { ...base, approve: false });
    expect(result).toEqual(ok({ ok: true }));
    expect(world.calls).toEqual([
      "readRequests",
      "readRegistry",
      `denyForSession:${KEY}`,
      'changed:{"cause":"request"}',
    ]);
  });
});
