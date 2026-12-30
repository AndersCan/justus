import { expect, it } from "vite-plus/test";
import {
  MAX_KNOWN_PEOPLE,
  parseStandings,
  type Standings,
  tellLists,
  tellPerson,
} from "./album-standings";
import { isGivenAlbum, parseStanding } from "./person-in-album-machine";

const BEN = "bb".repeat(32);

/** `count` identities nobody has. */
function madeUp(count: number): string[] {
  return Array.from({ length: count }, (_, at) => at.toString(16).padStart(64, "0"));
}

function told(standings: Standings, listed: readonly string[]): Standings {
  return tellLists(standings, {
    listed: new Set(listed),
    removed: new Map(),
    isSomebodyUnknown: false,
  });
}

it("keeps word of so many people in one album, and still hears of those it knows", () => {
  const before = told({}, [BEN]);
  const full = told(before, [BEN, ...madeUp(MAX_KNOWN_PEOPLE + 5)]);
  expect(Object.keys(full)).toHaveLength(MAX_KNOWN_PEOPLE);
  expect(full[BEN]?.name).toBe("inAlbum");
  expect(told(full, madeUp(MAX_KNOWN_PEOPLE + 5))[BEN]?.name).toBe("left");
});

it("is the same object when the lists say nothing new", () => {
  const before = told({}, [BEN]);
  expect(told(before, [BEN])).toBe(before);
});

it("reads somebody saved as asked as unknown, and keeps their counter: they get nothing", () => {
  const ana = "ab".repeat(32);
  const saved = { [ana]: { name: "asked", counter: 4, wasListed: false } };
  const read = parseStandings(saved);
  expect(read).toEqual({ [ana]: { name: "unknown", counter: 4, wasListed: false } });
  expect(isGivenAlbum("unknown")).toBe(false);
});

it("reads a saved yes without its seat as unknown once there is news, and gives nothing", () => {
  const ana = "ab".repeat(32);
  const read = parseStandings({ [ana]: { name: "lettingIn", counter: 4, wasListed: false } });
  const after = tellPerson(read ?? {}, { identity: ana, news: { type: "seated" } });
  expect(after[ana]).toEqual({ name: "unknown", counter: 4, wasListed: false });
});

it("keeps the isSharingOff of a saved yes's seat", () => {
  const ana = "ab".repeat(32);
  const seat = { key: ana, role: "member", name: "Ana", isSharingOff: true };
  const read = parseStanding({ name: "lettingIn", counter: 4, wasListed: true, seat });
  expect(read).toEqual({ name: "lettingIn", counter: 4, wasListed: true, seat });
});

it("drops an isSharingOff that is not true from a saved yes's seat", () => {
  const ana = "ab".repeat(32);
  for (const isSharingOff of [false, "true", 1, "yes"]) {
    const seat = { key: ana, role: "reader", isSharingOff };
    const read = parseStanding({ name: "lettingIn", counter: 4, wasListed: true, seat });
    expect(read).toEqual({
      name: "lettingIn",
      counter: 4,
      wasListed: true,
      seat: { key: ana, role: "reader" },
    });
  }
});
