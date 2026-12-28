import { describe, expect, test } from "vite-plus/test";
import type { AlbumServing } from "../albums/serve-rule";
import type { Standings } from "../albums/album-standings";
import type { StandingName } from "../albums/person-in-album-machine";
import { relationOf } from "./relation";

const SELF_KEY = "a".repeat(64);
const ADMIN_KEY = "b".repeat(64);

interface AlbumOptions {
  standing?: StandingName;
  areListsRead?: boolean;
}

function album(options: AlbumOptions): { serving: AlbumServing } {
  const standings: Standings =
    options.standing === undefined
      ? {}
      : { [SELF_KEY]: { name: options.standing, counter: 0, wasListed: true } };
  return {
    serving: {
      areListsRead: options.areListsRead ?? true,
      admin: ADMIN_KEY,
      standings,
      whose: (person) => ({ person, isShutOut: false }),
    },
  };
}

const base = { identity: SELF_KEY, isBlocked: false, isFriend: false };

describe("relationOf", () => {
  test("a blocked person is a stranger, even when a friend or in an album", () => {
    expect(
      relationOf({
        ...base,
        isBlocked: true,
        isFriend: true,
        albums: [album({ standing: "inAlbum" })],
      }),
    ).toBe("stranger");
  });

  test("a friend is close without any album", () => {
    expect(relationOf({ ...base, isFriend: true, albums: [] })).toBe("close");
  });

  test("a friend is close even while lists are unread", () => {
    expect(relationOf({ ...base, isFriend: true, albums: [album({ areListsRead: false })] })).toBe(
      "close",
    );
  });

  test("a Viewer or member in the album (inAlbum) is close", () => {
    expect(relationOf({ ...base, albums: [album({ standing: "inAlbum" })] })).toBe("close");
  });

  test("being let in (lettingIn) is close", () => {
    expect(relationOf({ ...base, albums: [album({ standing: "lettingIn" })] })).toBe("close");
  });

  test("the album's Admin is close, also with lists unread", () => {
    expect(
      relationOf({
        identity: ADMIN_KEY,
        isBlocked: false,
        isFriend: false,
        albums: [album({ areListsRead: false })],
      }),
    ).toBe("close");
    expect(
      relationOf({
        identity: ADMIN_KEY,
        isBlocked: false,
        isFriend: false,
        albums: [album({ standing: "unknown" })],
      }),
    ).toBe("close");
  });

  test("one album giving them the drives is enough, whichever others say", () => {
    const albums = [album({ standing: "removed" }), album({ standing: "inAlbum" })];
    expect(relationOf({ ...base, albums })).toBe("close");
  });

  test("asked is not close: with lists read it is a stranger", () => {
    expect(relationOf({ ...base, albums: [album({ standing: "asked" })] })).toBe("stranger");
  });

  test("removing, removed and left are not close, even with an unread list elsewhere", () => {
    for (const standing of ["removing", "removed", "left"] as const) {
      expect(relationOf({ ...base, albums: [album({ standing })] })).toBe("stranger");
    }
  });

  test("an unknown standing with lists read is a stranger", () => {
    expect(relationOf({ ...base, albums: [album({ standing: "unknown" })] })).toBe("stranger");
  });

  test("an album whose lists are not read yet makes them unknown", () => {
    expect(relationOf({ ...base, albums: [album({ areListsRead: false })] })).toBe("unknown");
    expect(
      relationOf({
        ...base,
        albums: [album({ standing: "asked" }), album({ areListsRead: false })],
      }),
    ).toBe("unknown");
  });

  test("a removed person in an album with lists unread is unknown, not close", () => {
    expect(
      relationOf({ ...base, albums: [album({ standing: "removed", areListsRead: false })] }),
    ).toBe("unknown");
  });

  test("no album and no friend is a stranger", () => {
    expect(relationOf({ ...base, albums: [] })).toBe("stranger");
  });
});
