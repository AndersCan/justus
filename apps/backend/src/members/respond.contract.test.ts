import { describe, expect, it } from "vite-plus/test";
import {
  DRIVE_IDENTITY,
  fakePorts,
  foundRequest,
  IDENTITY,
  KEY,
  LEARNED,
  OTHER_KEY,
} from "../../test/members/fake-ports.ts";
import { err, ok } from "@ekrooh/bare/core";
import type { RegistryFile, ViewersFile } from "../membership/records.ts";
import type { RespondOptions, RespondPorts } from "./respond.ts";
import { DRIVE_PATH_REMOVED } from "../albums/removed-people.ts";
import { PhotoError } from "../photo-error.ts";
import { finishAccept, respond } from "./respond.ts";

/** An Admin's Yes or No from a Collaborator-to-be on an album with a live invite link. */
const base: RespondOptions = {
  requesterKey: KEY,
  approve: true,
  role: "member",
  isAdmin: true,
  handedOver: false,
  hasInvite: true,
};

/** A Collaborators list that already has `key` on it. */
function enrolledMember(key: string): RegistryFile {
  const registry: RegistryFile = JSON.parse(`{"version":1,"members":{"${key}":{}}}`);
  return registry;
}

/** A Viewers list that already has `key` on it. */
function viewerAt(key: string): ViewersFile["viewers"] {
  const viewers: ViewersFile["viewers"] = JSON.parse(`{"${key}":{}}`);
  return viewers;
}

interface NoteRemovedOptions {
  /** The drive key the note lists as removed. */
  key: string;
}

/** Writes the removed-people note on the album drive, listing `options.key` as removed. */
async function noteRemoved(ports: RespondPorts, options: NoteRemovedOptions): Promise<void> {
  await ports.folderDrive.put(
    DRIVE_PATH_REMOVED,
    Buffer.from(JSON.stringify({ version: 1, keys: [options.key] })),
  );
}

describe("respond", () => {
  describe("checks, in order", () => {
    it("refuses a role other than reader or member as INVALID_ROLE before calling any port", async () => {
      const { world, ports } = await fakePorts();
      const result = await respond(ports, { ...base, role: "viewer" });
      expect(result).toEqual(err(PhotoError.INVALID_ROLE, "Role must be reader or member"));
      expect(world.calls).toEqual([]);
    });

    it("refuses the role Reader in capitals, since the role must be reader", async () => {
      const { world, ports } = await fakePorts();
      const result = await respond(ports, { ...base, role: "Reader" });
      expect(result).toEqual(err(PhotoError.INVALID_ROLE, "Role must be reader or member"));
      expect(world.calls).toEqual([]);
    });

    it("refuses a phone that is not the album's Admin as NOT_CREATOR before calling any port", async () => {
      const { world, ports } = await fakePorts();
      const result = await respond(ports, { ...base, isAdmin: false });
      expect(result).toEqual(
        err(PhotoError.NOT_CREATOR, "Only the creator can respond to requests"),
      );
      expect(world.calls).toEqual([]);
    });

    it("refuses an answer on an album that has been handed over as HANDOVER_REFUSED before calling any port", async () => {
      const { world, ports } = await fakePorts();
      const result = await respond(ports, { ...base, handedOver: true });
      expect(result).toEqual(err(PhotoError.HANDOVER_REFUSED, "The album has been handed over"));
      expect(world.calls).toEqual([]);
    });

    it("refuses a requester key shorter than 64 hex characters as INVALID_KEY before calling any port", async () => {
      const { world, ports } = await fakePorts();
      const result = await respond(ports, { ...base, requesterKey: KEY.slice(1) });
      expect(result).toEqual(
        err(PhotoError.INVALID_KEY, "Requester key must be a 64-char hex key"),
      );
      expect(world.calls).toEqual([]);
    });

    it("refuses a requester key longer than 64 hex characters as INVALID_KEY before calling any port", async () => {
      const { world, ports } = await fakePorts();
      const result = await respond(ports, { ...base, requesterKey: `${KEY}a` });
      expect(result).toEqual(
        err(PhotoError.INVALID_KEY, "Requester key must be a 64-char hex key"),
      );
      expect(world.calls).toEqual([]);
    });

    it("refuses a requester key with a character that is not hex as INVALID_KEY before calling any port", async () => {
      const { world, ports } = await fakePorts();
      const result = await respond(ports, { ...base, requesterKey: `g${KEY.slice(1)}` });
      expect(result).toEqual(
        err(PhotoError.INVALID_KEY, "Requester key must be a 64-char hex key"),
      );
      expect(world.calls).toEqual([]);
    });

    it("checks the role before the Admin, so a bad role from a non-Admin is INVALID_ROLE", async () => {
      const { world, ports } = await fakePorts();
      const result = await respond(ports, { ...base, role: "viewer", isAdmin: false });
      expect(result).toEqual(err(PhotoError.INVALID_ROLE, "Role must be reader or member"));
      expect(world.calls).toEqual([]);
    });

    it("checks the Admin before a handed-over album, so a non-Admin on a handed-over album is NOT_CREATOR", async () => {
      const { world, ports } = await fakePorts();
      const result = await respond(ports, { ...base, isAdmin: false, handedOver: true });
      expect(result).toEqual(
        err(PhotoError.NOT_CREATOR, "Only the creator can respond to requests"),
      );
      expect(world.calls).toEqual([]);
    });

    it("checks a handed-over album before the requester key, so a short key on it is HANDOVER_REFUSED", async () => {
      const { world, ports } = await fakePorts();
      const result = await respond(ports, {
        ...base,
        handedOver: true,
        requesterKey: KEY.slice(1),
      });
      expect(result).toEqual(err(PhotoError.HANDOVER_REFUSED, "The album has been handed over"));
      expect(world.calls).toEqual([]);
    });
  });

  describe("requester key and reads", () => {
    it("answers an uppercase requester key as its lowercase form", async () => {
      const { world, ports } = await fakePorts();
      world.found = [
        foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: false }),
      ];
      const result = await respond(ports, {
        ...base,
        requesterKey: KEY.toUpperCase(),
        approve: false,
        askedBy: DRIVE_IDENTITY,
      });
      expect(result).toEqual(ok({ ok: true }));
      expect(world.calls).toEqual([
        "readRequests",
        "readRegistry",
        `rememberDeniedAsk:${KEY}`,
        'changed:{"cause":"request"}',
      ]);
    });

    it("finds an uppercase requester key on the Collaborators list as its lowercase form", async () => {
      const { world, ports } = await fakePorts();
      world.registry = enrolledMember(KEY);
      world.requesters[KEY] = { identity: IDENTITY, viaInvite: true };
      world.found = [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })];
      const result = await respond(ports, { ...base, requesterKey: KEY.toUpperCase() });
      expect(result).toEqual(err(PhotoError.ALREADY_ENROLLED, "Member already enrolled"));
      expect(world.calls).toEqual(["readRequests", "readRegistry"]);
    });
  });

  describe("an ask not read since the start", () => {
    const unread = foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true });
    const row = { ...base, askedBy: IDENTITY, asked: unread };

    it("records a No by what the row showed", async () => {
      const { world, ports } = await fakePorts();
      const result = await respond(ports, { ...row, approve: false });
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

    it("does not take the place of a Yes to the same person", async () => {
      const { world, ports } = await fakePorts();
      world.accepted = [IDENTITY];
      const result = await respond(ports, { ...row, approve: false });
      expect(result).toEqual(err(PhotoError.REQUEST_CANCELLED, "The request was cancelled"));
      expect(world.calls).toEqual(["readRequests", "readRegistry"]);
    });

    it("keeps a No to a plain ask of somebody with a Yes: it is saved by key", async () => {
      const { world, ports } = await fakePorts();
      world.accepted = [IDENTITY];
      const asked = { ...unread, viaInvite: false };
      const result = await respond(ports, { ...row, approve: false, asked });
      expect(result).toEqual(ok({ ok: true }));
      expect(world.calls).toContain(`rememberDeniedAsk:${KEY}`);
    });

    it.each([
      { viaInvite: true, calls: `recordAnswer:${IDENTITY}:declined` },
      { viaInvite: false, calls: undefined },
    ])("a No to a removed key counts through a link only: $viaInvite", async (each) => {
      const { world, ports } = await fakePorts();
      await noteRemoved(ports, { key: KEY });
      const asked = { ...unread, viaInvite: each.viaInvite };
      const result = await respond(ports, { ...row, approve: false, asked });
      const refused = err(PhotoError.NOT_PENDING, "They were removed from this album");
      expect(result).toEqual(each.viaInvite ? ok({ ok: true }) : refused);
      expect(world.calls[2]).toBe(each.calls);
    });

    it("refuses a Yes, which needs the ask itself", async () => {
      const { world, ports } = await fakePorts();
      const result = await respond(ports, row);
      expect(result).toEqual(err(PhotoError.REQUEST_CANCELLED, "The request was cancelled"));
      expect(world.calls).toEqual(["readRequests", "readRegistry"]);
    });

    it("refuses a No to an ask that was read, and then cancelled", async () => {
      const { world, ports } = await fakePorts();
      world.requesters[KEY] = { identity: IDENTITY, viaInvite: true };
      const result = await respond(ports, { ...row, approve: false });
      expect(result).toEqual(err(PhotoError.REQUEST_CANCELLED, "The request was cancelled"));
    });
  });

  describe("cancelled requests", () => {
    it("refuses an answer that names no identity for an ask which has one, writing nothing", async () => {
      const { world, ports } = await fakePorts();
      world.found = [
        foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: true }),
      ];
      world.requesters[KEY] = { identity: DRIVE_IDENTITY, viaInvite: true };
      const result = await respond(ports, { ...base, askedBy: undefined });
      expect(result).toEqual(err(PhotoError.REQUEST_CANCELLED, "The request was cancelled"));
      expect(world.calls.filter((c) => !c.startsWith("read"))).toEqual([]);
    });

    it("refuses a No to a request the phone saw but no drive still lists as REQUEST_CANCELLED", async () => {
      const { world, ports } = await fakePorts();
      world.requesters[KEY] = { identity: IDENTITY, viaInvite: true };
      world.found = [];
      const result = await respond(ports, { ...base, approve: false });
      expect(result).toEqual(err(PhotoError.REQUEST_CANCELLED, "The request was cancelled"));
      expect(world.calls).toEqual(["readRequests", "readRegistry"]);
    });

    it("does not cancel a request whose requester is on the Collaborators list, and answers it ALREADY_ENROLLED", async () => {
      const { world, ports } = await fakePorts();
      world.registry = enrolledMember(KEY);
      world.requesters[KEY] = { identity: IDENTITY, viaInvite: true };
      world.found = [];
      const result = await respond(ports, base);
      expect(result).toEqual(err(PhotoError.ALREADY_ENROLLED, "Member already enrolled"));
      expect(world.calls).toEqual(["readRequests", "readRegistry"]);
    });

    it("does not cancel a request whose requester is in the Viewers list, and answers it ALREADY_ENROLLED", async () => {
      const { world, ports } = await fakePorts();
      world.viewers = viewerAt(KEY);
      world.requesters[KEY] = { identity: IDENTITY, viaInvite: true };
      world.found = [];
      const result = await respond(ports, base);
      expect(result).toEqual(err(PhotoError.ALREADY_ENROLLED, "Member already enrolled"));
      expect(world.calls).toEqual(["readRequests", "readRegistry"]);
    });
  });

  describe("No", () => {
    it("answers a No to a plain request that is kept, then changed with cause request", async () => {
      const { world, ports } = await fakePorts();
      world.found = [
        foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: false }),
      ];
      const result = await respond(ports, { ...base, askedBy: DRIVE_IDENTITY, approve: false });
      expect(result).toEqual(ok({ ok: true }));
      expect(world.calls).toEqual([
        "readRequests",
        "readRegistry",
        `rememberDeniedAsk:${KEY}`,
        'changed:{"cause":"request"}',
      ]);
    });

    it("records a No to an ask through a live invite link as declined, then delivers it", async () => {
      const { world, ports } = await fakePorts();
      world.requesters[KEY] = { identity: IDENTITY, viaInvite: true };
      world.found = [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })];
      const result = await respond(ports, { ...base, askedBy: IDENTITY, approve: false });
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

    it("remembers the first invite-link request from this key, skipping other keys and later requests", async () => {
      const { world, ports } = await fakePorts();
      world.requesters[KEY] = { identity: IDENTITY, viaInvite: true };
      world.found = [
        foundRequest({ requesterKey: OTHER_KEY, identity: LEARNED, viaInvite: true }),
        foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true }),
        foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: true }),
      ];
      const result = await respond(ports, { ...base, askedBy: IDENTITY, approve: false });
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

    it("does not remember a No to an ask when no request from this key came through the invite link", async () => {
      const { world, ports } = await fakePorts();
      world.requesters[KEY] = { identity: IDENTITY, viaInvite: true };
      world.found = [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: false })];
      const result = await respond(ports, { ...base, askedBy: IDENTITY, approve: false });
      expect(result).toEqual(ok({ ok: true }));
      expect(world.calls).toEqual([
        "readRequests",
        "readRegistry",
        `recordAnswer:${IDENTITY}:declined`,
        'changed:{"cause":"request"}',
        `deliverAnswers:${IDENTITY}`,
      ]);
    });

    it("answers a No to an invite-link ask as a plain decline once the album has no live invite link", async () => {
      const { world, ports } = await fakePorts();
      world.requesters[KEY] = { identity: IDENTITY, viaInvite: true };
      world.found = [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })];
      const result = await respond(ports, {
        ...base,
        askedBy: IDENTITY,
        approve: false,
        hasInvite: false,
      });
      expect(result).toEqual(ok({ ok: true }));
      expect(world.calls).toEqual([
        "readRequests",
        "readRegistry",
        `denyForSession:${KEY}`,
        'changed:{"cause":"request"}',
      ]);
    });

    it("answers a No to a request not made through the invite link as a plain decline, even when its identity is known", async () => {
      const { world, ports } = await fakePorts();
      world.requesters[KEY] = { identity: IDENTITY, viaInvite: false };
      world.found = [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: false })];
      const result = await respond(ports, { ...base, askedBy: IDENTITY, approve: false });
      expect(result).toEqual(ok({ ok: true }));
      expect(world.calls).toEqual([
        "readRequests",
        "readRegistry",
        `rememberDeniedAsk:${KEY}`,
        'changed:{"cause":"request"}',
      ]);
    });
  });

  describe("Yes", () => {
    it("seats a Viewer for a Yes as reader to an ask through a live invite link", async () => {
      const { world, ports } = await fakePorts();
      world.requesters[KEY] = { identity: IDENTITY, viaInvite: true };
      world.found = [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })];
      const result = await respond(ports, { ...base, askedBy: IDENTITY, role: "reader" });
      expect(result).toEqual(ok({ ok: true }));
      expect(world.calls).toEqual([
        "readRequests",
        "readRegistry",
        `recordAnswer:${IDENTITY}:accepted`,
        `seatFor:${IDENTITY}`,
        `keepViewers:${KEY}`,
        `forgetDeniedAsk:${KEY}`,
        `forgetFormer:${IDENTITY}`,
        `changed:{"cause":"enroll","memberKey":"${KEY}"}`,
        `deliverAnswers:${IDENTITY}`,
      ]);
    });

    it("seats a Collaborator and tells the asker for a Yes as member to an ask through a live invite link", async () => {
      const { world, ports } = await fakePorts();
      world.requesters[KEY] = { identity: IDENTITY, viaInvite: true };
      world.found = [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })];
      const result = await respond(ports, { ...base, askedBy: IDENTITY });
      expect(result).toEqual(ok({ ok: true }));
      expect(world.calls).toEqual([
        "readRequests",
        "readRegistry",
        `recordAnswer:${IDENTITY}:accepted`,
        `seatFor:${IDENTITY}`,
        `loadMemberDrive:${KEY}:Nils`,
        `forgetDeniedAsk:${KEY}`,
        `forgetFormer:${IDENTITY}`,
        `changed:{"cause":"enroll","memberKey":"${KEY}"}`,
        `deliverAnswers:${IDENTITY}`,
      ]);
    });

    it("seats a Collaborator with no recorded answer, forgetting the identity this phone learned", async () => {
      const { world, ports } = await fakePorts();
      world.requesters[KEY] = { identity: LEARNED, viaInvite: false };
      world.found = [foundRequest({ requesterKey: KEY, identity: LEARNED, viaInvite: false })];
      const result = await respond(ports, { ...base, askedBy: LEARNED });
      expect(result).toEqual(ok({ ok: true }));
      expect(world.calls).toEqual([
        "readRequests",
        "readRegistry",
        `seatFor:none`,
        `loadMemberDrive:${KEY}:Nils`,
        `forgetDeniedAsk:${KEY}`,
        `forgetFormer:${LEARNED}`,
        `changed:{"cause":"enroll","memberKey":"${KEY}"}`,
      ]);
    });

    it("seats a Collaborator for a plain request this phone did not see before, by the identity it was found under", async () => {
      const { world, ports } = await fakePorts();
      world.found = [
        foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: false }),
      ];
      const result = await respond(ports, {
        ...base,
        askedBy: DRIVE_IDENTITY,
      });
      expect(result).toEqual(ok({ ok: true }));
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

    it("refuses a Yes as reader to a plain request as VIEWER_NEEDS_INVITE, writing nothing", async () => {
      const { world, ports } = await fakePorts();
      world.found = [
        foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: false }),
      ];
      const result = await respond(ports, { ...base, askedBy: DRIVE_IDENTITY, role: "reader" });
      expect(result).toEqual(
        err(
          PhotoError.VIEWER_NEEDS_INVITE,
          "Only someone who asked through an invite link can join as a Viewer",
        ),
      );
      expect(world.calls).toEqual(["readRequests", "readRegistry"]);
    });

    it("refuses a Yes as reader to a request not made through the invite link as VIEWER_NEEDS_INVITE", async () => {
      const { world, ports } = await fakePorts();
      world.requesters[KEY] = { identity: IDENTITY, viaInvite: false };
      world.found = [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: false })];
      const result = await respond(ports, { ...base, askedBy: IDENTITY, role: "reader" });
      expect(result).toEqual(
        err(
          PhotoError.VIEWER_NEEDS_INVITE,
          "Only someone who asked through an invite link can join as a Viewer",
        ),
      );
      expect(world.calls).toEqual(["readRequests", "readRegistry"]);
    });

    it("refuses a Yes as reader to an ask once the album has no live invite link as VIEWER_NEEDS_INVITE", async () => {
      const { world, ports } = await fakePorts();
      world.requesters[KEY] = { identity: IDENTITY, viaInvite: true };
      world.found = [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })];
      const result = await respond(ports, {
        ...base,
        askedBy: IDENTITY,
        role: "reader",
        hasInvite: false,
      });
      expect(result).toEqual(
        err(
          PhotoError.VIEWER_NEEDS_INVITE,
          "Only someone who asked through an invite link can join as a Viewer",
        ),
      );
      expect(world.calls).toEqual(["readRequests", "readRegistry"]);
    });
  });

  describe("whose drive it is", () => {
    it("refuses a Yes to a request nobody is known to have made, writing nothing", async () => {
      const { world, ports } = await fakePorts();
      const result = await respond(ports, { ...base, askedBy: undefined });
      expect(result).toEqual(err(PhotoError.REQUEST_CANCELLED, "The request was cancelled"));
      expect(world.calls).toEqual(["readRequests", "readRegistry"]);
    });

    it("refuses a Yes to an ask that names a drive of another album, writing nothing", async () => {
      const { world, ports } = await fakePorts();
      world.requesters[KEY] = { identity: IDENTITY, viaInvite: true };
      world.found = [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })];
      world.isOfAnotherAlbum = true;
      const refused = err(PhotoError.INVALID_KEY, "The request names a drive of another album");
      expect(await respond(ports, { ...base, askedBy: IDENTITY })).toEqual(refused);
      const seat = { key: KEY, role: "member" } as const;
      expect(await finishAccept(ports, { identity: IDENTITY, seat })).toEqual(refused);
      expect(world.calls).toEqual(["readRequests", "readRegistry"]);
    });

    it("takes a No to an ask that names a drive of another album", async () => {
      const { world, ports } = await fakePorts();
      world.requesters[KEY] = { identity: IDENTITY, viaInvite: true };
      world.found = [foundRequest({ requesterKey: KEY, identity: IDENTITY, viaInvite: true })];
      world.isOfAnotherAlbum = true;
      const result = await respond(ports, { ...base, askedBy: IDENTITY, approve: false });
      expect(result).toEqual(ok({ ok: true }));
      expect(world.calls).toContain(`recordAnswer:${IDENTITY}:declined`);
    });
  });

  describe("where the requester stands", () => {
    it("answers a Yes for a key both listed and in the removed note as ALREADY_ENROLLED, since listed comes first", async () => {
      const { world, ports } = await fakePorts();
      world.registry = enrolledMember(KEY);
      await noteRemoved(ports, { key: KEY });
      const result = await respond(ports, base);
      expect(result).toEqual(err(PhotoError.ALREADY_ENROLLED, "Member already enrolled"));
      expect(world.calls).toEqual(["readRequests", "readRegistry"]);
    });

    it("answers a Yes for a removed key that also has a filed request as NOT_PENDING removed, since removed comes before filed", async () => {
      const { world, ports } = await fakePorts();
      world.found = [
        foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: false }),
      ];
      await noteRemoved(ports, { key: KEY });
      const result = await respond(ports, base);
      expect(result).toEqual(err(PhotoError.NOT_PENDING, "They were removed from this album"));
      expect(world.calls).toEqual(["readRequests", "readRegistry"]);
    });

    it("answers a Yes to a request this phone saw and no drive still files as REQUEST_CANCELLED, writing nothing", async () => {
      const { world, ports } = await fakePorts();
      world.requesters = { [KEY]: { identity: IDENTITY, viaInvite: false } };
      const result = await respond(ports, base);
      expect(result).toEqual(err(PhotoError.REQUEST_CANCELLED, "The request was cancelled"));
      expect(world.calls).toEqual(["readRequests", "readRegistry"]);
    });

    it("answers a No to a request this phone saw and no drive still files as REQUEST_CANCELLED, writing nothing", async () => {
      const { world, ports } = await fakePorts();
      world.requesters = { [KEY]: { identity: IDENTITY, viaInvite: false } };
      const result = await respond(ports, { ...base, approve: false });
      expect(result).toEqual(err(PhotoError.REQUEST_CANCELLED, "The request was cancelled"));
      expect(world.calls).toEqual(["readRequests", "readRegistry"]);
    });

    it("answers a Yes for a key in the removed note and not listed as NOT_PENDING removed, writing nothing", async () => {
      const { world, ports } = await fakePorts();
      await noteRemoved(ports, { key: KEY });
      const result = await respond(ports, base);
      expect(result).toEqual(err(PhotoError.NOT_PENDING, "They were removed from this album"));
      expect(world.calls).toEqual(["readRequests", "readRegistry"]);
    });

    it("answers a No for a key already listed as ALREADY_ENROLLED, writing nothing", async () => {
      const { world, ports } = await fakePorts();
      world.registry = enrolledMember(KEY);
      const result = await respond(ports, { ...base, approve: false });
      expect(result).toEqual(err(PhotoError.ALREADY_ENROLLED, "Member already enrolled"));
      expect(world.calls).toEqual(["readRequests", "readRegistry"]);
    });

    it("rejects with the same error when a write throws", async () => {
      const { world, ports } = await fakePorts();
      world.found = [
        foundRequest({ requesterKey: KEY, identity: DRIVE_IDENTITY, viaInvite: false }),
      ];
      ports.loadMemberDrive = () => Promise.reject(new Error("boom"));
      await expect(respond(ports, { ...base, askedBy: DRIVE_IDENTITY })).rejects.toThrow("boom");
    });
  });
});
