import type { ComputersSummary, OwnComputer } from "@justus/core";
import { describe, expect, test } from "vite-plus/test";

import { copy } from "../../copy/copy";
import {
  albumLine,
  type AlbumOnComputer,
  albumOnComputer,
  albumOnComputers,
  savesNow,
  savingComputers,
} from "./album-on-computer";

const ALBUM = "album-a";

function ownComputer(name: string, overrides: Partial<OwnComputer> = {}): OwnComputer {
  return {
    identity: `id-${name}`,
    name,
    isOnline: false,
    saves: { photosLeft: 0, albumsLeft: 0 },
    ...overrides,
  };
}

function summaryOf(computers: OwnComputer[]): ComputersSummary {
  return { isComputer: false, computers };
}

interface StateOfOptions {
  name: string;
  kind: AlbumOnComputer["kind"];
  notKept?: number;
  photosLeft?: number;
}

function stateOf(options: StateOfOptions): AlbumOnComputer {
  return {
    computer: { identity: `id-${options.name}`, name: options.name, isOnline: true },
    kind: options.kind,
    photosLeft: options.photosLeft ?? 0,
    notKept: options.notKept ?? 0,
  };
}

describe("savingComputers", () => {
  test("is empty before a summary arrives", () => {
    expect(savingComputers(undefined)).toEqual([]);
  });

  test("leaves out a computer without saves", () => {
    const onComputer = { identity: "id-mum", name: "Mum", isOnline: false };
    const ben = ownComputer("Ben");
    expect(savingComputers(summaryOf([onComputer, ben]))).toEqual([ben]);
  });

  test("keeps the summary's order", () => {
    const ben = ownComputer("Ben");
    const carol = ownComputer("Carol");
    expect(savingComputers(summaryOf([carol, ben]))).toEqual([carol, ben]);
  });
});

describe("albumOnComputer", () => {
  test("is undefined without an entry for the album", () => {
    const options = { albumId: ALBUM, photos: [] };
    expect(albumOnComputer(ownComputer("Ben"), options)).toBeUndefined();
  });

  test("is undefined when the entries are for other albums", () => {
    const options = { albumId: ALBUM, photos: [] };
    const otherAlbum = ownComputer("Ben", { albums: [{ id: "other", photosLeft: 0 }] });
    expect(albumOnComputer(otherAlbum, options)).toBeUndefined();
  });

  test("is unread without photosLeft, keeping notKept", () => {
    const options = { albumId: ALBUM, photos: [] };
    const ben = ownComputer("Ben", { albums: [{ id: ALBUM, notKept: 2 }] });
    expect(albumOnComputer(ben, options)).toEqual({
      computer: ben,
      kind: "unread",
      photosLeft: 0,
      notKept: 2,
    });
  });

  test("is unread while a connected computer's first count is not settled", () => {
    const options = { albumId: ALBUM, photos: [] };
    const ben = ownComputer("Ben", { isOnline: true, albums: [{ id: ALBUM, photosLeft: 0 }] });
    expect(albumOnComputer(ben, options)).toEqual({
      computer: ben,
      kind: "unread",
      photosLeft: 0,
      notKept: 0,
      hadAllUntil: undefined,
      lacksAfter: Infinity,
      isNow: false,
    });
  });

  test("is unread without photosLeft, with notKept 0 when unset", () => {
    const options = { albumId: ALBUM, photos: [] };
    const carol = ownComputer("Carol", { albums: [{ id: ALBUM }] });
    expect(albumOnComputer(carol, options)).toEqual({
      computer: carol,
      kind: "unread",
      photosLeft: 0,
      notKept: 0,
    });
  });

  test("counts my photos of the album that the count can be without", () => {
    const options = {
      albumId: ALBUM,
      photos: [
        { folderId: ALBUM, mine: true, addedAt: 150 },
        { folderId: ALBUM, mine: true, addedAt: 100 },
      ],
    };
    const ben = ownComputer("Ben", {
      albums: [{ id: ALBUM, photosLeft: 0, coversUntil: 100, isNow: true }],
    });
    expect(albumOnComputer(ben, options)).toMatchObject({ kind: "left", photosLeft: 1 });
    // A count over 0 can have some of them in it already.
    const album = { id: ALBUM, photosLeft: 3, coversUntil: 100 };
    const still = ownComputer("Ben", { albums: [album] });
    expect(albumOnComputer(still, options)?.photosLeft).toBe(3);
  });

  test("is left for a photo that the count can be without, also one of somebody else", () => {
    const album = { id: ALBUM, photosLeft: 0, isNow: true as const };
    const kinds = [
      { count: { ...album, coversUntil: 100 }, addedAt: 101, mine: true },
      { count: { ...album, coversUntil: 100 }, addedAt: 101, mine: undefined },
      { count: { ...album, coversUntil: 100 }, addedAt: 100, mine: true },
      // Just after a start: only what was added since is known to be missing.
      { count: { id: ALBUM, photosLeft: 0, uncountedFrom: 101 }, addedAt: 101, mine: true },
      { count: { id: ALBUM, photosLeft: 0, uncountedFrom: 101 }, addedAt: 100, mine: true },
    ].map(({ count, ...photo }) => {
      const ben = ownComputer("Ben", { isOnline: true, albums: [count] });
      return albumOnComputer(ben, { albumId: ALBUM, photos: [{ ...photo, folderId: ALBUM }] })
        ?.kind;
    });
    expect(kinds).toEqual(["left", "left", "has", "left", "unread"]);
  });

  test("never counts photos of other albums", () => {
    const options = {
      albumId: ALBUM,
      photos: [{ folderId: "other", mine: true, addedAt: 150 }],
    };
    const ben = ownComputer("Ben", {
      isOnline: true,
      albums: [{ id: ALBUM, photosLeft: 0, coversUntil: 100, isNow: true }],
    });
    expect(albumOnComputer(ben, options)?.kind).toBe("has");
  });

  test("is left with the sum, connected or not", () => {
    const options = { albumId: ALBUM, photos: [] };
    const ben = ownComputer("Ben", {
      isOnline: false,
      albums: [{ id: ALBUM, photosLeft: 2, coversUntil: 100, isNow: true, notKept: 1 }],
    });
    expect(albumOnComputer(ben, options)).toEqual({
      computer: ben,
      kind: "left",
      photosLeft: 2,
      notKept: 1,
      hadAllUntil: undefined,
      lacksAfter: undefined,
      isNow: false,
    });
  });

  test("is has when nothing is left, it is connected and it had time to count", () => {
    const options = { albumId: ALBUM, photos: [] };
    const ben = ownComputer("Ben", {
      isOnline: true,
      albums: [{ id: ALBUM, photosLeft: 0, coversUntil: 100, isNow: true }],
    });
    expect(albumOnComputer(ben, options)?.kind).toBe("has");
  });

  test("is had when nothing is left and it is offline", () => {
    const options = { albumId: ALBUM, photos: [] };
    const offline = ownComputer("Ben", {
      albums: [{ id: ALBUM, photosLeft: 0, coversUntil: 100 }],
    });
    expect(albumOnComputer(offline, options)?.kind).toBe("had");
  });

  test("is had when nothing was left and it is off before its count settled", () => {
    const options = { albumId: ALBUM, photos: [] };
    const unsaid = ownComputer("Carol", {
      isOnline: false,
      albums: [{ id: ALBUM, photosLeft: 0 }],
    });
    expect(albumOnComputer(unsaid, options)?.kind).toBe("had");
  });
});

test("savesNow says nothing of a connected computer that did not count every album again", () => {
  const saves = { photosLeft: 0, albumsLeft: 0 };
  const albums = [{ id: ALBUM, photosLeft: 0, coversUntil: 100 }];
  const back = ownComputer("Ben", { isOnline: true, saves, albums });
  const isNow = true as const;
  const words = [
    savesNow(back, { photos: [] }),
    savesNow({ ...back, isOnline: false }, { photos: [] }),
    savesNow({ ...back, albums: [{ ...albums[0], isNow }] }, { photos: [] }),
    savesNow({ ...back, saves: { ...saves, photosLeft: 2 } }, { photos: [] }),
  ];
  expect(words).toEqual([undefined, saves, saves, { ...saves, photosLeft: 2 }]);
});

test("savesNow adds what this phone added since each whole count", () => {
  const photos = [
    { folderId: ALBUM, mine: true, addedAt: 150 },
    { folderId: "counted", mine: true, addedAt: 150 },
  ];
  const ben = ownComputer("Ben", {
    saves: { photosLeft: 3, albumsLeft: 0 },
    albums: [
      { id: ALBUM, photosLeft: 0, coversUntil: 100 },
      { id: "counted", photosLeft: 3, coversUntil: 100 },
    ],
  });
  expect(savesNow(ben, { photos })).toEqual({ photosLeft: 4, albumsLeft: 0 });
  expect(savesNow({ ...ben, saves: undefined }, { photos })).toBeUndefined();
});

describe("albumOnComputers", () => {
  test("is empty before a summary arrives", () => {
    expect(albumOnComputers(undefined, { albumId: ALBUM, photos: [] })).toEqual([]);
  });

  test("leaves out computers that said nothing about the album", () => {
    const ben = ownComputer("Ben");
    const states = albumOnComputers(summaryOf([ben]), { albumId: ALBUM, photos: [] });
    expect(states).toEqual([]);
  });

  test("orders has, then had, then left, then unread", () => {
    const options = { albumId: ALBUM, photos: [] };
    const unread = ownComputer("Unread", { albums: [{ id: ALBUM }] });
    const left = ownComputer("Left", {
      albums: [{ id: ALBUM, photosLeft: 1, coversUntil: 1, isNow: true }],
    });
    const had = ownComputer("Had", {
      albums: [{ id: ALBUM, photosLeft: 0, coversUntil: 1 }],
    });
    const has = ownComputer("Has", {
      isOnline: true,
      albums: [{ id: ALBUM, photosLeft: 0, coversUntil: 1, isNow: true }],
    });
    const states = albumOnComputers(summaryOf([unread, left, had, has]), options);
    expect(states.map((state) => state.computer.name)).toEqual(["Has", "Had", "Left", "Unread"]);
  });

  test("orders left with the fewest photos left first", () => {
    const options = { albumId: ALBUM, photos: [] };
    const many = ownComputer("Many", {
      albums: [{ id: ALBUM, photosLeft: 3, coversUntil: 1, isNow: true }],
    });
    const few = ownComputer("Few", {
      albums: [{ id: ALBUM, photosLeft: 1, coversUntil: 1, isNow: true }],
    });
    const states = albumOnComputers(summaryOf([many, few]), options);
    expect(states.map((state) => state.computer.name)).toEqual(["Few", "Many"]);
  });

  test("orders the same kind by fewer notKept, then by the summary's order", () => {
    const options = { albumId: ALBUM, photos: [] };
    const cleared = ownComputer("Cleared", {
      albums: [{ id: ALBUM, coversUntil: 1, isNow: true, notKept: 1 }],
    });
    const firstFull = ownComputer("FirstFull", {
      albums: [{ id: ALBUM, coversUntil: 1, isNow: true }],
    });
    const secondFull = ownComputer("SecondFull", {
      albums: [{ id: ALBUM, coversUntil: 1, isNow: true }],
    });
    const states = albumOnComputers(summaryOf([cleared, firstFull, secondFull]), options);
    expect(states.map((state) => state.computer.name)).toEqual([
      "FirstFull",
      "SecondFull",
      "Cleared",
    ]);
  });
});

describe("albumLine", () => {
  test("says the computer has the album", () => {
    const line = albumLine(stateOf({ name: "Ben", kind: "has" }));
    expect(line).toBe(copy("own_computers.has_album", { name: "Ben" }));
  });

  test("says what the computer has except the originals it cleared", () => {
    const line = albumLine(stateOf({ name: "Ben", kind: "has", notKept: 2 }));
    expect(line).toBe(copy("own_computers.has_album_except", { name: "Ben", n: 2 }));
  });

  test("says the computer had the album when last connected", () => {
    const line = albumLine(stateOf({ name: "Ben", kind: "had" }));
    expect(line).toBe(copy("own_computers.had_album", { name: "Ben" }));
  });

  test("says what the computer had except the originals it cleared", () => {
    const line = albumLine(stateOf({ name: "Ben", kind: "had", notKept: 3 }));
    expect(line).toBe(copy("own_computers.had_album_except", { name: "Ben", n: 3 }));
  });

  test("says how many photos are left to save", () => {
    const line = albumLine(stateOf({ name: "Ben", kind: "left", photosLeft: 3 }));
    expect(line).toBe(copy("own_computers.photos_left", { n: 3, name: "Ben" }));
  });

  test("is undefined when the computer said nothing about the album", () => {
    expect(albumLine(stateOf({ name: "Ben", kind: "unread" }))).toBeUndefined();
  });
});
