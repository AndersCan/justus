import { describe, expect, it } from "vite-plus/test";
import type { Drive, DriveStore } from "../../src/ports/drive-store.ts";
import {
  addFakeNode,
  createFakeDriveStore,
  createFakeHub,
  setFakeNodeConnected,
} from "../fakes/fake-world.ts";
import {
  albumNameUpdate,
  albumSummary,
  createAlbumDrive,
  removeAlbumMember,
  rotateAlbum,
  type AlbumSummarySource,
} from "../../src/albums/albums.ts";
import { isEnrolled, parseRegistry } from "../../src/membership/records.ts";

const albumKey = { id: "0123456789abcdef", key: "ab".repeat(32) };
// The key every album in this file is created with; a phone that joins opens the drive with it.
const albumKeyBytes = Buffer.from(albumKey.key, "hex");

type LogEntry = { event: string; fields?: Record<string, unknown> };

function devices(n: number) {
  const hub = createFakeHub();
  return Array.from({ length: n }, () => {
    const node = addFakeNode(hub);
    setFakeNodeConnected({ hub, node, connected: true });
    const events: LogEntry[] = [];
    return {
      drives: createFakeDriveStore({ hub, node }),
      events,
      log: (event: string, fields?: Record<string, unknown>) => events.push({ event, fields }),
    };
  });
}

const json = (value: unknown) => Buffer.from(JSON.stringify(value));

async function until(check: () => Promise<boolean>, options: { ms?: number; what: string }) {
  const { ms = 1000, what } = options;
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error(`${what} within ${ms} ms`);
}

async function created(
  drives: DriveStore,
  id: string,
  name: string,
  device = json({ name: "Maya" }),
) {
  const [err, drive] = await createAlbumDrive(drives, {
    id,
    name,
    albumKey,
    device: async () => device,
  });
  if (err) throw new Error(err.message);
  return drive;
}

const readerSource = (
  overrides: Partial<AlbumSummarySource["record"]> = {},
): AlbumSummarySource => ({
  record: {
    id: "f1",
    name: "Trip",
    role: "reader",
    shareKey: "share",
    createdAt: 5,
    ...overrides,
  },
  selfDrive: { key: "self" },
  memberDrives: new Map(),
  viewers: {},
});

describe("create", () => {
  it("a new album gets a drive of its own that names it to whoever opens it", async () => {
    const [admin, friend] = devices(2);
    const device = json({ name: "Maya" });
    const drive = await created(admin.drives, "f1", "Trip", device);
    const other = await created(admin.drives, "f2", "Other");
    const identity = await admin.drives.openOwn();
    expect(drive.key, "Trip: create: not the identity drive").not.toBe(identity.key);
    expect(drive.key, "Trip: create: differs from a second album").not.toBe(other.key);

    const [err, remote] = await friend.drives.open(drive.key, {
      timeoutMs: 500,
      albumKey: albumKeyBytes,
    });
    expect(err, "Trip: create: friend opens it").toBeNull();
    expect(await remote!.readSmall("/folder.json", 1e6), "Trip: create: names the album").toBe(
      '{"version":1,"name":"Trip","keyId":"0123456789abcdef"}',
    );
    expect(await remote!.readSmall("/device.json", 1e6), "Trip: create: names the device").toBe(
      device.toString(),
    );
  });

  it("a failed write is a value, not a throw", async () => {
    const [admin] = devices(1);
    const failing: DriveStore = {
      ...admin.drives,
      openOwn: async (ns) => {
        const drive = await admin.drives.openOwn(ns);
        return {
          ...drive,
          put: async () => {
            throw new Error("disk full");
          },
        } as Drive;
      },
    };
    const result = await createAlbumDrive(failing, {
      id: "f1",
      name: "Trip",
      albumKey,
      device: async () => json({}),
    });
    expect(result, "Trip: create: failure is returned").toEqual([
      { kind: "write-failed", message: "disk full" },
      null,
    ]);
  });
});

describe("name", () => {
  it("a joined album takes the name its Admin gives it", async () => {
    const [admin, friend, other] = devices(3);
    const drive = await created(admin.drives, "f1", "Trip");
    const [, remote] = await friend.drives.open(drive.key, {
      timeoutMs: 500,
      albumKey: albumKeyBytes,
    });
    expect(
      await albumNameUpdate(remote!, { role: "reader", current: "Joined folder", log: friend.log }),
      "Trip: name: reader takes the Admin's name",
    ).toBe("Trip");
    expect(
      await albumNameUpdate(remote!, { role: "reader", current: "Trip", log: other.log }),
      "Trip: name: unchanged name gives nothing",
    ).toBeUndefined();
  });

  it("an Admin's own album never takes a name from a drive", async () => {
    const [admin] = devices(1);
    const drive = await created(admin.drives, "f1", "Trip");
    const broken = {
      ...drive,
      readSmall: async () => {
        throw new Error("must not read");
      },
    } as Drive;
    expect(
      await albumNameUpdate(broken, { role: "creator", current: "Old", log: admin.log }),
      "Trip: name: Admin keeps its own name",
    ).toBeUndefined();
    expect(admin.events, "Trip: name: nothing was read").toEqual([]);
  });

  it("a missing or broken /folder.json keeps the name shown", async () => {
    const [admin, friend] = devices(2);
    const empty = await admin.drives.openOwn("empty");
    const update = (drive: Drive) =>
      albumNameUpdate(drive, { role: "reader", current: "Joined folder", log: friend.log });
    expect(await update(empty), "Trip: name: missing file").toBeUndefined();
    await empty.put("/folder.json", Buffer.from("not json"));
    expect(await update(empty), "Trip: name: malformed file").toBeUndefined();

    const throwing = {
      ...empty,
      readSmall: async () => {
        throw new Error("io");
      },
    } as Drive;
    expect(await update(throwing), "Trip: name: unreadable file").toBeUndefined();
    expect(friend.events, "Trip: name: read error is logged").toEqual([
      {
        event: "error",
        fields: {
          where: "drive.read",
          drive: empty.key.slice(0, 8),
          path: "/folder.json",
          err: "io",
        },
      },
    ]);
  });
});

describe("list", () => {
  it("an Admin's album counts the Admin and its live members, not the old ones", () => {
    const source: AlbumSummarySource = {
      ...readerSource({
        role: "creator",
        earlier: [{ key: "old", name: "x" }],
        notice: undefined,
      }),
      selfDrive: { key: "share" },
      memberDrives: new Map([
        ["a", 1],
        ["b", 1],
        ["old", 1],
      ]),
    };
    const summary = albumSummary(
      { ...source, record: { ...source.record, invite: { code: "c" } } },
      { ownIdentity: "me" },
    );
    expect(summary.members, "Trip: list: an Admin counts itself").toBe(3);
    expect(summary.driveKey, "Trip: list: Admin shows its drive").toBe("share");
    expect(summary.invite?.owner, "Trip: list: owner defaults to this identity").toBe("me");
    expect("notice" in summary, "Trip: list: no notice key").toBe(false);
    const owned = albumSummary(
      { ...source, record: { ...source.record, invite: { code: "c", owner: "them" } } },
      { ownIdentity: "me" },
    );
    expect(owned.invite?.owner, "Trip: list: a given owner is kept").toBe("them");
  });

  it("lists the identity of each other person read, not this phone, the old ones or unread keys", () => {
    const source: AlbumSummarySource = {
      ...readerSource({
        role: "creator",
        earlier: [{ key: "old", name: "x" }],
        notice: undefined,
      }),
      selfDrive: { key: "share" },
      memberDrives: new Map([
        ["a", 1],
        ["b", 1],
        ["old", 1],
      ]),
      viewers: { v: 1 },
    };
    const identities: Record<string, string> = {
      share: "me",
      a: "ben",
      v: "cara",
      old: "gone",
    };
    function listed(options: Parameters<typeof albumSummary>[1]) {
      return albumSummary(source, options).identities;
    }
    expect(
      {
        others: listed({ ownIdentity: "me", identityOf: (k) => identities[k] }),
        notMe: listed({ ownIdentity: "ben", identityOf: (k) => identities[k] }),
        unread: listed({ ownIdentity: "me", identityOf: () => undefined }),
        noReader: listed({ ownIdentity: "me" }),
      },
      "Trip: list: members and Viewers, no self, old, unread or own identity",
    ).toEqual({
      others: [
        { key: "v", identity: "cara" },
        { key: "a", identity: "ben" },
      ],
      notMe: [{ key: "v", identity: "cara" }],
      unread: undefined,
      noReader: undefined,
    });
  });

  it("a member reports who handed the album to whom; an Admin or a moved album does not", () => {
    const adminChanged = { fromName: "Ada", toName: "Ben" };
    const member = albumSummary(
      { ...readerSource({ role: "member", notice: undefined }), adminChanged },
      { ownIdentity: "me" },
    );
    expect(member.adminChanged, "Trip: list: member reports it").toEqual(adminChanged);
    const creator = albumSummary(
      { ...readerSource({ role: "creator", notice: undefined }), adminChanged },
      { ownIdentity: "me" },
    );
    expect("adminChanged" in creator, "Trip: list: Admin has none").toBe(false);
    const moved = albumSummary(
      { ...readerSource({ role: "member", notice: { kind: "removed" } }), adminChanged },
      { ownIdentity: "me" },
    );
    expect("adminChanged" in moved, "Trip: list: notice hides it").toBe(false);
    const none = albumSummary(readerSource({ role: "member", notice: undefined }), {
      ownIdentity: "me",
    });
    expect("adminChanged" in none, "Trip: list: unset when not followed").toBe(false);
  });

  it("a reader shows no drive of its own unless it asked to write", () => {
    const members = new Map([["a", 1]]);
    const plain = albumSummary({ ...readerSource(), memberDrives: members }, { ownIdentity: "me" });
    expect(plain.driveKey, "Trip: list: reader has no drive").toBe("");
    expect(plain.members, "Trip: list: reader counts the Admin, itself and writers").toBe(3);
    const pending = albumSummary(readerSource({ pending: true }), { ownIdentity: "me" });
    expect(pending.driveKey, "Trip: list: pending reader shows its drive").toBe("self");
    expect(pending.pending, "Trip: list: pending flag").toBe(true);
    const moved = albumSummary(readerSource({ notice: { kind: "moved", ownerName: "Maya" } }), {
      ownIdentity: "me",
    });
    expect(moved.notice, "Trip: list: notice kept").toEqual({ kind: "moved", ownerName: "Maya" });
  });
});

describe("list: invited friends", () => {
  const admin = (extra: object): AlbumSummarySource => ({
    ...readerSource({ role: "creator" }),
    record: { ...readerSource({ role: "creator" }).record, ...extra },
  });

  it("lists waiting friends first, then the rest, each with its role", () => {
    const summary = albumSummary(
      admin({
        invited: ["B"],
        offerOwed: { A: Date.now() },
        invitedRoles: { B: "reader" },
      }),
      { ownIdentity: "me" },
    );
    expect(summary.invitedFriends).toEqual([
      { identity: "A", role: "member" },
      { identity: "B", role: "reader" },
    ]);
  });

  it("lists a friend once when it is both invited and owed", () => {
    const summary = albumSummary(admin({ invited: ["A"], offerOwed: { A: Date.now() } }), {
      ownIdentity: "me",
    });
    expect(summary.invitedFriends).toEqual([{ identity: "A", role: "member" }]);
  });

  it("gives no field when nobody is invited or the album is not the Admin's", () => {
    expect("invitedFriends" in albumSummary(admin({}), { ownIdentity: "me" })).toBe(false);
    const reader = readerSource();
    const summary = albumSummary(
      { ...reader, record: { ...reader.record, invited: ["B"] } },
      { ownIdentity: "me" },
    );
    expect("invitedFriends" in summary).toBe(false);
  });
});

describe("list: live invite links", () => {
  const now = Date.now();
  const source = (role: "creator" | "member", links: object[]): AlbumSummarySource => {
    const base = readerSource({ role });
    return {
      ...base,
      record: { ...base.record, invite: { code: "c", links } },
    } as AlbumSummarySource;
  };
  const links = [
    { from: now - 3000, to: now + 60_000 },
    { from: now - 2000, to: now + 90_000, ended: now - 1000 },
    { from: now - 1000, to: now + 120_000 },
    { from: now - 5000, to: now - 1 },
  ];

  it("lists the links that still work, newest first, without ended or run-out ones", () => {
    const summary = albumSummary(source("creator", links), { ownIdentity: "me" });
    expect(summary.invite?.links).toEqual([
      { madeAt: now - 1000, endsAt: now + 120_000 },
      { madeAt: now - 3000, endsAt: now + 60_000 },
    ]);
  });

  it("marks the links from before the last Remove", () => {
    const album = source("creator", links);
    const removals = { ben: { name: "Ben", at: now - 4000 } };
    const unknownRemovals = { key: { name: "Cy", at: now - 2000 } };
    const record = { ...album.record, removals, unknownRemovals };
    const summary = albumSummary({ ...album, record }, { ownIdentity: "me" });
    expect(summary.invite?.links).toEqual([
      { madeAt: now - 1000, endsAt: now + 120_000 },
      { madeAt: now - 3000, endsAt: now + 60_000, beforeRemove: true },
    ]);
  });

  it("is an empty list when none works", () => {
    const summary = albumSummary(source("creator", [links[1]!, links[3]!]), { ownIdentity: "me" });
    expect(summary.invite?.links).toEqual([]);
  });

  it("gives a member no list", () => {
    const summary = albumSummary(source("member", links), { ownIdentity: "me" });
    expect(summary.invite && "links" in summary.invite).toBe(false);
  });
});

describe("list: Viewers are counted", () => {
  const adminAlbum = (memberKeys: string[], viewers: string[]): AlbumSummarySource => ({
    ...readerSource({ role: "creator" }),
    selfDrive: { key: "share" },
    memberDrives: new Map(memberKeys.map((k) => [k, 1])),
    viewers: Object.fromEntries(viewers.map((k) => [k, {}])),
  });
  const count = (source: AlbumSummarySource) => albumSummary(source, { ownIdentity: "me" }).members;

  it("the Admin alone is 1", () => {
    expect(count(adminAlbum([], []))).toBe(1);
  });

  it("the Admin, a Collaborator and a Viewer are 3 on all three phones", () => {
    expect(count(adminAlbum(["c"], ["v"]))).toBe(3);
    const collaborator: AlbumSummarySource = {
      ...readerSource({ role: "member" }),
      selfDrive: { key: "c" },
      memberDrives: new Map(),
      viewers: { v: {} },
    };
    expect(count(collaborator)).toBe(3);
    const viewer: AlbumSummarySource = {
      ...readerSource(),
      selfDrive: { key: "v" },
      memberDrives: new Map([["c", 1]]),
      viewers: { v: {} },
    };
    expect(count(viewer)).toBe(3);
  });

  it("a pending reader with the Admin only is 2", () => {
    expect(count(readerSource({ pending: true }))).toBe(2);
  });

  it("a key in both lists counts once", () => {
    expect(count(adminAlbum(["c"], ["c"]))).toBe(2);
  });

  it("people still moving count once each, whether or not their identity is known", () => {
    const source = adminAlbum(["c"], []);
    source.record = {
      ...source.record,
      earlier: [{ key: "old", name: "Nils" }],
      moving: { i1: { key: "old" }, i2: { key: "ny" }, i3: { key: "c" } },
      movingUnknown: { a: { key: "a" }, b: { key: "b" } },
    };
    // The Admin, "c", "old", "ny", "a" and "b".
    expect(count(source)).toBe(6);
  });

  it("after a handover the Admin counted is the last one in the chain", () => {
    const member: AlbumSummarySource = {
      ...readerSource({ role: "member", shareKey: "ada", adminChain: ["ada", "ben"] }),
      selfDrive: { key: "cy" },
    };
    expect(count(member)).toBe(2);
    expect(count({ ...member, selfDrive: { key: "ben" } })).toBe(1);
  });
});

describe("remove", () => {
  async function albumWithMembers(admin: ReturnType<typeof devices>[number], keys: string[]) {
    const drive = await created(admin.drives, "f1", "Trip");
    const members = Object.fromEntries(keys.map((k) => [k, { key: k, name: k, addedAt: 1 }]));
    await drive.put("/members.json", json({ version: 1, members }));
    return drive;
  }
  const M = "1a".repeat(32);
  const N = "1b".repeat(32);

  it("a removed member drops out of the album on every device", async () => {
    const [admin, friend] = devices(2);
    const drive = await albumWithMembers(admin, [M, N]);
    const [, remote] = await friend.drives.open(drive.key, {
      timeoutMs: 500,
      albumKey: albumKeyBytes,
    });
    const [err, registry] = await removeAlbumMember(drive, { memberKey: M, log: admin.log });
    expect(err, "Trip: remove: succeeds").toBeNull();
    expect(Object.keys(registry!.members), "Trip: remove: only N is left").toEqual([N]);
    await until(
      async () =>
        !isEnrolled(parseRegistry((await remote!.readSmall("/members.json", 1e6)) ?? null), M),
      { what: "friend sees M removed" },
    );
    const seen = parseRegistry((await remote!.readSmall("/members.json", 1e6)) ?? null);
    expect(isEnrolled(seen, N), "Trip: remove: N stays enrolled").toBe(true);
  });

  it("removing someone who is not a member writes nothing", async () => {
    const [admin] = devices(1);
    const drive = await albumWithMembers(admin, [N]);
    const before = drive.stats().length;
    const result = await removeAlbumMember(drive, { memberKey: M, log: admin.log });
    expect(result[0]?.kind, "Trip: remove: not a member").toBe("no-such-member");
    expect(drive.stats().length, "Trip: remove: nothing written").toBe(before);
  });

  it("only the Admin's device can remove a member", async () => {
    const [admin, friend] = devices(2);
    const drive = await albumWithMembers(admin, [M]);
    const [, remote] = await friend.drives.open(drive.key, {
      timeoutMs: 500,
      albumKey: albumKeyBytes,
    });
    await until(async () => (await remote!.readSmall("/members.json", 1e6)) !== undefined, {
      what: "friend has the registry",
    });
    const result = await removeAlbumMember(remote!, { memberKey: M, log: friend.log });
    expect(result[0]?.kind, "Trip: remove: replica refuses the write").toBe("write-failed");
    const still = parseRegistry((await drive.readSmall("/members.json", 1e6)) ?? null);
    expect(isEnrolled(still, M), "Trip: remove: Admin's registry keeps M").toBe(true);
  });
});

describe("rotate", () => {
  const M = "1a".repeat(32);
  const N = "1b".repeat(32);
  const device = json({ name: "Maya" });

  // A plain album from before album keys: rotateAlbum only migrates these.
  async function oldAlbum(admin: ReturnType<typeof devices>[number]) {
    const drive = await admin.drives.openOwn("folder/f1");
    await drive.put("/photos/a.jpg", Buffer.from("photo-a"), { metadata: { sha256: "aa" } });
    await drive.put("/thumbs/a.jpg", Buffer.from("thumb-a"));
    await drive.put(
      "/members.json",
      json({
        version: 1,
        members: {
          [M]: { key: M, name: "Ben", addedAt: 1 },
          [N]: { key: N, name: "Cy", addedAt: 2 },
        },
      }),
    );
    await drive.put(
      "/removed.json",
      json({ version: 1, removed: { [`${M}:1`]: { at: 1 }, [`${"1c".repeat(32)}:1`]: { at: 2 } } }),
    );
    return drive;
  }

  const ports = (d: ReturnType<typeof devices>[number]) => ({
    drives: d.drives,
    log: d.log,
    openTimeoutMs: 500,
  });

  it("an album moves to a new key and keeps its photos, members and tombstones", async () => {
    const [admin] = devices(1);
    const old = await oldAlbum(admin);
    const [err, rotated] = await rotateAlbum(ports(admin), {
      record: { id: "f1", name: "Trip", shareKey: old.key },
      ownDrive: await admin.drives.openOwn(),
      device: async () => device,
      inviteCode: "code-1",
      now: 42,
    });
    expect(err, "Trip: rotate: succeeds").toBeNull();
    expect(rotated!.shareKey, "Trip: rotate: the album moves to a new key").not.toBe(old.key);
    expect(Object.keys(rotated!), "Trip: rotate: result key order").toEqual([
      "shareKey",
      "driveKey",
      "invite",
      "earlier",
      "notice",
      "rotatedAt",
    ]);
    expect(rotated, "Trip: rotate: result").toMatchObject({
      driveKey: rotated!.shareKey,
      invite: { code: "code-1" },
      earlier: [
        { key: M, name: "Ben" },
        { key: N, name: "Cy" },
      ],
      notice: { kind: "newKey" },
      rotatedAt: 42,
    });
    const target = await admin.drives.openOwn("album/f1");
    expect(target.key, "Trip: rotate: lands on album/<id>").toBe(rotated!.shareKey);
    expect(await target.readSmall("/folder.json", 1e6), "Trip: rotate: names the album").toBe(
      '{"version":1,"name":"Trip"}',
    );
    expect(await target.readSmall("/device.json", 1e6), "Trip: rotate: names the device").toBe(
      device.toString(),
    );
    expect(
      Buffer.from((await target.readBytes("/photos/a.jpg")) ?? []).toString(),
      "Trip: rotate: photo",
    ).toBe("photo-a");
    expect(
      Buffer.from((await target.readBytes("/thumbs/a.jpg")) ?? []).toString(),
      "Trip: rotate: thumb",
    ).toBe("thumb-a");
  });

  it("tombstones of people who are not earlier members are dropped", async () => {
    const [admin] = devices(1);
    const old = await oldAlbum(admin);
    await rotateAlbum(ports(admin), {
      record: { id: "f1", name: "Trip", shareKey: old.key },
      ownDrive: await admin.drives.openOwn(),
      device: async () => device,
      inviteCode: "c",
      now: 1,
    });
    const target = await admin.drives.openOwn("album/f1");
    const removed = JSON.parse((await target.readSmall("/removed.json", 1e6)) ?? "{}");
    expect(Object.keys(removed.removed), "Trip: rotate: only earlier members' tombstones").toEqual([
      `${M}:1`,
    ]);
  });

  it("an album on the identity drive moves without releasing it", async () => {
    const [admin] = devices(1);
    const own = await admin.drives.openOwn();
    await own.put("/photos/a.jpg", Buffer.from("photo-a"));
    let released = 0;
    const counting: DriveStore = {
      ...admin.drives,
      release: async (d) => {
        if (d.key === own.key) released++;
        return admin.drives.release(d);
      },
    };
    const [err, rotated] = await rotateAlbum(
      { ...ports(admin), drives: counting },
      {
        record: { id: "f1", name: "Trip", shareKey: own.key },
        ownDrive: own,
        device: async () => device,
        inviteCode: "c",
        now: 1,
      },
    );
    expect(err, "Trip: rotate: identity-drive album moves").toBeNull();
    expect(rotated!.shareKey, "Trip: rotate: new key").not.toBe(own.key);
    expect(released, "Trip: rotate: identity drive stays open").toBe(0);
  });

  it("a failed copy returns an error, and running it again finishes the move", async () => {
    const [admin] = devices(1);
    const old = await oldAlbum(admin);
    const record = { id: "f1", name: "Trip", shareKey: old.key };
    const own = await admin.drives.openOwn();
    let failures = 1;
    const flaky: DriveStore = {
      ...admin.drives,
      openOwn: async (ns) => {
        const drive = await admin.drives.openOwn(ns);
        if (ns !== "album/f1") return drive;
        return {
          ...drive,
          key: drive.key,
          put: async (...args: Parameters<Drive["put"]>) => {
            if (failures-- > 0) throw new Error("disk full");
            return drive.put(...args);
          },
        } as Drive;
      },
    };
    const first = await rotateAlbum(
      { ...ports(admin), drives: flaky },
      { record, ownDrive: own, device: async () => device, inviteCode: "c", now: 1 },
    );
    expect(first, "Trip: rotate: failure is returned").toEqual([
      { kind: "rotate-failed", message: "disk full" },
      null,
    ]);
    expect(record.shareKey, "Trip: rotate: record is untouched").toBe(old.key);
    const [err, rotated] = await rotateAlbum(ports(admin), {
      record,
      ownDrive: own,
      device: async () => device,
      inviteCode: "c",
      now: 2,
    });
    expect(err, "Trip: rotate: second run succeeds").toBeNull();
    const target = await admin.drives.openOwn("album/f1");
    expect(rotated!.shareKey, "Trip: rotate: same new key").toBe(target.key);
    expect(
      Buffer.from((await target.readBytes("/photos/a.jpg")) ?? []).toString(),
      "Trip: rotate: photo",
    ).toBe("photo-a");
  });

  it("an old drive that cannot be opened is an error value", async () => {
    const [admin] = devices(1);
    const own = await admin.drives.openOwn();
    const unreachable: DriveStore = {
      ...admin.drives,
      open: async () => [new Error("drive not ready"), null],
    };
    const [err, rotated] = await rotateAlbum(
      { ...ports(admin), drives: unreachable },
      {
        record: { id: "f1", name: "Trip", shareKey: "ab".repeat(32) },
        ownDrive: own,
        device: async () => device,
        inviteCode: "c",
        now: 1,
      },
    );
    expect(err, "Trip: rotate: open failure").toEqual({
      kind: "rotate-failed",
      message: "drive not ready",
    });
    expect(rotated, "Trip: rotate: nothing returned").toBeNull();
  });
});

describe("device record", () => {
  it("createAlbumDrive and rotateAlbum ask device() for the new drive's own key", async () => {
    const [admin] = devices(1);
    const asked: string[] = [];
    const device = async (key: string) => {
      asked.push(key);
      return json({ name: "Maya" });
    };
    const [, drive] = await createAlbumDrive(admin.drives, {
      id: "f1",
      name: "Trip",
      albumKey,
      device,
    });
    // rotateAlbum moves plain albums only, so the album it moves is plain.
    const plain = await admin.drives.openOwn("folder/plain");
    const [, rotated] = await rotateAlbum(
      { drives: admin.drives, log: admin.log, openTimeoutMs: 500 },
      {
        record: { id: "f1", name: "Trip", shareKey: plain.key },
        ownDrive: await admin.drives.openOwn(),
        device,
        inviteCode: "c",
        now: 1,
      },
    );
    expect(asked, "Trip: create then rotate: device() gets each new drive's key").toEqual([
      drive!.key,
      rotated!.shareKey,
    ]);
  });

  it("only the Admin's album names who left, and only when someone did", () => {
    const admin = (whoLeft: string[] | undefined) =>
      albumSummary(
        {
          ...readerSource({ role: "creator" }),
          record: { ...readerSource({ role: "creator" }).record, whoLeft },
        },
        { ownIdentity: "me" },
      );
    expect(admin(["Ben", "Cara"]).whoLeft, "Trip: list: Admin sees the names").toEqual([
      "Ben",
      "Cara",
    ]);
    expect("whoLeft" in admin([]), "Trip: list: empty list shows no key").toBe(false);
    expect("whoLeft" in admin(undefined), "Trip: list: unset shows no key").toBe(false);
    const member = albumSummary(
      {
        ...readerSource({ role: "member" }),
        record: { ...readerSource({ role: "member" }).record, whoLeft: ["Ben"] },
      },
      { ownIdentity: "me" },
    );
    expect("whoLeft" in member, "Trip: list: a Member never sees it").toBe(false);
  });
  it("everyone but the Admin names who joined, only when someone did and no notice stands", () => {
    const view = (
      role: "creator" | "member",
      whoJoined: { name: string }[] | undefined,
      notice?: object,
    ) => {
      const src = readerSource({ role });
      return albumSummary(
        {
          ...src,
          record: { ...src.record, whoJoined, ...(notice ? { notice } : {}) },
        } as typeof src,
        { ownIdentity: "me" },
      );
    };
    expect(
      view("member", [{ name: "Cy" }, { name: "Di" }]).whoJoined,
      "Trip: member sees names",
    ).toEqual(["Cy", "Di"]);
    expect("whoJoined" in view("creator", [{ name: "Cy" }]), "Trip: the Admin never sees it").toBe(
      false,
    );
    expect("whoJoined" in view("member", []), "Trip: empty shows no key").toBe(false);
    expect("whoJoined" in view("member", undefined), "Trip: unset shows no key").toBe(false);
    expect(
      "whoJoined" in view("member", [{ name: "Cy" }], { kind: "removed" }),
      "Trip: a notice hides it",
    ).toBe(false);
  });
});
