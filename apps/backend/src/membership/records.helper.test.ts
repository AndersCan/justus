import { describe, expect, it } from "vite-plus/test";
import {
  type FriendMessage,
  MAX_ASKERS,
  MAX_HELPED_ALBUMS,
  MAX_SIGNED_BYTES,
  parseAnswer,
  parseFriendMessage,
} from "./records";

const KEY = "a".repeat(64);
const CODE = "b".repeat(64);
const SIGNATURE = "c".repeat(128);
const SIGNED = { text: "{}", publicKey: KEY, signature: SIGNATURE };
/** JSON writes each of these characters as six. */
const LONGEST = { ...SIGNED, text: "\u0001".repeat(MAX_SIGNED_BYTES) };
const HELPED = { album: KEY, code: CODE };
const ASKER = { code: CODE, identity: KEY };

const MOST = Number.MAX_SAFE_INTEGER;
/** One whose yes the helper can hand on. */
const HELD = { ...ASKER, kept: SIGNATURE, listsVersion: MOST, keyringVersion: MOST };

/** Each message as large as it may be. */
const LARGEST: FriendMessage[] = [
  { kind: "help", card: LONGEST, albums: Array.from({ length: MAX_HELPED_ALBUMS }, () => HELPED) },
  { kind: "cardWanted", topic: KEY },
  { kind: "card", ...LONGEST },
  { kind: "ask", ...LONGEST },
  {
    kind: "askers",
    askers: Array.from({ length: MAX_ASKERS }, () => HELD),
  },
  { kind: "letter", ...LONGEST },
];

describe("a helper message as large as it may be", () => {
  it.each(LARGEST)("reads, and is far below the 16 MB a connection takes ($kind)", (message) => {
    expect(parseFriendMessage(message)).toEqual(message);
    expect(Buffer.byteLength(JSON.stringify(message), "utf8")).toBeLessThan(100 * 1024);
  });

  it.each(LARGEST)("holds nothing that v1.3.0 reads ($kind)", (message) => {
    // v1.3.0 reads these kinds, and any answer to an ask has a code. It drops everything else.
    const known = ["offer", "copyDeleted", "copyDeletedSeen", "handoverDone", "membershipNote"];
    expect(known).not.toContain(message.kind);
    expect(message).not.toHaveProperty("code");
    expect(parseAnswer(message)).toBeUndefined();
  });
});

describe("parseFriendMessage help", () => {
  it("reads no albums, which ends the help", () => {
    const none = { kind: "help", card: SIGNED, albums: [] };
    expect(parseFriendMessage(none)).toEqual(none);
  });

  it("puts keys in lower case and keeps known fields only", () => {
    const albums = [{ album: KEY.toUpperCase(), code: CODE.toUpperCase(), extra: 1 }];
    expect(parseFriendMessage({ kind: "help", card: { ...SIGNED, extra: 1 }, albums })).toEqual({
      kind: "help",
      card: SIGNED,
      albums: [HELPED],
    });
  });

  it.each([
    undefined,
    { 0: HELPED },
    [HELPED, 7],
    [HELPED, { album: KEY }],
    [{ album: "x", code: CODE }],
    Array.from({ length: MAX_HELPED_ALBUMS + 1 }, () => HELPED),
  ])("refuses the whole message for one bad entry or too many (%#)", (albums) => {
    expect(parseFriendMessage({ kind: "help", card: SIGNED, albums })).toBeUndefined();
  });

  it("refuses the whole message without a card", () => {
    expect(parseFriendMessage({ kind: "help", albums: [HELPED] })).toBeUndefined();
    const card = { ...SIGNED, signature: KEY };
    expect(parseFriendMessage({ kind: "help", card, albums: [HELPED] })).toBeUndefined();
  });
});

describe("parseFriendMessage cardWanted", () => {
  it.each([undefined, "x", 7])("refuses a wrong topic (%#)", (topic) => {
    expect(parseFriendMessage({ kind: "cardWanted", topic })).toBeUndefined();
  });
});

it("reads which help the askers answer, and refuses what is no count", () => {
  const help = { kind: "help", card: SIGNED, albums: [], id: 3 };
  const askers = { kind: "askers", askers: [], helpId: 3 };
  for (const message of [help, askers]) expect(parseFriendMessage(message)).toEqual(message);
  for (const wrong of ["3", -1, 0.5, null]) {
    expect(parseFriendMessage({ ...help, id: wrong })).toBeUndefined();
    expect(parseFriendMessage({ ...askers, helpId: wrong })).toBeUndefined();
  }
});

describe("parseFriendMessage askers", () => {
  it("reads askers with and without a kept letter", () => {
    const message = { kind: "askers", askers: [ASKER, { ...ASKER, kept: SIGNATURE }, HELD] };
    expect(parseFriendMessage(message)).toEqual(message);
  });

  it.each([
    undefined,
    [{ code: CODE }],
    [{ ...ASKER, kept: KEY }],
    [{ ...HELD, listsVersion: "9" }],
    [{ ...HELD, keyringVersion: -1 }],
    Array.from({ length: MAX_ASKERS + 1 }, () => ASKER),
  ])("refuses the whole message for one bad entry or too many (%#)", (askers) => {
    expect(parseFriendMessage({ kind: "askers", askers })).toBeUndefined();
  });
});

describe.each(["card", "ask", "letter"])("parseFriendMessage %s", (kind) => {
  it("keeps known fields only, without looking at the text", () => {
    const text = "not read here";
    expect(parseFriendMessage({ kind, ...SIGNED, text, extra: 1 })).toEqual({
      kind,
      ...SIGNED,
      text,
    });
  });

  it.each([
    { text: undefined },
    { text: "x".repeat(MAX_SIGNED_BYTES + 1) },
    { text: "é".repeat(MAX_SIGNED_BYTES / 2 + 1) },
    { publicKey: "x" },
    { signature: KEY },
  ])("refuses a wrong field (%#)", (change) => {
    expect(parseFriendMessage({ kind, ...SIGNED, ...change })).toBeUndefined();
  });
});
