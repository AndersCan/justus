import { describe, expect, it } from "vite-plus/test";
import type { MembershipNote } from "./membership-note";
import {
  type AlbumServing,
  decideServing,
  mayBeInAlbum,
  peopleServed,
  type ServeReason,
} from "./serve-rule";

const ADMIN = "aa".repeat(32);
const BEN = "bb".repeat(32);

interface NoteOptions {
  counter: number;
}

function note(state: "in" | "out", { counter }: NoteOptions): Record<string, MembershipNote> {
  return {
    [BEN]: {
      version: 1,
      album: "cc".repeat(32),
      identity: BEN,
      state,
      counter,
      at: 0,
      publicKey: "dd".repeat(32),
      signature: "ee".repeat(64),
    },
  };
}

function listed(counter?: number): Map<string, number | undefined> {
  return new Map([[BEN, counter]]);
}
const ben = new Set([BEN]);

type Row = {
  name: string;
  identity?: string;
  album?: Partial<AlbumServing>;
  expected: [boolean, ServeReason];
};

const rows: Row[] = [
  { name: "no proof", expected: [false, "unproven"] },
  {
    name: "no proof, lists unread",
    album: { areListsRead: false },
    expected: [false, "unproven"],
  },
  { name: "nobody we know", identity: BEN, expected: [false, "stranger"] },
  {
    name: "nobody we know, lists unread",
    identity: BEN,
    album: { areListsRead: false },
    expected: [false, "listsUnread"],
  },
  {
    name: "holder, lists unread",
    identity: BEN,
    album: { holders: ben, areListsRead: false },
    expected: [false, "listsUnread"],
  },
  { name: "the Admin", identity: ADMIN, expected: [true, "admin"] },
  {
    name: "the Admin, lists unread",
    identity: ADMIN,
    album: { areListsRead: false },
    expected: [true, "admin"],
  },
  { name: "holder", identity: BEN, album: { holders: ben }, expected: [true, "holder"] },
  { name: "being let in", identity: BEN, album: { arriving: ben }, expected: [true, "arriving"] },
  {
    name: "in note",
    identity: BEN,
    album: { notes: note("in", { counter: 1 }) },
    expected: [true, "noteIn"],
  },
  {
    name: "in note, lists unread",
    identity: BEN,
    album: { notes: note("in", { counter: 1 }), areListsRead: false },
    expected: [false, "listsUnread"],
  },
  {
    name: "holder with an out note",
    identity: BEN,
    album: { notes: note("out", { counter: 2 }), holders: ben },
    expected: [false, "removed"],
  },
  {
    name: "being let in with an out note",
    identity: BEN,
    album: { notes: note("out", { counter: 2 }), arriving: ben },
    expected: [false, "removed"],
  },
  {
    name: "listed, no note",
    identity: BEN,
    album: { removed: listed(), holders: ben },
    expected: [false, "removed"],
  },
  {
    name: "listed without a counter, in note",
    identity: BEN,
    album: { removed: listed(), notes: note("in", { counter: 3 }) },
    expected: [false, "removed"],
  },
  {
    name: "listed later than the in note",
    identity: BEN,
    album: { removed: listed(2), notes: note("in", { counter: 1 }) },
    expected: [false, "removed"],
  },
  {
    name: "in note newer than the list",
    identity: BEN,
    album: { removed: listed(2), notes: note("in", { counter: 3 }) },
    expected: [true, "noteIn"],
  },
];

const nobody: AlbumServing = {
  areListsRead: true,
  admin: undefined,
  notes: {},
  removed: new Map(),
  holders: new Set(),
  arriving: new Set(),
};

describe("the people an album put away still goes to", () => {
  it("names the Admin and everybody known to be in it, once each, also with the lists unread", () => {
    const album = { ...nobody, areListsRead: false, admin: ADMIN, holders: new Set([ADMIN, BEN]) };
    expect(peopleServed(album)).toEqual([ADMIN, BEN]);
    expect(peopleServed({ ...nobody, notes: note("in", { counter: 1 }) })).toEqual([BEN]);
  });

  it("leaves out who was removed", () => {
    expect(peopleServed({ ...nobody, holders: ben, removed: listed() })).toEqual([]);
    expect(peopleServed({ ...nobody, notes: note("out", { counter: 1 }) })).toEqual([]);
  });
});

describe("who gets an album's drives", () => {
  it.each(rows)("$name", ({ identity, album, expected }) => {
    const known: AlbumServing = { ...nobody, admin: ADMIN, ...album };
    const { isServed, reason } = decideServing(identity, known);
    expect([isServed, reason]).toEqual(expected);
  });
});

describe("who is shown this phone's own note", () => {
  const maybe = (album: Partial<AlbumServing>, isSomebodyUnknown = false) =>
    mayBeInAlbum(BEN, { album: { ...nobody, ...album }, isSomebodyUnknown });

  it("shows it to somebody known by a note alone, or by a drive", () => {
    expect(maybe({ notes: note("in", { counter: 1 }) })).toBe(true);
    expect(maybe({ holders: ben, areListsRead: false })).toBe(true);
  });

  it("shows it to a stranger only while somebody listed is not known", () => {
    expect(maybe({})).toBe(false);
    expect(maybe({}, true)).toBe(true);
  });

  it("does not show it to somebody removed, unless let in again since", () => {
    expect(maybe({ holders: ben, removed: listed() }, true)).toBe(false);
    expect(maybe({ notes: note("out", { counter: 2 }) }, true)).toBe(false);
    expect(maybe({ notes: note("in", { counter: 3 }), removed: listed(2) })).toBe(true);
  });
});
