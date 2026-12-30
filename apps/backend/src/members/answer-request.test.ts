import type { Seat } from "../albums/person-in-album-machine.ts";
import {
  acceptAsCollaborator,
  acceptAsViewer,
  declineRequest,
  type RecordAnswerOptions,
} from "./answer-request.ts";
import { describe, expect, it } from "vite-plus/test";
import { fakePorts, foundRequest, IDENTITY, KEY, LEARNED } from "../../test/members/fake-ports.ts";
import { err, ErrorCode, ok } from "@ekrooh/bare/core";
import { DRIVE_PATH_MEMBERS, DRIVE_PATH_VIEWERS, pendingJoinRequests } from "../membership/join.ts";
import { PhotoError } from "../photo-error.ts";

describe("declineRequest edges", () => {
  it("tells the web app without remembering an ask when no invite request matches", async () => {
    const { world, ports } = await fakePorts();
    declineRequest(ports, {
      requesterKey: KEY,
      askedBy: IDENTITY,
      found: [],
    });
    expect(world.calls).toEqual([
      "recordAnswer:" + IDENTITY + ":declined",
      'changed:{"cause":"request"}',
      "deliverAnswers:" + IDENTITY,
    ]);
  });
});

describe("acceptAsCollaborator edges", () => {
  it("takes nothing back and reports the write failure when there is no identity", async () => {
    const { world, ports } = await fakePorts();
    world.seat = { color: 4 };
    world.failPutOn = DRIVE_PATH_MEMBERS;
    const result = await acceptAsCollaborator(ports, {
      requesterKey: KEY,
      identity: undefined,
      learned: LEARNED,
      registry: { version: 1, members: {} },
      found: [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: false })],
    });
    expect(result).toEqual(err(ErrorCode.HOST_ERROR, "Cannot enroll the member: disk full"));
    expect(world.calls).toEqual(["seatFor:none"]);
  });

  it("forgets the learned identity without asking the drive for its own", async () => {
    const { world, ports } = await fakePorts();
    const result = await acceptAsCollaborator(ports, {
      requesterKey: KEY,
      identity: undefined,
      learned: LEARNED,
      registry: { version: 1, members: {} },
      found: [],
    });
    expect(result).toEqual(ok({ ok: true }));
    expect(world.calls).toEqual([
      "seatFor:none",
      "loadMemberDrive:" + KEY + ":New member",
      "forgetFormer:" + LEARNED,
      'changed:{"cause":"enroll","memberKey":"' + KEY + '"}',
    ]);
  });
});

describe("acceptAsViewer edges", () => {
  it("takes the recorded answer back and reports the write failure in words", async () => {
    const { world, ports } = await fakePorts();
    world.failPutOn = "/viewers.json";
    const result = await acceptAsViewer(ports, {
      requesterKey: KEY,
      identity: IDENTITY,
      learned: LEARNED,
      registry: { version: 1, members: {} },
      found: [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })],
    });
    expect(result).toEqual(err(ErrorCode.HOST_ERROR, "Cannot add the Viewer: disk full"));
    expect(world.calls.at(-1)).toEqual("undoAnswer:" + IDENTITY);
  });

  it("refuses with the invite message before the answer is recorded", async () => {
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
});

describe("a yes cut short", () => {
  it.each([
    { role: "member", accept: acceptAsCollaborator, path: DRIVE_PATH_MEMBERS },
    { role: "reader", accept: acceptAsViewer, path: DRIVE_PATH_VIEWERS },
  ] as const)(
    "saves the name in the ask, and seats the $role with it when the ask cannot be read later",
    async ({ role, accept, path }) => {
      const { ports } = await fakePorts();
      const seats: (Seat | undefined)[] = [];
      const recorded = {
        ...ports,
        recordAnswer: (identity: string, options: RecordAnswerOptions) => {
          seats.push(options.seat);
          return ports.recordAnswer(identity, options);
        },
      };
      const asked = foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true });
      const name = asked.request.requesterName;
      const answer = {
        requesterKey: KEY,
        identity: IDENTITY,
        learned: LEARNED,
        registry: { version: 1, members: {} },
      } as const;
      await accept(recorded, { ...answer, found: [asked] });
      const later = (await fakePorts()).ports;
      await accept(later, { ...answer, found: [], savedName: name });

      expect(seats).toEqual([{ key: KEY, role, name }]);
      const file = JSON.parse(String(await later.folderDrive.readSmall(path, 10_000)));
      expect((file.members ?? file.viewers)[KEY].name).toBe(name);
    },
  );
});

describe("pendingJoinRequests with a saved No to a plain request", () => {
  const registry = { version: 1 as const, members: {} };

  /** A plain request from KEY filed at `requestedAt`. */
  function plainAt(requestedAt: number) {
    const found = foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: false });
    return [{ ...found, request: { ...found.request, requestedAt } }];
  }

  it("does not list a plain request that is not newer than the one said No to", () => {
    const out = pendingJoinRequests(plainAt(5), {
      registry,
      denied: new Set(),
      deniedAsks: { [KEY]: 5 },
      answers: undefined,
    });
    expect(out).toEqual([]);
  });

  it("an older request than the one said No to stays unlisted", () => {
    const out = pendingJoinRequests(plainAt(3), {
      registry,
      denied: new Set(),
      deniedAsks: { [KEY]: 5 },
      answers: undefined,
    });
    expect(out).toEqual([]);
  });

  it("lists the request again once the asker asks with a newer time", () => {
    const out = pendingJoinRequests(plainAt(9), {
      registry,
      denied: new Set(),
      deniedAsks: { [KEY]: 5 },
      answers: undefined,
    });
    expect(out.map((r) => r.requesterKey)).toEqual([KEY]);
  });

  it("lists the request when no No is saved", () => {
    const out = pendingJoinRequests(plainAt(5), {
      registry,
      denied: new Set(),
      answers: undefined,
    });
    expect(out.map((r) => r.requesterKey)).toEqual([KEY]);
  });
});
