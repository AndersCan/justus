import { expect, it } from "vite-plus/test";
import { MAX_MADE_BYTES, parseFormatMessage } from "./format-messages.ts";

const ALBUM = "a".repeat(64);
const DRIVE = "b".repeat(64);
const ASK = {
  kind: "formatAsk",
  ask: "1",
  album: ALBUM,
  drive: DRIVE,
  photo: "beach-1",
  want: "jpeg-1",
};
const MADE = { kind: "formatMade", ask: "1", path: "/made/beach-1/12.jpg", bytes: 500 };
const NO = { kind: "formatNo", ask: "1", why: "later" };

it.each([
  ["an ask", ASK],
  ["a file that is ready", MADE],
  ["the largest file", { ...MADE, bytes: MAX_MADE_BYTES }],
  ["a refusal", NO],
])("reads %s", (_name, message) => {
  expect(parseFormatMessage(message)).toEqual(message);
});

it("leaves out fields it does not know, and writes keys in small letters", () => {
  const message = { ...ASK, album: ALBUM.toUpperCase(), extra: 1 };
  expect(parseFormatMessage(message)).toEqual(ASK);
});

it.each([
  ["nothing", undefined],
  ["null", null],
  ["text", "formatAsk"],
  ["another kind", { ...ASK, kind: "holdAsk" }],
  ["an empty ask id", { ...ASK, ask: "" }],
  ["an ask id over 64 characters", { ...NO, ask: "1".repeat(65) }],
  ["an ask id that is a number", { ...MADE, ask: 1 }],
  ["an album key that is not 64 hex", { ...ASK, album: "a".repeat(63) }],
  ["a drive key with other letters", { ...ASK, drive: "g".repeat(64) }],
  ["a photo id that leaves the folder", { ...ASK, photo: "../x" }],
  ["a photo id over 80 characters", { ...ASK, photo: "x".repeat(81) }],
  ["another format", { ...ASK, want: "heic" }],
  ["a path outside /made", { ...MADE, path: "/photos/beach-1.jpg" }],
  ["a path with a folder too many", { ...MADE, path: "/made/a/b/1.jpg" }],
  ["a path that goes up", { ...MADE, path: "/made/../1.jpg" }],
  ["a path without a number", { ...MADE, path: "/made/beach-1/x.jpg" }],
  ["an empty file", { ...MADE, bytes: 0 }],
  ["a file that is too large", { ...MADE, bytes: MAX_MADE_BYTES + 1 }],
  ["half a byte", { ...MADE, bytes: 1.5 }],
  ["another reason", { ...NO, why: "busy" }],
])("refuses %s", (_name, message) => {
  expect(parseFormatMessage(message)).toBeUndefined();
});
