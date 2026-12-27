import { expect, test } from "vite-plus/test";
import { type HeldReport, holdersFor } from "../photos/holders.ts";
import { markOf } from "./marks.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 100 * DAY;

interface Seen {
  connected: boolean;
  lastSeenAt?: number;
}

/** The mark of Ada's photo on Ada's phone, when Ben's phone was last seen as given. */
function markWithBen(seen: Seen, options: { hasNote?: boolean } = {}) {
  const { hasNote = true } = options;
  const note: HeldReport = { kind: "reports", ids: new Set(["beach"]), previews: new Set() };
  const holders = holdersFor({
    photo: { id: "beach", driveKey: "ada", memberName: "Ada", isOriginal: true },
    selfKey: "ada",
    held: new Map(hasNote ? [["ben", note]] : []),
    album: {
      kind: "inAlbum",
      people: [
        { key: "ada", name: "Ada" },
        { key: "ben", name: "Ben" },
      ],
      former: [{ name: "Eva", ids: new Set(["beach"]) }],
    },
    presence: () => seen,
    now: NOW,
  });
  return markOf(holders, { now: NOW });
}

test.each<[string, Seen, string]>([
  ["connected now", { connected: true }, "elsewhere"],
  ["29 days ago", { connected: false, lastSeenAt: NOW - 29 * DAY }, "elsewhere"],
  ["31 days ago", { connected: false, lastSeenAt: NOW - 31 * DAY }, "notSeenLately"],
  ["never met", { connected: false }, "notSeenLately"],
  ["an hour ahead", { connected: false, lastSeenAt: NOW + DAY / 24 }, "elsewhere"],
  ["two days ahead", { connected: false, lastSeenAt: NOW + 2 * DAY }, "notSeenLately"],
])("another phone's note counts by when that phone was seen: %s", (_name, seen, mark) => {
  expect(markWithBen(seen)).toBe(mark);
});

test("without another phone's note the photo is only here, also when a removed person kept it", () => {
  expect(markWithBen({ connected: true }, { hasNote: false })).toBe("onlyHere");
});

test("a removed phone hears nobody, so its photos are only there", () => {
  expect(markOf({ kind: "removed", here: true }, { now: NOW })).toBe("onlyHere");
});
