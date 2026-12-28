import { describe, expect, it } from "vite-plus/test";
import { withoutTakeover } from "./without-takeover";

const [ADA, SHARE, FIRST, BEN] = ["a", "1", "2", "b"].map((digit) => digit.repeat(64));

/** On the phone that led: the Admin's part is its own, the rest it had before. */
const led = {
  id: "f1",
  name: "Renamed",
  shareKey: SHARE,
  createdAt: 5,
  albumKeys: [{ id: "k" }],
  role: "creator",
  driveKey: FIRST,
  invite: { code: "new" },
  adminChain: [SHARE, FIRST],
  removals: { [BEN ?? ""]: {} },
  standings: { [BEN ?? ""]: "out" },
};
const before = {
  name: "Shared",
  role: "reader",
  driveKey: "",
  pending: false,
  invite: { code: "old", owner: ADA },
  ofPerson: ADA,
};

const word = { said: { old: ADA, from: SHARE, drive: FIRST }, signed: {} };

describe("withoutTakeover", () => {
  it("leaves any other album as it is", () => {
    const album = { ...before, id: "f1", shareKey: SHARE, adminChain: [SHARE, BEN] };
    expect(withoutTakeover(album)).toEqual(album);
    // Heard of a new phone, and never followed it.
    const heard = { ...album, adminWords: [word] };
    expect(withoutTakeover(heard)).toEqual(album);
  });

  it("puts back what was known before the first new phone, and nothing of after", () => {
    const takeovers = [{ before }, { before: { ...before, role: "creator" } }];
    const adminWords = [word];
    const { id, shareKey, createdAt, albumKeys } = led;
    expect(withoutTakeover({ ...led, takeovers, adminWords })).toEqual({
      id,
      shareKey,
      createdAt,
      albumKeys,
      ...before,
    });
  });

  it("keeps the album, but not as its Admin, when what was before cannot be read", () => {
    for (const takeover of [null, "x", {}, { before: 3 }]) {
      const album = withoutTakeover({ ...led, takeovers: [takeover] });
      expect(album).toMatchObject({ id: "f1", name: "Renamed", role: "reader", driveKey: "" });
      expect(album).not.toHaveProperty("invite");
      expect(album).not.toHaveProperty("adminChain");
    }
  });
});
