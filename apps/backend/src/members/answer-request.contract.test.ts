import { acceptAsCollaborator, acceptAsViewer, declineRequest } from "./answer-request.ts";
import { describe, expect, it } from "vite-plus/test";
import {
  fakePorts,
  foundRequest,
  IDENTITY,
  KEY,
  LEARNED,
  OTHER_KEY,
  readJson,
} from "../../test/members/fake-ports.ts";
import { DRIVE_PATH_MEMBERS, DRIVE_PATH_VIEWERS } from "../membership/join.ts";
import { err, ErrorCode, ok } from "@ekrooh/bare/core";
import { PhotoError } from "../photo-error.ts";
import type { RegistryFile } from "../membership/records.ts";

const CHANGED_REQUEST = 'changed:{"cause":"request"}';
function changedEnroll(memberKey: string): string {
  return `changed:{"cause":"enroll","memberKey":"${memberKey}"}`;
}

describe("declineRequest", () => {
  it("records the decline for the asker, remembers the invite ask, tells the web app, then delivers the answers", async () => {
    const { world, ports } = await fakePorts();
    const result = declineRequest(ports, {
      requesterKey: KEY,
      askedBy: IDENTITY,
      found: [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })],
    });
    expect(result).toEqual(undefined);
    expect(world.calls).toEqual([
      "recordAnswer:" + IDENTITY + ":declined",
      "rememberDeclinedAsk:" + IDENTITY,
      CHANGED_REQUEST,
      "deliverAnswers:" + IDENTITY,
    ]);
  });

  it("remembers the first invite request from the requester, not a later one", async () => {
    const { world, ports } = await fakePorts();
    declineRequest(ports, {
      requesterKey: KEY,
      askedBy: IDENTITY,
      found: [
        foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true }),
        foundRequest({ requesterKey: KEY, identity: LEARNED, viaInvite: true }),
      ],
    });
    expect(world.calls).toEqual([
      "recordAnswer:" + IDENTITY + ":declined",
      "rememberDeclinedAsk:" + IDENTITY,
      CHANGED_REQUEST,
      "deliverAnswers:" + IDENTITY,
    ]);
  });

  it("does not remember the ask when no request from this requester came through the invite link", async () => {
    const { world, ports } = await fakePorts();
    declineRequest(ports, {
      requesterKey: KEY,
      askedBy: IDENTITY,
      found: [
        foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: false }),
        foundRequest({ requesterKey: OTHER_KEY, identity: LEARNED, viaInvite: true }),
      ],
    });
    expect(world.calls).toEqual([
      "recordAnswer:" + IDENTITY + ":declined",
      CHANGED_REQUEST,
      "deliverAnswers:" + IDENTITY,
    ]);
  });

  it("keeps a No to a plain request, not for the session only, and tells the web app", async () => {
    const { world, ports } = await fakePorts();
    declineRequest(ports, {
      requesterKey: KEY,
      askedBy: undefined,
      found: [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: false })],
    });
    expect(world.calls).toEqual(["rememberDeniedAsk:" + KEY, CHANGED_REQUEST]);
  });

  it("denies the request for the session and tells the web app when there is no asker", async () => {
    const { world, ports } = await fakePorts();
    const result = declineRequest(ports, {
      requesterKey: KEY,
      askedBy: undefined,
      found: [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })],
    });
    expect(result).toEqual(undefined);
    expect(world.calls).toEqual(["denyForSession:" + KEY, CHANGED_REQUEST]);
  });
});

describe("acceptAsViewer", () => {
  it("refuses a Viewer who did not ask through an invite link, calling no port", async () => {
    const { world, ports } = await fakePorts();
    const result = await acceptAsViewer(ports, {
      requesterKey: KEY,
      identity: undefined,
      learned: LEARNED,
      registry: { version: 1, members: {} },
      found: [],
    });
    expect(result).toEqual(
      err(
        PhotoError.VIEWER_NEEDS_INVITE,
        "Only someone who asked through an invite link can join as a Viewer",
      ),
    );
    expect(world.calls).toEqual([]);
  });

  it("records the answer, seats the Viewer, keeps the Viewers list, forgets the former identity, then tells and delivers", async () => {
    const { world, ports } = await fakePorts();
    world.seat = { color: 3 };
    const result = await acceptAsViewer(ports, {
      requesterKey: KEY,
      identity: IDENTITY,
      learned: LEARNED,
      registry: { version: 1, members: {} },
      found: [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })],
    });
    expect(result).toEqual(ok({ ok: true }));
    expect(world.calls).toEqual([
      "recordAnswer:" + IDENTITY + ":accepted",
      "seatFor:" + IDENTITY,
      "keepViewers:" + KEY,
      "forgetDeniedAsk:" + KEY,
      "forgetFormer:" + IDENTITY,
      changedEnroll(KEY),
      "deliverAnswers:" + IDENTITY,
    ]);
  });

  it("ignores the learned identity when seating a Viewer", async () => {
    const { world, ports } = await fakePorts();
    world.seat = { color: 3 };
    const result = await acceptAsViewer(ports, {
      requesterKey: KEY,
      identity: IDENTITY,
      learned: LEARNED,
      registry: { version: 1, members: {} },
      found: [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })],
    });
    expect(result).toEqual(ok({ ok: true }));
    expect(world.calls).toEqual([
      "recordAnswer:" + IDENTITY + ":accepted",
      "seatFor:" + IDENTITY,
      "keepViewers:" + KEY,
      "forgetDeniedAsk:" + KEY,
      "forgetFormer:" + IDENTITY,
      changedEnroll(KEY),
      "deliverAnswers:" + IDENTITY,
    ]);
  });

  it("takes the recorded answer back and reports already enrolled when the requester is on the Collaborators list", async () => {
    const { world, ports } = await fakePorts();
    world.registry = {
      version: 1,
      members: { [KEY]: { key: KEY, name: "Nils", addedAt: 5, color: 2 } },
    };
    const result = await acceptAsViewer(ports, {
      requesterKey: KEY,
      identity: IDENTITY,
      learned: LEARNED,
      registry: world.registry,
      found: [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })],
    });
    expect(result).toEqual(err(PhotoError.ALREADY_ENROLLED, "Member already enrolled"));
    expect(world.calls).toEqual([
      "recordAnswer:" + IDENTITY + ":accepted",
      "seatFor:" + IDENTITY,
      "undoAnswer:" + IDENTITY,
    ]);
  });

  it("takes the recorded answer back once when the Viewers write fails, and calls no other port", async () => {
    const { world, ports } = await fakePorts();
    world.failPutOn = DRIVE_PATH_VIEWERS;
    const result = await acceptAsViewer(ports, {
      requesterKey: KEY,
      identity: IDENTITY,
      learned: LEARNED,
      registry: { version: 1, members: {} },
      found: [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })],
    });
    expect(world.calls).toEqual([
      "recordAnswer:" + IDENTITY + ":accepted",
      "seatFor:" + IDENTITY,
      "undoAnswer:" + IDENTITY,
    ]);
    expect(result).toEqual(err(ErrorCode.HOST_ERROR, "Cannot add the Viewer: disk full"));
  });
});

describe("acceptAsCollaborator", () => {
  it("records the answer, seats the member, loads their drive, forgets the former identity, then tells and delivers", async () => {
    const { world, ports } = await fakePorts();
    world.seat = { color: 3 };
    const result = await acceptAsCollaborator(ports, {
      requesterKey: KEY,
      identity: IDENTITY,
      learned: LEARNED,
      registry: { version: 1, members: {} },
      found: [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })],
    });
    expect(result).toEqual(ok({ ok: true }));
    expect(world.calls).toEqual([
      "recordAnswer:" + IDENTITY + ":accepted",
      "seatFor:" + IDENTITY,
      "loadMemberDrive:" + KEY + ":Nils",
      "forgetDeniedAsk:" + KEY,
      "forgetFormer:" + IDENTITY,
      changedEnroll(KEY),
      "deliverAnswers:" + IDENTITY,
    ]);
  });

  it("writes the new Collaborator to the members file with the seat's colour", async () => {
    const { world, ports } = await fakePorts();
    world.seat = { color: 3 };
    await acceptAsCollaborator(ports, {
      requesterKey: KEY,
      identity: IDENTITY,
      learned: LEARNED,
      registry: { version: 1, members: {} },
      found: [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })],
    });
    expect(await readJson(ports.folderDrive, { path: DRIVE_PATH_MEMBERS })).toEqual({
      version: 1,
      members: {
        [KEY]: { key: KEY, name: "Nils", addedAt: expect.any(Number), color: 3 },
      },
    });
  });

  it("uses the identity of the ask before the learned identity", async () => {
    const { world, ports } = await fakePorts();
    await acceptAsCollaborator(ports, {
      requesterKey: KEY,
      identity: IDENTITY,
      learned: LEARNED,
      registry: { version: 1, members: {} },
      found: [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })],
    });
    expect(world.calls).toEqual([
      "recordAnswer:" + IDENTITY + ":accepted",
      "seatFor:" + IDENTITY,
      "loadMemberDrive:" + KEY + ":Nils",
      "forgetDeniedAsk:" + KEY,
      "forgetFormer:" + IDENTITY,
      changedEnroll(KEY),
      "deliverAnswers:" + IDENTITY,
    ]);
  });

  it("takes the recorded answer back and reports already enrolled when the requester is on the Collaborators list", async () => {
    const { world, ports } = await fakePorts();
    const registry: RegistryFile = {
      version: 1,
      members: { [KEY]: { key: KEY, name: "Nils", addedAt: 5, color: 2 } },
    };
    const result = await acceptAsCollaborator(ports, {
      requesterKey: KEY,
      identity: IDENTITY,
      learned: LEARNED,
      registry,
      found: [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })],
    });
    expect(result).toEqual(err(PhotoError.ALREADY_ENROLLED, "Member already enrolled"));
    expect(world.calls).toEqual([
      "recordAnswer:" + IDENTITY + ":accepted",
      "seatFor:" + IDENTITY,
      "undoAnswer:" + IDENTITY,
    ]);
  });

  it("reports already enrolled without taking back an answer when none was recorded", async () => {
    const { world, ports } = await fakePorts();
    const registry: RegistryFile = {
      version: 1,
      members: { [KEY]: { key: KEY, name: "Nils", addedAt: 5, color: 2 } },
    };
    const result = await acceptAsCollaborator(ports, {
      requesterKey: KEY,
      identity: undefined,
      learned: LEARNED,
      registry,
      found: [],
    });
    expect(result).toEqual(err(PhotoError.ALREADY_ENROLLED, "Member already enrolled"));
    expect(world.calls).toEqual(["seatFor:none"]);
  });

  it("takes the recorded answer back once when the members write fails, and calls no other port", async () => {
    const { world, ports } = await fakePorts();
    world.failPutOn = DRIVE_PATH_MEMBERS;
    const result = await acceptAsCollaborator(ports, {
      requesterKey: KEY,
      identity: IDENTITY,
      learned: LEARNED,
      registry: { version: 1, members: {} },
      found: [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })],
    });
    expect(world.calls).toEqual([
      "recordAnswer:" + IDENTITY + ":accepted",
      "seatFor:" + IDENTITY,
      "undoAnswer:" + IDENTITY,
    ]);
    expect(result).toEqual(err(ErrorCode.HOST_ERROR, "Cannot enroll the member: disk full"));
  });
});
