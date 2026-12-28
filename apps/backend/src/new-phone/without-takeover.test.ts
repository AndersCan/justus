import { describe, expect, it } from "vite-plus/test";
import { withoutTakeover } from "./without-takeover";

const [ADA, SHARE, FIRST, SECOND, BEN] = ["a", "1", "2", "3", "b"].map((digit) => digit.repeat(64));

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

function wordOf(from: string | undefined, drive: string | undefined, old = ADA) {
  return { said: { old, from, drive }, signed: {} };
}

describe("withoutTakeover", () => {
  it("leaves any other album as it is", () => {
    const album = { ...before, id: "f1", shareKey: SHARE, adminChain: [SHARE, BEN] };
    expect(withoutTakeover(album)).toEqual(album);
    // Heard of a new phone, and never followed it.
    const heard = { ...album, adminWords: [wordOf(SHARE, FIRST)] };
    expect(withoutTakeover(heard)).toEqual(album);
  });

  it("puts back what was known before the first new phone, and nothing of after", () => {
    const takeovers = [{ before }, { before: { ...before, role: "creator" } }];
    const adminWords = [wordOf(SHARE, FIRST)];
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

  it("goes back to the first Admin on a device that a new phone let in", () => {
    const album = {
      id: "f2",
      name: "Shared",
      shareKey: SHARE,
      role: "member",
      driveKey: BEN,
      invite: { code: "c", owner: SECOND },
      adminChain: [SHARE, SECOND],
      notes: { [BEN ?? ""]: {} },
    };
    const adminWords = [wordOf(FIRST, SECOND, BEN), wordOf(SHARE, FIRST)];
    expect(withoutTakeover({ ...album, adminWords })).toEqual({
      ...album,
      adminChain: undefined,
      notes: undefined,
      invite: { code: "c", owner: ADA },
      standings: {},
    });
  });

  it("ends on words that go round in a circle", () => {
    const album = { ...before, adminChain: [SHARE, FIRST] };
    const adminWords = [wordOf(SECOND, FIRST), wordOf(FIRST, SECOND)];
    expect(withoutTakeover({ ...album, adminWords })).toMatchObject({ standings: {} });
  });
});
