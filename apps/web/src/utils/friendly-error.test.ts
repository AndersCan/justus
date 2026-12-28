import { describe, expect, it } from "vite-plus/test";
import { copy } from "../copy/copy";
import { friendlyError } from "./friendly-error";

const WHAT = "Couldn't load your photos. Try again.";

describe("friendlyError", () => {
  it("translates backend validation into plain words", () => {
    expect(friendlyError("Share key must be a 64-char hex key", WHAT)).toBe(
      "That invite link doesn't look right. Check you copied all of it.",
    );
    expect(friendlyError("Readers cannot add photos", WHAT)).toBe(
      "You can't add to this album yet.",
    );
    expect(friendlyError("Only the creator can respond to requests", WHAT)).toMatch(
      /^Only the Admin/,
    );
  });

  it("says an album is changing while someone is being removed", () => {
    expect(friendlyError("The album is being changed", WHAT)).toBe(
      "This album is being updated. Try again in a moment.",
    );
  });

  it("keeps the update line", () => {
    expect(friendlyError("Could not read the saved data.", WHAT)).toBe(
      "Couldn't read your albums. Close Justus, then open it again.",
    );
    expect(friendlyError("Update Justus to open your albums.", WHAT)).toBe(
      "Update Justus to open your albums.",
    );
  });

  it("never shows code words or internals", () => {
    for (const raw of [
      "Internal error (effect): boom",
      "Cannot open album: no such object: x",
      "Failed to store photo: EIO",
      "join returned no status",
      "Drive key must be a 64-char hex key",
    ]) {
      expect(friendlyError(raw, WHAT)).not.toMatch(
        /hex|creator|reader|Internal|returned|EIO|object/i,
      );
    }
  });

  it("covers the common backend and transport failures", () => {
    const cases: [string, RegExp][] = [
      ["timeout opening remote drive", /^Couldn't find the album/],
      ["No album is active", /^Couldn't open that album/],
      ["Album name is required", /^Enter a name/],
      ["Member already enrolled", /already add photos/],
      ["Nobody known has this phone code", /^Couldn't add that phone\. Send them the invite link/],
      ["The friend's phone turned the invite down", /^Couldn't add that phone/],
      ["No such member", /isn't in this album/],
      ["Requester key must be a 64-char hex key", /doesn't look right/],
      ["Failed to fetch", /^Couldn't reach Justus/],
      ["HTTP 500", /^Couldn't reach Justus/],
      ["session login rejected", /^Couldn't reach Justus/],
    ];
    for (const [raw, expected] of cases) expect(friendlyError(raw, WHAT)).toMatch(expected);
  });

  it("keeps messages that are already written for people", () => {
    const own = "That invite link doesn't look right. Check you copied all of it.";
    expect(friendlyError(own, WHAT)).toBe(own);
  });

  it("does not blame the internet when the app itself is slow to answer", () => {
    expect(friendlyError("invoke timeout for INVOKE_REQUEST (abc)", WHAT)).toBe(WHAT);
  });

  it("says what failed when the message is not known", () => {
    expect(friendlyError("ECONNRESET 0xdeadbeef", WHAT)).toBe(WHAT);
  });
});

describe("blank name on Welcome", () => {
  it("shows the approved name prompt, not a generic failure", () => {
    const raw = copy("onboarding.enter_a_name_to_continue");
    expect(friendlyError(raw, WHAT)).toBe("Type a name to continue.");
  });
});
