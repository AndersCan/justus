import type { InAlbumHolders } from "@justus/core";
import { describe, expect, test } from "vite-plus/test";
import { type HeldReport, holdersFor, markHeld } from "./holders.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 100 * DAY;

function note(...ids: string[]): HeldReport {
  return { kind: "reports", ids: new Set(ids), previews: new Set() };
}

interface AlbumOptions {
  isOriginal: boolean;
  selfKey?: string;
  held?: Record<string, HeldReport>;
  people?: string[];
  lastSeenAt?: number;
}

/** Who has Ada's photo "beach", as the phone of `selfKey` sees it. */
function holdersOf(options: AlbumOptions): InAlbumHolders {
  const { isOriginal, selfKey = "ben", held = {}, people = ["ada", "ben", "eva"] } = options;
  const holders = holdersFor({
    photo: {
      id: "beach",
      driveKey: "ada",
      memberName: "Ada",
      ...(isOriginal ? { isOriginal } : {}),
    },
    selfKey,
    held: new Map(Object.entries(held)),
    album: { kind: "inAlbum", people: people.map((key) => ({ key, name: key })), former: [] },
    presence: () =>
      options.lastSeenAt === undefined
        ? { connected: true }
        : { connected: false, lastSeenAt: options.lastSeenAt },
    now: NOW,
  });
  if (holders.kind !== "inAlbum") throw new Error("expected an album");
  return holders;
}

function keys(members: readonly { key: string }[]): string[] {
  return members.map(({ key }) => key);
}

describe("who has a photo when its adder has no note", () => {
  test("in a Copies album the adder has it all the same", () => {
    expect(keys(holdersOf({ isOriginal: false }).others)).toEqual(["ada"]);
    expect(holdersOf({ isOriginal: false, selfKey: "ada" }).here).toBe(true);
  });

  test("in an Originals album the adder does not have it", () => {
    const holders = holdersOf({ isOriginal: true, held: { ada: note() } });
    expect(holders.others).toEqual([]);
    expect(keys(holders.waiting)).toEqual(["ada"]);
    expect(keys(holders.unsure)).toEqual(["eva"]);
    expect(holdersOf({ isOriginal: true, selfKey: "ada", held: { ada: note() } }).here).toBe(false);
  });
});

test("the adder of an original counts through their note, like anybody", () => {
  const held = { ada: note("beach"), eva: note("beach") };
  expect(keys(holdersOf({ isOriginal: true, held }).others)).toEqual(["ada", "eva"]);
  expect(holdersOf({ isOriginal: true, selfKey: "ada", held }).here).toBe(true);
});

test("the adder of an original who left the album does not count", () => {
  const held = { ada: note("beach") };
  expect(holdersOf({ isOriginal: true, held, people: ["ben"] }).others).toEqual([]);
});

test("a phone goes quiet after 3 days for a copy, and after 30 for an original", () => {
  const held = { ada: note("beach") };
  function quietAfter(days: number, isOriginal: boolean): string[] {
    return keys(holdersOf({ isOriginal, held, lastSeenAt: NOW - days * DAY }).quiet);
  }
  expect(quietAfter(4, false)).toEqual(["ada"]);
  expect(quietAfter(29, true)).toEqual([]);
  expect(quietAfter(31, true)).toEqual(["ada"]);
});

describe("noting that a photo is held", () => {
  function driveWith(onPut: () => void = () => {}) {
    const paths = new Set<string>();
    return {
      paths,
      put(path: string) {
        onPut();
        paths.add(path);
        return Promise.resolve();
      },
      del(path: string) {
        paths.delete(path);
        return Promise.resolve();
      },
    };
  }

  test("a photo on the cleared list gets no note", async () => {
    const drive = driveWith();
    expect(await markHeld(drive, "beach", { isCleared: () => true })).toEqual([null, false]);
    expect(drive.paths.size).toBe(0);
  });

  test("a photo that gets on the list during the write loses its note again", async () => {
    let isCleared = false;
    const drive = driveWith(() => {
      isCleared = true;
    });
    expect(await markHeld(drive, "beach", { isCleared: () => isCleared })).toEqual([null, false]);
    expect(drive.paths.size).toBe(0);
  });

  test("any other photo gets one", async () => {
    const drive = driveWith();
    expect(await markHeld(drive, "beach", { isCleared: () => false })).toEqual([null, true]);
    expect([...drive.paths]).toEqual(["/held/beach"]);
  });
});
