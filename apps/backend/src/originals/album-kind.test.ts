import { describe, expect, it } from "vite-plus/test";
import { parseAlbumKind } from "./album-kind.ts";

describe("the kind of an album", () => {
  it.each([
    ["a file that has not arrived", undefined, "unread"],
    ["text that is not JSON", '{"version":1,', "unread"],
    ["JSON that is not a record", "[]", "unread"],
    ["null", "null", "unread"],
    ["an album without a kind", '{"version":1,"name":"Trip"}', "copies"],
    ["an album of originals", '{"version":1,"kind":"originals"}', "originals"],
    ["a kind of a later version", '{"version":1,"kind":"films"}', "newer"],
    ["a kind that is no text", '{"version":1,"kind":null}', "newer"],
  ])("%s", (_case, text, kind) => {
    expect(parseAlbumKind(text)).toBe(kind);
  });
});
