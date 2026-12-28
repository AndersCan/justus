import { describe, expect, it } from "vite-plus/test";
import type { MembershipNote } from "../albums/membership-note";
import type { AdminWord } from "./admin-drive";
import {
  adminsBefore,
  afterNo,
  knownBefore,
  MAX_ADMIN_WORDS,
  nextWord,
  putBack,
  readTakeovers,
  readWords,
  refusedWord,
  withOutBefore,
  withWord,
} from "./admin-takeover";

const ALBUM = "a".repeat(64);
const BEN = "be".repeat(32);

/** A key for a phone or a drive by its number. */
function keyOf(at: number): string {
  return at.toString(16).padStart(64, "0");
}

interface WordOptions {
  /** Which drive the phone went on with. */
  drive?: number;
}

/** Phone `at` took the place of the one before it. */
function word(at: number, options: WordOptions = {}): AdminWord {
  const { drive = at } = options;
  const said = {
    v: 1,
    album: ALBUM,
    old: keyOf(at - 1),
    from: keyOf(100 + at - 1),
    phone: keyOf(at),
    drive: keyOf(100 + drive),
  } as const;
  return {
    said,
    signed: { text: JSON.stringify(said), publicKey: "0".repeat(64), signature: "0".repeat(128) },
  };
}

function followed(...phones: number[]) {
  const keys = phones.map(keyOf);
  return { isFollowed: ({ phone }: { phone: string }) => keys.includes(phone) };
}

function noteAt(counter: number, state: "in" | "out" = "out"): MembershipNote {
  const signature = { publicKey: "0".repeat(64), signature: "0".repeat(128) };
  return { version: 1, album: ALBUM, identity: BEN, state, counter, at: 1, ...signature };
}

const verify = () => true;

describe("what a no puts back", () => {
  it("is the record as it was, without what came later", () => {
    const record = {
      name: "Garden",
      role: "member",
      notes: { [BEN]: noteAt(1, "in") },
      isSmall: 1,
    };
    const before = knownBefore(record);
    expect(before).not.toHaveProperty("isSmall");
    const after = { ...record, isSmall: 2, name: "Hers", adminChain: ["x"], notice: "removed" };
    expect({ ...after, ...putBack(before) }).toEqual({ ...record, isSmall: 2 });
  });

  it("leaves out nobody but the refused phone and who came after it", () => {
    const takeovers = [1, 2, 3].map((at) => ({ word: word(at), before: { at } }));
    expect(afterNo(takeovers, followed(1, 2, 3))).toBeUndefined();
    expect(afterNo(takeovers, followed(1, 3))).toEqual({
      refused: takeovers[1],
      left: [takeovers[0]],
    });
    expect(afterNo([], followed())).toBeUndefined();
  });

  it("has an out of the old Admin that came after this device followed the new one", () => {
    const before = { notes: { [BEN]: noteAt(1, "in") } };
    const takeovers = [{ word: word(1), before }];
    const isBy = (admin: string) => admin === keyOf(0);
    const [put] = withOutBefore(takeovers, { note: noteAt(2), isBy });
    expect(put?.before.notes[BEN]).toEqual(noteAt(2));
    // An older one, and one that somebody else signed.
    expect(withOutBefore([put!], { note: noteAt(1), isBy })).toEqual([put]);
    const isByOther = { note: noteAt(3), isBy: () => false };
    expect(withOutBefore(takeovers, isByOther)).toEqual(takeovers);
  });

  it("does not have an out of the first new phone when that one is refused", () => {
    const takeovers = [1, 2].map((at) => ({ word: word(at), before: {} }));
    const isBy = (admin: string) => admin === keyOf(1);
    const put = withOutBefore<{ notes?: Record<string, MembershipNote> }>(takeovers, {
      note: noteAt(2),
      isBy,
    });
    expect(put.map(({ before }) => before.notes?.[BEN]?.counter)).toEqual([undefined, 2]);
    expect(adminsBefore(takeovers)).toEqual([keyOf(0), keyOf(1)]);
  });

  it("has an out of the first phone stand on a third one, which followed only the second", () => {
    const takeovers = [{ word: word(2), before: {} }];
    const words = [word(1), word(2)];
    expect(adminsBefore(takeovers, { words, ...followed(1, 2) })).toEqual([keyOf(0), keyOf(1)]);
    // Nobody follows the phone that says whose place it took.
    expect(adminsBefore(takeovers, { words, ...followed(2) })).toEqual([keyOf(1)]);
    expect(adminsBefore([], { words, ...followed(1, 2) })).toEqual([]);
  });
});

describe("which drive has the lists", () => {
  it("is the next one of a phone this device follows", () => {
    const words = [word(2), word(1)];
    expect(nextWord(words, { drive: keyOf(100), ...followed(1) })).toBe(words[1]);
    expect(nextWord(words, { drive: keyOf(101), ...followed(1) })).toBeUndefined();
    expect(nextWord(words, { drive: keyOf(101), ...followed(1, 2) })).toBe(words[0]);
  });

  it("is, of two that one phone named, the one that others went on from", () => {
    const words = [word(1, { drive: 9 }), word(1), word(2)];
    expect(nextWord(words, { drive: keyOf(100), ...followed(1, 2) })).toBe(words[1]);
  });

  it("was the wrong one when nobody follows the phone that named it", () => {
    const words = [word(1)];
    expect(refusedWord(words, { drive: keyOf(101), ...followed() })).toBe(words[0]);
    expect(refusedWord(words, { drive: keyOf(101), ...followed(1) })).toBeUndefined();
    expect(refusedWord(words, { drive: keyOf(100), ...followed() })).toBeUndefined();
  });
});

describe("the words of an album", () => {
  it("are kept once, and of too many those of phones nobody follows go", () => {
    const first = withWord([], { word: word(1), ...followed(1) });
    expect(withWord(first, { word: word(1), ...followed(1) })).toBe(first);
    const many = Array.from({ length: MAX_ADMIN_WORDS }, (_, at) => word(at + 1));
    const isFollowed = ({ phone }: { phone: string }) => phone !== keyOf(3);
    const next = withWord(many, { word: word(50), isFollowed });
    expect(next).toHaveLength(MAX_ADMIN_WORDS);
    expect(next).not.toContain(many[2]);
    expect(withWord(many, { word: word(50), isFollowed: () => true })).toEqual(many);
  });

  it("come back from the saved record, checked", () => {
    const saved: unknown = JSON.parse(JSON.stringify([word(1), { signed: 5 }, word(2)]));
    expect(readWords(saved, { verify })).toEqual([word(1), word(2)]);
    expect(readWords(saved, { verify: () => false })).toEqual([]);
    expect(readWords("words", { verify })).toEqual([]);
  });
});

describe("the takeovers in a saved record", () => {
  const readBefore = (raw: { [field: string]: unknown }) => {
    return typeof raw.name === "string" ? { name: raw.name } : undefined;
  };

  it("come back as they were", () => {
    const takeovers = [
      { word: word(1), before: { name: "Garden" }, seen: [keyOf(7)] },
      { word: word(2), before: { name: "Garden" } },
    ];
    const saved: unknown = JSON.parse(JSON.stringify(takeovers));
    expect(readTakeovers(saved, { verify, readBefore })).toEqual(takeovers);
  });

  it("end at the first that cannot be read", () => {
    const saved: unknown = JSON.parse(
      JSON.stringify([
        { word: word(1), before: { name: "Garden" } },
        { word: word(2), before: {} },
        { word: word(3), before: { name: "Garden" } },
      ]),
    );
    expect(readTakeovers(saved, { verify, readBefore })).toHaveLength(1);
    expect(readTakeovers(undefined, { verify, readBefore })).toEqual([]);
  });
});
