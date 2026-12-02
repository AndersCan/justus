import { describe, expect, it } from "vite-plus/test";
import { parseFriendMessage } from "../../src/membership/records.ts";

const CODE = "a".repeat(64);

describe("parseFriendMessage declined invites", () => {
  it.each(["offerDeclined", "offerDeclinedSeen"])("%s round-trips", (kind) => {
    expect(parseFriendMessage({ kind, code: CODE })).toEqual({ kind, code: CODE });
  });

  it.each(["offerDeclined", "offerDeclinedSeen"])(
    "%s with a code that is no key is dropped",
    (kind) => {
      expect(parseFriendMessage({ kind, code: "nope" })).toBeUndefined();
      expect(parseFriendMessage({ kind })).toBeUndefined();
    },
  );
});
