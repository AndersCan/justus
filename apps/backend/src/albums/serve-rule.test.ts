import { describe, expect, it } from "vite-plus/test";
import type { Whose } from "../devices/known-devices";
import { type Standings, tellLists, tellPerson } from "./album-standings";
import { type Seat, type Standing, type StandingName } from "./person-in-album-machine";
import {
  type AlbumServing,
  decideServing,
  isAbout,
  mayBeInAlbum,
  peopleServed,
  type ServeReason,
} from "./serve-rule";

const ADMIN = "aa".repeat(32);
const BEN = "bb".repeat(32);
const SEAT: Seat = { key: "dd".repeat(32), role: "member" };

/** A phone is its own person. */
function ownPerson(person: string): Whose {
  return { person, isShutOut: false };
}

function standing(name: StandingName, rest: Partial<Standing> = {}): Standing {
  const seat = name === "lettingIn" ? { seat: SEAT } : {};
  return { name, counter: 0, wasListed: false, ...seat, ...rest };
}

function album(overrides: Partial<AlbumServing> = {}): AlbumServing {
  return { areListsRead: true, admin: undefined, standings: {}, whose: ownPerson, ...overrides };
}

/** One person's standing, as the machine leaves it: the step is what this phone heard or read. */
type Step = (standings: Standings) => Standings;

function heard(says: "in" | "out", counter: number): Step {
  return (standings) =>
    tellPerson(standings, {
      identity: BEN,
      news: { type: "noteHeard", payload: { says, counter } },
    });
}

function accepted(): Step {
  return (standings) =>
    tellPerson(standings, { identity: BEN, news: { type: "acceptStarted", payload: SEAT } });
}

function listedOnLists(): Step {
  return (standings) =>
    tellLists(standings, { listed: new Set([BEN]), removed: new Map(), isSomebodyUnknown: false });
}

function removedOnLists(counter?: number): Step {
  return (standings) =>
    tellLists(standings, {
      listed: new Set(),
      removed: new Map([[BEN, counter]]),
      isSomebodyUnknown: false,
    });
}

function afterSteps(...steps: Step[]): Standings {
  return steps.reduce<Standings>((standings, step) => step(standings), {});
}

describe("who gets an album's drives, by the standing saved for them", () => {
  // Given with the lists read, and the reason with them unread: an out standing says so at once.
  const perName: [StandingName, boolean, ServeReason][] = [
    ["unknown", false, "listsUnread"],
    ["asked", false, "listsUnread"],
    ["lettingIn", true, "listsUnread"],
    ["inAlbum", true, "listsUnread"],
    ["removing", false, "removing"],
    ["removed", false, "removed"],
    ["left", false, "left"],
  ];

  it.each(perName)("%s: given %s with the lists read, reason %s unread", (name, given, unread) => {
    const standings = { [BEN]: standing(name) };
    expect(decideServing(BEN, album({ standings }))).toEqual({ isServed: given, reason: name });
    expect(decideServing(BEN, album({ standings, areListsRead: false }))).toEqual({
      isServed: false,
      reason: unread,
    });
  });

  it("nobody saved for them is unknown, and not given", () => {
    expect(decideServing(BEN, album())).toEqual({ isServed: false, reason: "unknown" });
  });

  it("no proof is never given, with the lists read or not", () => {
    expect(decideServing(undefined, album())).toEqual({ isServed: false, reason: "unproven" });
    expect(decideServing(undefined, album({ areListsRead: false }))).toEqual({
      isServed: false,
      reason: "unproven",
    });
  });

  it("the Admin is given, with the lists unread too", () => {
    expect(decideServing(ADMIN, album({ admin: ADMIN }))).toEqual({
      isServed: true,
      reason: "admin",
    });
    expect(decideServing(ADMIN, album({ admin: ADMIN, areListsRead: false }))).toEqual({
      isServed: true,
      reason: "admin",
    });
  });
});

describe("which of a note and a list wins, by the machine", () => {
  type Story = {
    name: string;
    steps: Step[];
    album?: Partial<AlbumServing>;
    expected: [boolean, ServeReason];
  };

  const stories: Story[] = [
    {
      name: "in note",
      steps: [heard("in", 1)],
      expected: [true, "inAlbum"],
    },
    {
      name: "in note, lists unread",
      steps: [heard("in", 1)],
      album: { areListsRead: false },
      expected: [false, "listsUnread"],
    },
    {
      name: "listed, then out note: the out note still wins",
      steps: [listedOnLists(), heard("out", 2)],
      expected: [false, "removed"],
    },
    {
      name: "out note, then listed: the lists do not bring them back",
      steps: [heard("out", 2), listedOnLists()],
      expected: [false, "removed"],
    },
    {
      name: "let in, then out note before the lists name them",
      steps: [accepted(), heard("out", 2)],
      expected: [false, "removed"],
    },
    {
      name: "listed with no counter, after an in note",
      steps: [heard("in", 3), removedOnLists(undefined)],
      expected: [false, "removed"],
    },
    {
      name: "removed later than the in note",
      steps: [heard("in", 1), removedOnLists(2)],
      expected: [false, "removed"],
    },
    {
      name: "in note newer than the removed list",
      steps: [removedOnLists(2), heard("in", 3)],
      expected: [true, "inAlbum"],
    },
  ];

  it.each(stories)("$name", ({ steps, album: overrides, expected }) => {
    const standings = afterSteps(...steps);
    const { isServed, reason } = decideServing(BEN, album({ standings, ...overrides }));
    expect([isServed, reason]).toEqual(expected);
  });
});

describe("the people an album put away still goes to", () => {
  it("names the Admin and everybody known to be in it, once each, also with the lists unread", () => {
    const standings = { [BEN]: standing("inAlbum") };
    const away = album({ areListsRead: false, admin: ADMIN, standings });
    expect(peopleServed(away)).toEqual([ADMIN, BEN]);
    expect(peopleServed(album({ standings: afterSteps(heard("in", 1)) }))).toEqual([BEN]);
  });

  it("leaves out who was removed", () => {
    expect(peopleServed(album({ standings: { [BEN]: standing("removed") } }))).toEqual([]);
    expect(peopleServed(album({ standings: afterSteps(heard("out", 1)) }))).toEqual([]);
  });
});

describe("who is shown this phone's own note", () => {
  const maybe = (standings: Standings, isSomebodyUnknown = false) =>
    mayBeInAlbum(BEN, { album: album({ standings }), isSomebodyUnknown });

  it("shows it to somebody known by a note alone, or by a list", () => {
    expect(maybe(afterSteps(heard("in", 1)))).toBe(true);
    expect(maybe(afterSteps(listedOnLists()))).toBe(true);
  });

  it("shows it to a stranger only while somebody listed is not known", () => {
    expect(maybe({})).toBe(false);
    expect(maybe({}, true)).toBe(true);
  });

  it("does not show it to somebody removed, unless let in again since", () => {
    expect(maybe(afterSteps(listedOnLists(), removedOnLists()), true)).toBe(false);
    expect(maybe(afterSteps(heard("out", 2)), true)).toBe(false);
    expect(maybe(afterSteps(removedOnLists(2), heard("in", 3)))).toBe(true);
  });
});

describe("a person's computer", () => {
  const MAC = "ee".repeat(32);

  interface MacOptions {
    ben?: StandingName;
    mac?: StandingName;
    isShutOut?: boolean;
    admin?: string;
    /** The person of the device that is asked. */
    self?: string;
  }

  function decide(options: MacOptions) {
    const { ben, mac, isShutOut = false, admin = ADMIN, self } = options;
    const standings: Standings = {
      ...(ben === undefined ? {} : { [BEN]: standing(ben) }),
      ...(mac === undefined ? {} : { [MAC]: standing(mac) }),
    };
    const whose = (identity: string): Whose =>
      identity === MAC ? { person: BEN, isShutOut } : ownPerson(identity);
    return decideServing(MAC, album({ admin, standings, whose, self }));
  }

  it.each<[string, MacOptions, ServeReason, boolean]>([
    ["gets what its person gets", { ben: "inAlbum" }, "inAlbum", true],
    ["gets nothing when its person is not in the album", {}, "unknown", false],
    ["goes out with its person", { ben: "removed" }, "removed", false],
    [
      "goes out with its person, also with a place of its own",
      { ben: "removed", mac: "inAlbum" },
      "removed",
      false,
    ],
    ["is out when it was removed itself", { ben: "inAlbum", mac: "removed" }, "removed", false],
    ["gets nothing by a place of its own", { mac: "inAlbum" }, "unknown", false],
    ["gets the Admin's albums when it is the Admin's", { admin: BEN }, "admin", true],
    [
      "gets an album from its person's phone, which has no standing of its own",
      { self: BEN },
      "inAlbum",
      true,
    ],
    [
      "gets nothing from its person's phone once it is shut out",
      { self: BEN, isShutOut: true },
      "shutOut",
      false,
    ],
    [
      "gets nothing from its person's phone when it was removed itself",
      { self: BEN, mac: "removed" },
      "removed",
      false,
    ],
    ["gets nothing once it is shut out", { ben: "inAlbum", isShutOut: true }, "shutOut", false],
    [
      "gets nothing of its Admin once it is shut out",
      { admin: BEN, mac: "inAlbum", isShutOut: true },
      "shutOut",
      false,
    ],
  ])("%s", (_name, options, reason, isServed) => {
    expect(decide(options)).toEqual({ isServed, reason });
  });
});

describe("a computer that is nobody's now, and was Ben's", () => {
  const MAC = "ee".repeat(32);
  function whose(identity: string): Whose {
    return identity === MAC ? { ...ownPerson(MAC), formerly: [BEN] } : ownPerson(identity);
  }
  function decide(ben: StandingName, overrides: Partial<AlbumServing> = {}) {
    const standings = { [BEN]: standing(ben), [MAC]: standing("inAlbum") };
    return decideServing(MAC, album({ standings, whose, ...overrides }));
  }

  it.each<StandingName>(["removing", "removed", "left"])("is out with him: %s", (ben) => {
    expect(decide(ben)).toEqual({ isServed: false, reason: ben });
  });

  it.each<StandingName>(["unknown", "asked", "inAlbum"])("keeps its own place: %s", (ben) => {
    expect(decide(ben)).toEqual({ isServed: true, reason: "inAlbum" });
  });

  it("keeps it when Ben is in again with a new phone, and as the Admin", () => {
    const PHONE = "ff".repeat(32);
    const standings = {
      [BEN]: standing("removed", { counter: 2 }),
      [PHONE]: standing("inAlbum", { counter: 3 }),
      [MAC]: standing("inAlbum"),
    };
    function phonesOf(identity: string) {
      return identity === BEN ? [BEN, PHONE] : [];
    }
    const asked = [decide("removed", { standings, phonesOf }), decide("removed", { admin: MAC })];
    expect(asked.map(({ reason }) => reason)).toEqual(["inAlbum", "admin"]);
  });
});

it.each<[StandingName | undefined, boolean]>([
  [undefined, false],
  ["unknown", false],
  ["asked", false],
  ["lettingIn", true],
  ["inAlbum", true],
  ["removed", true],
  ["left", true],
])("an album says something about somebody whose standing is %s: %s", (name, expected) => {
  const standings: Standings = name === undefined ? {} : { [BEN]: standing(name) };
  expect(isAbout(album({ standings }), { person: BEN })).toBe(expected);
});

describe("a person with a new phone", () => {
  const LOST = "c0".repeat(32);
  const FRESH = "c1".repeat(32);
  const MAC = "c2".repeat(32);

  function withPhones(standings: Standings, more: Partial<AlbumServing> = {}): AlbumServing {
    const isTheirs = (identity: string) => [LOST, FRESH, MAC].includes(identity);
    return album({
      standings,
      whose: (identity) => ({
        person: isTheirs(identity) ? LOST : identity,
        isShutOut: identity === LOST,
      }),
      phonesOf: (identity) => (isTheirs(identity) ? [FRESH] : []),
      ...more,
    });
  }

  it("is in the album by the new phone alone, with their computer", () => {
    const known = withPhones({ [FRESH]: standing("inAlbum") });
    expect(decideServing(FRESH, known).isServed).toBe(true);
    expect(decideServing(MAC, known).isServed).toBe(true);
    expect(decideServing(LOST, known)).toEqual({ isServed: false, reason: "shutOut" });
    expect(mayBeInAlbum(MAC, { album: known, isSomebodyUnknown: false })).toBe(true);
  });

  it("is out after a Remove, also while the lists here still name the new phone", () => {
    const listed = { [LOST]: standing("removed", { counter: 2 }), [FRESH]: standing("inAlbum") };
    for (const device of [FRESH, MAC]) {
      expect(decideServing(device, withPhones(listed))).toEqual({
        isServed: false,
        reason: "removed",
      });
    }
  });

  it("is in again once the Admin let the new phone in", () => {
    const out = standing("removed", { counter: 2 });
    for (const fresh of [standing("inAlbum", { counter: 1 }), standing("lettingIn")]) {
      const known = withPhones({ [LOST]: out, [FRESH]: fresh });
      expect(decideServing(FRESH, known).isServed).toBe(true);
      expect(decideServing(MAC, known).isServed).toBe(true);
    }
  });

  it("gets the album its new phone is Admin of", () => {
    const known = withPhones({}, { admin: FRESH, areListsRead: false });
    expect(decideServing(FRESH, known)).toEqual({ isServed: true, reason: "admin" });
    expect(decideServing(MAC, known).isServed).toBe(true);
  });

  it("is somebody the album is about, by any phone", () => {
    const known = withPhones({ [FRESH]: standing("inAlbum") });
    expect(isAbout(known, { person: LOST })).toBe(false);
    expect(isAbout(known, { person: LOST, phones: [LOST, FRESH] })).toBe(true);
  });
});
