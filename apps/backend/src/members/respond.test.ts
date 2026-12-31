import { describe, expect, it } from "vite-plus/test";
import {
  DRIVE_IDENTITY,
  fakePorts,
  foundRequest,
  IDENTITY,
  KEY,
  readJson,
} from "../../test/members/fake-ports.ts";
import { err, ok } from "@ekrooh/bare/core";
import { DRIVE_PATH_REMOVED } from "../albums/removed-people.ts";
import { PhotoError } from "../photo-error.ts";
import { finishAccept, respond } from "./respond.ts";
import type { RespondOptions } from "./respond.ts";

const base: RespondOptions = {
  requesterKey: KEY,
  approve: true,
  role: "member",
  isAdmin: true,
  handedOver: false,
  hasInvite: true,
  askedBy: DRIVE_IDENTITY,
};

describe("respond", () => {
  it("seats a Collaborator for a Yes to a plain request, returning ok", async () => {
    const { world, ports } = await fakePorts();
    world.found = [foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: false })];
    expect(await respond(ports, base)).toEqual(ok({ ok: true }));
    expect(world.calls).toEqual([
      "readRequests",
      "readRegistry",
      "seatFor:none",
      `loadMemberDrive:${KEY}:Nils`,
      `forgetDeniedAsk:${KEY}`,
      `forgetFormer:${DRIVE_IDENTITY}`,
      `changed:{"cause":"enroll","memberKey":"${KEY}"}`,
    ]);
  });

  it("seats a Collaborator with isSharingOff on the entry when the Admin lets them in with Sharing off", async () => {
    const { world, ports } = await fakePorts();
    world.found = [foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: false })];
    expect(await respond(ports, { ...base, isSharingOff: true })).toEqual(ok({ ok: true }));
    expect(await readJson(ports.folderDrive, { path: "/members.json" })).toEqual({
      version: 1,
      members: {
        [KEY]: {
          key: KEY,
          name: "Nils",
          addedAt: expect.any(Number),
          color: 7,
          isSharingOff: true,
        },
      },
    });
  });

  it("seats a Collaborator with no isSharingOff field on the entry when Sharing is on", async () => {
    const { world, ports } = await fakePorts();
    world.found = [foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: false })];
    expect(await respond(ports, base)).toEqual(ok({ ok: true }));
    const members = await readJson(ports.folderDrive, { path: "/members.json" });
    expect(members).toEqual({
      version: 1,
      members: { [KEY]: { key: KEY, name: "Nils", addedAt: expect.any(Number), color: 7 } },
    });
  });

  it("seats a Viewer with isSharingOff on the entry when the Admin lets them in with Sharing off", async () => {
    const { world, ports } = await fakePorts();
    world.requesters[KEY] = { identity: IDENTITY, viaInvite: true };
    world.found = [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })];
    expect(
      await respond(ports, { ...base, askedBy: IDENTITY, role: "reader", isSharingOff: true }),
    ).toEqual(ok({ ok: true }));
    expect(world.viewers[KEY]).toEqual({
      key: KEY,
      name: "Nils",
      addedAt: expect.any(Number),
      color: 7,
      isSharingOff: true,
    });
  });

  it("seats a Viewer with no isSharingOff field on the entry when Sharing is on", async () => {
    const { world, ports } = await fakePorts();
    world.requesters[KEY] = { identity: IDENTITY, viaInvite: true };
    world.found = [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })];
    expect(await respond(ports, { ...base, askedBy: IDENTITY, role: "reader" })).toEqual(
      ok({ ok: true }),
    );
    expect(world.viewers[KEY]).toEqual({
      key: KEY,
      name: "Nils",
      addedAt: expect.any(Number),
      color: 7,
    });
  });

  it("finishAccept seats a Collaborator with the isSharingOff of the seat", async () => {
    const { world, ports } = await fakePorts();
    world.found = [foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: false })];
    const seat = { key: KEY, role: "member", isSharingOff: true } as const;
    expect(await finishAccept(ports, { identity: DRIVE_IDENTITY, seat })).toEqual(ok({ ok: true }));
    expect(await readJson(ports.folderDrive, { path: "/members.json" })).toEqual({
      version: 1,
      members: {
        [KEY]: {
          key: KEY,
          name: "Nils",
          addedAt: expect.any(Number),
          color: 7,
          isSharingOff: true,
        },
      },
    });
  });

  it("matches a removed key written in capitals in the note, so a Yes is refused as removed", async () => {
    const { ports } = await fakePorts();
    await ports.folderDrive.put(
      DRIVE_PATH_REMOVED,
      Buffer.from(JSON.stringify({ version: 1, keys: [KEY.toUpperCase()] })),
    );
    expect(await respond(ports, base)).toEqual(
      err(PhotoError.NOT_PENDING, "They were removed from this album"),
    );
  });

  it("refuses a Yes to an ask filed before the Remove, and writes nothing", async () => {
    const { world, ports } = await fakePorts();
    world.found = [foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: true })];
    world.refusesReturns = true;
    expect(await respond(ports, base)).toEqual(
      err(PhotoError.NOT_PENDING, "They were removed from this album"),
    );
    expect(world.calls).toEqual(["readRequests", "readRegistry"]);
  });

  it("takes a No to a removed person's new ask, and leaves them on the removed note", async () => {
    const { world, ports } = await fakePorts();
    const note = JSON.stringify({ version: 1, keys: [KEY] });
    await ports.folderDrive.put(DRIVE_PATH_REMOVED, Buffer.from(note));
    world.found = [foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: true })];
    world.requesters[KEY] = { identity: DRIVE_IDENTITY, viaInvite: true };
    expect(await respond(ports, { ...base, approve: false })).toEqual(ok({ ok: true }));
    expect(await ports.folderDrive.readSmall(DRIVE_PATH_REMOVED, 10_000)).toBe(note);
  });

  it("puts every entry back on the removed note when the seat fails", async () => {
    const { world, ports } = await fakePorts();
    const earlierKey = "9".repeat(64);
    const people = [KEY, earlierKey].map((key) => ({ key, identity: DRIVE_IDENTITY }));
    const note = { version: 1, keys: [KEY, earlierKey], people };
    await ports.folderDrive.put(DRIVE_PATH_REMOVED, Buffer.from(JSON.stringify(note)));
    world.found = [foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: true })];
    world.requesters[KEY] = { identity: DRIVE_IDENTITY, viaInvite: true };
    world.failPutOn = "/members.json";
    await respond(ports, base).catch(() => undefined);
    const text = await ports.folderDrive.readSmall(DRIVE_PATH_REMOVED, 10_000);
    expect(JSON.parse(text ?? "")).toEqual(note);
  });

  it("refuses a malformed key before any write, even when a request is filed", async () => {
    const { world, ports } = await fakePorts();
    world.found = [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })];
    expect(await respond(ports, { ...base, requesterKey: "not-a-key" })).toEqual(
      err(PhotoError.INVALID_KEY, "Requester key must be a 64-char hex key"),
    );
    expect(world.calls).toEqual([]);
  });

  it("answers a No to a plain request that is kept, with no identity recorded", async () => {
    const { world, ports } = await fakePorts();
    world.found = [foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: false })];
    expect(await respond(ports, { ...base, approve: false })).toEqual(ok({ ok: true }));
    expect(world.calls).toEqual([
      "readRequests",
      "readRegistry",
      `rememberDeniedAsk:${KEY}`,
      'changed:{"cause":"request"}',
    ]);
  });

  it("refuses an Accept whose shown identity is not the ask now held, and writes nothing", async () => {
    const { world, ports } = await fakePorts();
    world.found = [foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: false })];
    world.requesters[KEY] = { identity: IDENTITY, viaInvite: false };
    expect(await respond(ports, base)).toEqual(
      err(PhotoError.REQUEST_CANCELLED, "The request was cancelled"),
    );
    expect(world.calls.filter((c) => !c.startsWith("read"))).toEqual([]);
  });

  it("refuses an Accept that shows no identity for an ask which has one, and writes nothing", async () => {
    const { world, ports } = await fakePorts();
    world.found = [foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: false })];
    expect(await respond(ports, { ...base, askedBy: undefined })).toEqual(
      err(PhotoError.REQUEST_CANCELLED, "The request was cancelled"),
    );
    expect(world.calls.filter((c) => !c.startsWith("read"))).toEqual([]);
  });

  it("refuses a No whose shown identity is not the ask now held, and writes nothing", async () => {
    const { world, ports } = await fakePorts();
    world.found = [foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: false })];
    world.requesters[KEY] = { identity: IDENTITY, viaInvite: false };
    expect(await respond(ports, { ...base, approve: false })).toEqual(
      err(PhotoError.REQUEST_CANCELLED, "The request was cancelled"),
    );
    expect(world.calls.filter((c) => !c.startsWith("read"))).toEqual([]);
  });

  describe("a drive that proves another identity", () => {
    const MISMATCH = "Their drive does not prove this identity";

    it("refuses a Viewer Yes and seats nobody", async () => {
      const { world, ports } = await fakePorts();
      world.requesters[KEY] = { identity: IDENTITY, viaInvite: true };
      world.found = [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })];
      world.proven[KEY] = DRIVE_IDENTITY;
      expect(await respond(ports, { ...base, askedBy: IDENTITY, role: "reader" })).toEqual(
        err(PhotoError.REQUEST_CANCELLED, MISMATCH),
      );
      expect(world.calls.filter((c) => !c.startsWith("read"))).toEqual([]);
      expect(world.viewers).toEqual({});
    });

    it("refuses a Collaborator Yes and seats nobody", async () => {
      const { world, ports } = await fakePorts();
      world.found = [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })];
      world.requesters[KEY] = { identity: IDENTITY, viaInvite: true };
      world.proven[KEY] = DRIVE_IDENTITY;
      expect(await respond(ports, { ...base, askedBy: IDENTITY })).toEqual(
        err(PhotoError.REQUEST_CANCELLED, MISMATCH),
      );
      expect(world.calls.filter((c) => !c.startsWith("read"))).toEqual([]);
      expect(await readJson(ports.folderDrive, { path: "/members.json" })).toBeUndefined();
    });

    it("refuses a plain-request Yes and seats nobody", async () => {
      const { world, ports } = await fakePorts();
      world.found = [
        foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: false }),
      ];
      world.proven[KEY] = IDENTITY;
      expect(await respond(ports, base)).toEqual(err(PhotoError.REQUEST_CANCELLED, MISMATCH));
      expect(world.calls.filter((c) => !c.startsWith("read"))).toEqual([]);
      expect(await readJson(ports.folderDrive, { path: "/members.json" })).toBeUndefined();
    });

    it("leaves somebody who had a place exactly as before, with their place not taken off", async () => {
      const { world, ports } = await fakePorts();
      world.found = [
        foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: false }),
      ];
      world.registry = {
        version: 1,
        members: { [KEY]: { key: KEY, name: "Nils", addedAt: 1, color: 3 } },
      };
      world.proven[KEY] = IDENTITY;
      const before = JSON.stringify(world.registry);
      const ownPlace = {
        takeOff: () => {
          world.calls.push("takeOff");
          return Promise.resolve();
        },
      };
      expect(await respond(ports, { ...base, ownPlace })).toEqual(
        err(PhotoError.REQUEST_CANCELLED, MISMATCH),
      );
      expect(world.calls.filter((c) => !c.startsWith("read"))).toEqual([]);
      expect(JSON.stringify(world.registry)).toBe(before);
    });

    it("goes on when the drive proves no identity", async () => {
      const { world, ports } = await fakePorts();
      world.found = [
        foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: false }),
      ];
      world.proven[KEY] = undefined;
      expect(await respond(ports, base)).toEqual(ok({ ok: true }));
      expect(world.calls.filter((c) => !c.startsWith("read"))).toEqual([
        "seatFor:none",
        `loadMemberDrive:${KEY}:Nils`,
        `forgetDeniedAsk:${KEY}`,
        `forgetFormer:${DRIVE_IDENTITY}`,
        `changed:{"cause":"enroll","memberKey":"${KEY}"}`,
      ]);
    });

    it("seats nobody when the person is blocked while the drive is read", async () => {
      const { world, ports } = await fakePorts();
      world.found = [
        foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: false }),
      ];
      ports.identityOfRequester = () => {
        world.blocked.push(DRIVE_IDENTITY);
        return Promise.resolve(undefined);
      };
      expect(await respond(ports, base)).toEqual(
        err(PhotoError.REQUEST_CANCELLED, "They are blocked"),
      );
      expect(world.calls.filter((c) => !c.startsWith("read"))).toEqual([]);
    });
  });

  describe("finishAccept and a drive that proves another identity", () => {
    const MISMATCH = "Their drive does not prove this identity";
    const seat = { key: KEY, role: "member" } as const;

    it("seats nobody and clears the saved yes", async () => {
      const { world, ports } = await fakePorts();
      world.found = [
        foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: false }),
      ];
      world.proven[KEY] = IDENTITY;
      expect(await finishAccept(ports, { identity: DRIVE_IDENTITY, seat })).toEqual(
        err(PhotoError.REQUEST_CANCELLED, MISMATCH),
      );
      expect(world.calls.filter((c) => !c.startsWith("read"))).toEqual([
        `dropSavedAccept:${DRIVE_IDENTITY}`,
      ]);
      expect(await readJson(ports.folderDrive, { path: "/members.json" })).toBeUndefined();
    });

    it("seats nobody when the person is blocked while the drive is read", async () => {
      const { world, ports } = await fakePorts();
      world.found = [
        foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: false }),
      ];
      ports.identityOfRequester = () => {
        world.blocked.push(DRIVE_IDENTITY);
        return Promise.resolve(undefined);
      };
      expect(await finishAccept(ports, { identity: DRIVE_IDENTITY, seat })).toEqual(
        err(PhotoError.REQUEST_CANCELLED, "They are blocked"),
      );
      expect(world.calls.filter((c) => !c.startsWith("read"))).toEqual([]);
    });

    it("goes on when the drive proves no identity", async () => {
      const { world, ports } = await fakePorts();
      world.found = [
        foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: false }),
      ];
      world.proven[KEY] = undefined;
      expect(await finishAccept(ports, { identity: DRIVE_IDENTITY, seat })).toEqual(
        ok({ ok: true }),
      );
      expect(world.calls.filter((c) => !c.startsWith("read"))).toEqual([
        `recordAnswer:${DRIVE_IDENTITY}:accepted`,
        `seatFor:${DRIVE_IDENTITY}`,
        `loadMemberDrive:${KEY}:Nils`,
        `forgetDeniedAsk:${KEY}`,
        `forgetFormer:${DRIVE_IDENTITY}`,
        `changed:{"cause":"enroll","memberKey":"${KEY}"}`,
        `deliverAnswers:${DRIVE_IDENTITY}`,
      ]);
    });
  });
});
