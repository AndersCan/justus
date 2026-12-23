import { describe, expect, it } from "vite-plus/test";
import type { MembershipNote } from "./membership-note";
import { type AlbumServing, decideServing, type ServeReason } from "./serve-rule";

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
  isHolderUnknown?: boolean;
  expected: [boolean, ServeReason];
};

const rows: Row[] = [
  { name: "no proof", expected: [false, "unproven"] },
  { name: "no proof, album not ours", album: { isOurs: false }, expected: [false, "unproven"] },
  { name: "nobody we know", identity: BEN, expected: [false, "stranger"] },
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
  { name: "album not ours", identity: BEN, album: { isOurs: false }, expected: [true, "notOurs"] },
  {
    name: "album not ours, lists unread",
    identity: BEN,
    album: { isOurs: false, areListsRead: false },
    expected: [false, "listsUnread"],
  },
  {
    name: "album not ours, removed",
    identity: BEN,
    album: { isOurs: false, removed: listed() },
    expected: [false, "removed"],
  },
  {
    name: "a listed drive nobody knows the holder of",
    identity: BEN,
    isHolderUnknown: true,
    expected: [true, "holderUnknown"],
  },
  {
    name: "a listed drive nobody knows the holder of, no proof",
    isHolderUnknown: true,
    expected: [false, "unproven"],
  },
  {
    name: "a listed drive nobody knows the holder of, removed",
    identity: BEN,
    isHolderUnknown: true,
    album: { removed: listed() },
    expected: [false, "removed"],
  },
  {
    name: "a listed drive nobody knows the holder of, lists unread",
    identity: BEN,
    isHolderUnknown: true,
    album: { areListsRead: false },
    expected: [false, "listsUnread"],
  },
];

describe("who gets an album's drives", () => {
  it.each(rows)("$name", ({ identity, album, isHolderUnknown, expected }) => {
    const known: AlbumServing = {
      isOurs: true,
      areListsRead: true,
      admin: ADMIN,
      notes: {},
      removed: new Map(),
      holders: new Set(),
      arriving: new Set(),
      ...album,
    };
    const { isServed, reason } = decideServing(identity, { album: known, isHolderUnknown });
    expect([isServed, reason]).toEqual(expected);
  });
});
