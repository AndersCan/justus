import { describe, expect, test } from "vite-plus/test";
import type { FolderSummary } from "@justus/core";
import { albumsWithFriend, friendAlbums, isOutOfReach } from "./friend-albums";

const BEN = "b".repeat(64);

function album(extra: Partial<FolderSummary>): FolderSummary {
  return {
    id: "a",
    name: "Summer",
    role: "creator",
    shareKey: "s",
    driveKey: "d",
    members: 2,
    addedAt: 0,
    ...extra,
  };
}

describe("albumsWithFriend", () => {
  test("lists only albums the person runs, with every key the friend has there", () => {
    const albums = [
      album({
        id: "a",
        identities: [
          { key: "k1", identity: BEN },
          { key: "k2", identity: BEN },
        ],
      }),
      album({ id: "b", role: "member", identities: [{ key: "k3", identity: BEN }] }),
      album({ id: "c", identities: [{ key: "k4", identity: "c".repeat(64) }] }),
      album({ id: "d" }),
    ];
    expect(albumsWithFriend({ albums, identity: BEN })).toEqual([
      { id: "a", name: "Summer", keys: ["k1", "k2"] },
    ]);
  });

  test("compares identities in lower case", () => {
    const albums = [album({ identities: [{ key: "k1", identity: BEN.toUpperCase() }] })];
    expect(albumsWithFriend({ albums, identity: BEN })).toHaveLength(1);
  });
});

describe("friendAlbums", () => {
  const lists = (folders: FolderSummary[], archived: FolderSummary[] = []) => ({
    identity: BEN,
    folders,
    archived,
  });
  const CAL = "c".repeat(64);

  test("a friend in the identities is shared and not offered, in lower case too", () => {
    const summer = album({ identities: [{ key: "k", identity: BEN.toUpperCase() }] });
    const { shared, addable } = friendAlbums(lists([summer]));
    expect(shared).toEqual([summer]);
    expect(addable).toEqual([]);
  });

  test("an archived album is shared and never offered", () => {
    const old = album({
      id: "o",
      archivedAt: 1,
      identities: [{ key: "k", identity: BEN }],
    } as never);
    const { shared, addable } = friendAlbums(lists([], [old]));
    expect(shared).toEqual([old]);
    expect(addable).toEqual([]);
  });

  test("an archived album he is not in is never offered", () => {
    const old = album({ id: "o", members: 1 });
    expect(friendAlbums(lists([], [old]))).toEqual({ shared: [], addable: [] });
  });

  test("an album this phone was removed from is not shared", () => {
    const gone = album({
      identities: [{ key: "k", identity: BEN }],
      notice: { kind: "removed" } as never,
    });
    expect(friendAlbums(lists([gone])).shared).toEqual([]);
  });

  test("an invited friend is in neither list", () => {
    const waiting = album({ invitedFriends: [{ identity: BEN, name: "Ben" } as never] });
    expect(friendAlbums(lists([waiting]))).toEqual({ shared: [], addable: [] });
  });

  test("an album someone has not been read in is offered only once every other person is read", () => {
    const one = [{ key: "k", identity: CAL }];
    const unread = album({ id: "u", members: 3, identities: one });
    const read = album({ id: "r", members: 2, identities: one });
    expect(friendAlbums(lists([unread, read])).addable).toEqual([read]);
  });

  test("an album where this phone is only a member is in neither list", () => {
    const theirs = album({ role: "member", members: 2, identities: [{ key: "k", identity: CAL }] });
    expect(friendAlbums(lists([theirs]))).toEqual({ shared: [], addable: [] });
  });

  test("an album the person is alone in is offered", () => {
    const alone = album({ members: 1 });
    expect(friendAlbums(lists([alone])).addable).toEqual([alone]);
  });
});

describe("a friend this phone cannot find", () => {
  const withBen = album({ identities: [{ key: "bs", identity: BEN }] } as Partial<FolderSummary>);
  const nobodyRead = album({ identities: [] });

  test.each([
    { met: [], folders: [], isOut: true, when: "came along to a new phone" },
    { met: [BEN], folders: [], isOut: false, when: "came by a friend link" },
    { met: [], folders: [withBen], isOut: false, when: "shares an album" },
    {
      met: [],
      folders: [nobodyRead],
      isOut: false,
      when: "may be in an album that is not read yet",
    },
    { met: undefined, folders: [], isOut: false, when: "was not looked up yet" },
  ])("$isOut when the friend $when", ({ met, folders, isOut }) => {
    expect(isOutOfReach({ identity: BEN, met, folders, archived: [] })).toBe(isOut);
  });
});
