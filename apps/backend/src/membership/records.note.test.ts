import { describe, expect, it } from "vite-plus/test";
import { MAX_MEMBERSHIP_NOTE_CHARS, parseAnswer, parseFriendMessage } from "./records";

const KEY = "a".repeat(64);
const NOTE = '{"version":1}';
const LONGEST = "x".repeat(MAX_MEMBERSHIP_NOTE_CHARS);
const BAD_NOTES = [undefined, null, 5, "", { version: 1 }, [NOTE], `${LONGEST}x`];

describe("parseFriendMessage membershipNote", () => {
  it.each([NOTE, LONGEST])("reads the note's text without needing a code", (note) => {
    const message = { kind: "membershipNote", note };
    expect(parseFriendMessage({ ...message, extra: 1 })).toEqual(message);
  });

  it.each(BAD_NOTES)("refuses a note that is not a short text (%#)", (note) => {
    expect(parseFriendMessage({ kind: "membershipNote", note, code: KEY })).toBeUndefined();
  });
});

describe("parseAnswer note", () => {
  const accepted = { code: KEY, answer: "accepted", shareKey: "b".repeat(64) };

  it("keeps the note on an accept", () => {
    expect(parseAnswer({ ...accepted, note: NOTE })).toEqual({ ...accepted, note: NOTE });
  });

  it.each(BAD_NOTES)("drops a bad note and keeps the accept (%#)", (note) => {
    expect(parseAnswer({ ...accepted, note })).toEqual(accepted);
  });

  it("does not put a note on another answer", () => {
    const declined = { code: KEY, answer: "declined" };
    expect(parseAnswer({ ...declined, note: NOTE })).toEqual(declined);
  });
});
