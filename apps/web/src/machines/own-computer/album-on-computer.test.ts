import type { ComputerAlbumCount, ComputersSummary, OwnComputer } from "@justus/core";
import { describe, expect, test } from "vite-plus/test";

import { copy } from "../../copy/copy";
import {
  albumLine,
  type AlbumOnComputer,
  albumOnComputer,
  albumOnComputers,
  needsUpdate,
  photoOnComputer,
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
  isOnline?: boolean;
  photosLeft?: number;
  notKept?: number;
  readTo?: number;
  hadAll?: boolean;
  isNow?: boolean;
}

function stateOf(options: StateOfOptions): AlbumOnComputer {
  return {
    computer: {
      identity: `id-${options.name}`,
      name: options.name,
      isOnline: options.isOnline ?? true,
    },
    kind: options.kind,
    photosLeft: options.photosLeft ?? 0,
    notKept: options.notKept ?? 0,
    readTo: options.readTo,
    hadAll: options.hadAll,
    isNow: options.isNow,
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
  const options = { albumId: ALBUM, photos: [] };

  test("is undefined without an entry for the album", () => {
    expect(albumOnComputer(ownComputer("Ben"), options)).toBeUndefined();
  });

  test("is undefined when the entries are for other albums", () => {
    const otherAlbum = ownComputer("Ben", { albums: [{ id: "other", photosLeft: 0 }] });
    expect(albumOnComputer(otherAlbum, options)).toBeUndefined();
  });

  test("is unread without photosLeft, keeping notKept", () => {
    const ben = ownComputer("Ben", { albums: [{ id: ALBUM, notKept: 2 }] });
    expect(albumOnComputer(ben, options)).toEqual({
      computer: ben,
      kind: "unread",
      photosLeft: 0,
      notKept: 2,
    });
  });

  test("is unread without photosLeft, with notKept 0 when unset", () => {
    const carol = ownComputer("Carol", { albums: [{ id: ALBUM }] });
    expect(albumOnComputer(carol, options)).toEqual({
      computer: carol,
      kind: "unread",
      photosLeft: 0,
      notKept: 0,
    });
  });

  test.each([
    { name: "adds an own photo above readTo", photosLeft: 0, driveVersion: 3, expected: 1 },
    { name: "adds it to a count over 0", photosLeft: 2, driveVersion: 3, expected: 3 },
    { name: "does not add an own photo at readTo", photosLeft: 0, driveVersion: 2, expected: 0 },
  ])("$name", ({ photosLeft, driveVersion, expected }) => {
    const photos = [{ folderId: ALBUM, mine: true, driveVersion }];
    const ben = ownComputer("Ben", { albums: [{ id: ALBUM, photosLeft, readTo: 2 }] });
    expect(albumOnComputer(ben, { albumId: ALBUM, photos })?.photosLeft).toBe(expected);
  });

  test("leaves every own photo of the album left when readTo is 0", () => {
    const photos = [
      { folderId: ALBUM, mine: true, driveVersion: 1 },
      { folderId: ALBUM, mine: true, driveVersion: 4 },
    ];
    const ben = ownComputer("Ben", { albums: [{ id: ALBUM, photosLeft: 0, readTo: 0 }] });
    expect(albumOnComputer(ben, { albumId: ALBUM, photos })).toMatchObject({
      kind: "left",
      photosLeft: 2,
    });
  });

  test("never adds a photo of somebody else", () => {
    const photos = [
      { folderId: ALBUM, mine: false, driveVersion: 5 },
      { folderId: ALBUM, driveVersion: 5 },
    ];
    const ben = ownComputer("Ben", { albums: [{ id: ALBUM, photosLeft: 0, readTo: 0 }] });
    expect(albumOnComputer(ben, { albumId: ALBUM, photos })?.photosLeft).toBe(0);
  });

  test("never adds a photo of another album", () => {
    const photos = [{ folderId: "other", mine: true, driveVersion: 5 }];
    const ben = ownComputer("Ben", { albums: [{ id: ALBUM, photosLeft: 0, readTo: 0 }] });
    expect(albumOnComputer(ben, { albumId: ALBUM, photos })?.photosLeft).toBe(0);
  });

  test("leaves an own photo without driveVersion left", () => {
    const photos = [{ folderId: ALBUM, mine: true }];
    const ben = ownComputer("Ben", { albums: [{ id: ALBUM, photosLeft: 0, readTo: 5 }] });
    expect(albumOnComputer(ben, { albumId: ALBUM, photos })?.photosLeft).toBe(1);
  });

  const old = { id: ALBUM, photosLeft: 0, isOld: true as const };
  test.each([
    {
      name: "said on this connection",
      isOnline: true,
      album: { ...old, isNow: true as const },
      kind: "needsUpdate",
    },
    { name: "said before it went off", isOnline: false, album: old, kind: "needsUpdate" },
    { name: "said before it connected again", isOnline: true, album: old, kind: "unread" },
    {
      name: "from before this phone started",
      isOnline: false,
      album: { id: ALBUM, photosLeft: 0 },
      kind: "unread",
    },
    { name: "with photos left", isOnline: false, album: { ...old, photosLeft: 2 }, kind: "left" },
  ])("a count without readTo is $kind: $name", ({ isOnline, album, kind }) => {
    const ben = ownComputer("Ben", { isOnline, albums: [album] });
    expect(albumOnComputer(ben, options)?.kind).toBe(kind);
  });

  test.each([
    {
      name: "is left with photos left, connected or not",
      isOnline: false,
      isNow: true,
      photosLeft: 1,
      kind: "left",
    },
    {
      name: "is has when nothing is left and connected now",
      isOnline: true,
      isNow: true,
      photosLeft: 0,
      kind: "has",
    },
    {
      name: "is had when nothing is left and off",
      isOnline: false,
      isNow: true,
      photosLeft: 0,
      kind: "had",
    },
    {
      name: "is unread when connected but not said now",
      isOnline: true,
      isNow: false,
      photosLeft: 0,
      kind: "unread",
    },
  ])("for a count with readTo, $name", ({ isOnline, isNow, photosLeft, kind }) => {
    const ben = ownComputer("Ben", {
      isOnline,
      albums: [{ id: ALBUM, photosLeft, readTo: 1, isNow: isNow ? true : undefined }],
    });
    expect(albumOnComputer(ben, options)?.kind).toBe(kind);
  });

  test("is hadAll only when nothing is left and no original is missing", () => {
    const whole = ownComputer("Ben", { albums: [{ id: ALBUM, photosLeft: 0, readTo: 1 }] });
    const cleared = ownComputer("Carol", {
      albums: [{ id: ALBUM, photosLeft: 0, readTo: 1, notKept: 1 }],
    });
    const hadAll = [whole, cleared].map((each) => albumOnComputer(each, options)?.hadAll);
    expect(hadAll).toEqual([true, false]);
  });

  test("is off, with nothing left and nothing kept, when the album is switched off there", () => {
    const ben = ownComputer("Ben", {
      albums: [{ id: ALBUM, isOff: true, photosLeft: 4, notKept: 2 }],
    });
    expect(albumOnComputer(ben, options)).toEqual({
      computer: ben,
      kind: "off",
      photosLeft: 0,
      notKept: 0,
    });
  });
});

describe("photoOnComputer", () => {
  test("is has when the computer has the whole album", () => {
    const state = stateOf({ name: "Ben", kind: "has", readTo: 1, hadAll: true, isNow: true });
    expect(photoOnComputer({}, state)).toBe("has");
  });

  test.each([
    { name: "a photo of somebody else", photo: { mine: false, driveVersion: 1 }, readTo: 1 },
    {
      name: "any photo without a readTo",
      photo: { mine: true, driveVersion: 1 },
      readTo: undefined,
    },
  ])("is unsure for $name", ({ photo, readTo }) => {
    const state = stateOf({ name: "Ben", kind: "left", photosLeft: 1, readTo, hadAll: true });
    expect(photoOnComputer(photo, state)).toBe("unsure");
  });

  test("is notYet for a photo the count is without", () => {
    const state = stateOf({ name: "Ben", kind: "left", photosLeft: 1, readTo: 1, hadAll: true });
    expect(photoOnComputer({ mine: true, driveVersion: 2 }, state)).toBe("notYet");
  });

  test("is unsure when it did not have all at its count", () => {
    const state = stateOf({ name: "Ben", kind: "left", readTo: 1, hadAll: false });
    expect(photoOnComputer({ mine: true, driveVersion: 1 }, state)).toBe("unsure");
  });

  test("is unsure for an album that is off", () => {
    const state = stateOf({ name: "Ben", kind: "off" });
    expect(photoOnComputer({ mine: true, driveVersion: 1 }, state)).toBe("unsure");
  });

  test.each([
    { name: "is has when connected now", isOnline: true, isNow: true, expected: "has" },
    {
      name: "is unsure when online but not said now",
      isOnline: true,
      isNow: false,
      expected: "unsure",
    },
    { name: "is had when off", isOnline: false, isNow: false, expected: "had" },
  ])("$name", ({ isOnline, isNow, expected }) => {
    const state = stateOf({
      name: "Ben",
      kind: "had",
      isOnline,
      readTo: 1,
      hadAll: true,
      isNow,
    });
    expect(photoOnComputer({ mine: true, driveVersion: 1 }, state)).toBe(expected);
  });
});

describe("savesNow", () => {
  test("is undefined without saves", () => {
    const ben = ownComputer("Ben", { saves: undefined });
    expect(savesNow(ben, { photos: [] })).toBeUndefined();
  });

  test("never counts the photos left of an album that is off", () => {
    const ben = ownComputer("Ben", {
      saves: { photosLeft: 1, albumsLeft: 0 },
      albums: [
        { id: ALBUM, isOff: true, photosLeft: 4 },
        { id: "other", photosLeft: 1, readTo: 1 },
      ],
    });
    expect(savesNow(ben, { photos: [] })).toEqual({ photosLeft: 1, albumsLeft: 0 });
  });

  test("does not make an album that is off left with a live count", () => {
    const ben = ownComputer("Ben", {
      isOnline: true,
      saves: { photosLeft: 0, albumsLeft: 0 },
      albums: [{ id: ALBUM, isOff: true, photosLeft: 0, readTo: 1, isNow: true }],
    });
    const photos = [{ folderId: ALBUM, mine: true, driveVersion: 2 }];
    expect(savesNow(ben, { photos })?.photosLeft).toBe(0);
  });

  test.each([
    {
      name: "adds the own photos an album lacks",
      saves: { photosLeft: 0, albumsLeft: 0 },
      albums: [{ id: ALBUM, photosLeft: 0, readTo: 1 }],
      photos: [{ folderId: ALBUM, mine: true, driveVersion: 2 }],
      expected: { photosLeft: 1, albumsLeft: 0 },
    },
    {
      name: "adds only what the count is without to what the computer said is left",
      saves: { photosLeft: 2, albumsLeft: 0 },
      albums: [{ id: ALBUM, photosLeft: 2, readTo: 1 }],
      photos: [
        { folderId: ALBUM, mine: true, driveVersion: 1 },
        { folderId: ALBUM, mine: true, driveVersion: 2 },
      ],
      expected: { photosLeft: 3, albumsLeft: 0 },
    },
    {
      name: "says photos are left when albums are left, keeping albumsLeft",
      saves: { photosLeft: 0, albumsLeft: 1 },
      albums: [],
      photos: [],
      expected: { photosLeft: 0, albumsLeft: 1 },
    },
  ])("$name", ({ saves, albums, photos, expected }) => {
    const ben = ownComputer("Ben", { saves, albums });
    expect(savesNow(ben, { photos })).toEqual(expected);
  });

  test.each([
    {
      name: "says everything when it is off and every album has a readTo",
      isOnline: false,
      isNow: false,
      readTo: 1,
      expected: true,
    },
    {
      name: "says everything when connected and every album counted now",
      isOnline: true,
      isNow: true,
      readTo: 1,
      expected: true,
    },
    {
      name: "says nothing when connected and an album did not count now",
      isOnline: true,
      isNow: false,
      readTo: 1,
      expected: false,
    },
    {
      name: "says nothing without a readTo",
      isOnline: false,
      isNow: false,
      readTo: undefined,
      expected: false,
    },
  ])("with nothing left, $name", ({ isOnline, isNow, readTo, expected }) => {
    const saves = { photosLeft: 0, albumsLeft: 0 };
    const albums: ComputerAlbumCount[] = [
      { id: ALBUM, photosLeft: 0, readTo, isNow: isNow ? true : undefined },
    ];
    const ben = ownComputer("Ben", { isOnline, saves, albums });
    expect(savesNow(ben, { photos: [] })).toEqual(expected ? saves : undefined);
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

  test("says the computer needs an update for the album", () => {
    const line = albumLine(stateOf({ name: "Ben", kind: "needsUpdate" }));
    expect(line).toBe(copy("own_computers.update_to_see", { name: "Ben" }));
  });

  test("is undefined when the computer said nothing about the album", () => {
    expect(albumLine(stateOf({ name: "Ben", kind: "unread" }))).toBeUndefined();
  });

  test("says the computer does not save the album", () => {
    const line = albumLine(stateOf({ name: "Ben", kind: "off" }));
    expect(line).toBe(copy("own_computers.not_saved_to", { name: "Ben" }));
  });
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

  test("orders has, then had, then left, then needsUpdate, then unread", () => {
    const options = { albumId: ALBUM, photos: [] };
    const unread = ownComputer("Unread", { albums: [{ id: ALBUM }] });
    const needsUpdate = ownComputer("NeedsUpdate", {
      isOnline: true,
      albums: [{ id: ALBUM, photosLeft: 0, isOld: true, isNow: true }],
    });
    const left = ownComputer("Left", {
      albums: [{ id: ALBUM, photosLeft: 1, readTo: 1 }],
    });
    const had = ownComputer("Had", {
      albums: [{ id: ALBUM, photosLeft: 0, readTo: 1 }],
    });
    const has = ownComputer("Has", {
      isOnline: true,
      albums: [{ id: ALBUM, photosLeft: 0, readTo: 1, isNow: true }],
    });
    const states = albumOnComputers(summaryOf([unread, left, needsUpdate, had, has]), options);
    expect(states.map((state) => state.computer.name)).toEqual([
      "Has",
      "Had",
      "Left",
      "NeedsUpdate",
      "Unread",
    ]);
  });

  test("orders left with the fewest photos left first", () => {
    const options = { albumId: ALBUM, photos: [] };
    const many = ownComputer("Many", { albums: [{ id: ALBUM, photosLeft: 3, readTo: 1 }] });
    const few = ownComputer("Few", { albums: [{ id: ALBUM, photosLeft: 1, readTo: 1 }] });
    const states = albumOnComputers(summaryOf([many, few]), options);
    expect(states.map((state) => state.computer.name)).toEqual(["Few", "Many"]);
  });

  test("orders the same kind by fewer notKept, then by the summary's order", () => {
    const options = { albumId: ALBUM, photos: [] };
    const cleared = ownComputer("Cleared", {
      albums: [{ id: ALBUM, photosLeft: 0, readTo: 1, notKept: 1 }],
    });
    const firstFull = ownComputer("FirstFull", {
      albums: [{ id: ALBUM, photosLeft: 0, readTo: 1 }],
    });
    const secondFull = ownComputer("SecondFull", {
      albums: [{ id: ALBUM, photosLeft: 0, readTo: 1 }],
    });
    const states = albumOnComputers(summaryOf([cleared, firstFull, secondFull]), options);
    expect(states.map((state) => state.computer.name)).toEqual([
      "FirstFull",
      "SecondFull",
      "Cleared",
    ]);
  });

  test("puts the computer where the album is off last", () => {
    const options = { albumId: ALBUM, photos: [] };
    const off = ownComputer("Off", { albums: [{ id: ALBUM, isOff: true, photosLeft: 4 }] });
    const left = ownComputer("Left", { albums: [{ id: ALBUM, photosLeft: 1, readTo: 1 }] });
    const states = albumOnComputers(summaryOf([off, left]), options);
    expect(states.map((state) => state.computer.name)).toEqual(["Left", "Off"]);
  });
});

describe("needsUpdate", () => {
  test("is not caused by an album that is off", () => {
    const off = ownComputer("Off", { albums: [{ id: ALBUM, isOff: true, isOld: true }] });
    const old = ownComputer("Old", { albums: [{ id: ALBUM, photosLeft: 0, isOld: true }] });
    expect([needsUpdate(off), needsUpdate(old)]).toEqual([false, true]);
  });
});
