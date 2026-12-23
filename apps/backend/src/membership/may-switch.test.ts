import { describe, expect, it } from "vite-plus/test";
import { maySwitch } from "./may-switch";

const first = { code: "first", replaces: "album", shareKey: "key-1" };
const second = { code: "second", replaces: "album", shareKey: "key-2" };

describe("maySwitch", () => {
  it("lets a requested move switch the album", () => {
    const question = { code: "first", albumId: "album", asks: [first], currentKey: "key-0" };
    expect(maySwitch(question)).toBe(true);
  });

  it("refuses a move whose request a newer move already answered", () => {
    const question = { code: "first", albumId: "album", asks: [second], currentKey: "key-2" };
    expect(maySwitch(question)).toBe(false);
  });

  it("refuses an older move once the album is on a newer one, even before its request is dropped", () => {
    const question = {
      code: "first",
      albumId: "album",
      asks: [first, second],
      currentKey: "key-2",
    };
    expect(maySwitch(question)).toBe(false);
  });

  it("lets the newer move switch an album the older one has just moved", () => {
    const question = {
      code: "second",
      albumId: "album",
      asks: [first, second],
      currentKey: "key-1",
    };
    expect(maySwitch(question)).toBe(true);
  });

  it("ignores another album's requests", () => {
    const other = { ...second, replaces: "other" };
    const question = { code: "first", albumId: "album", asks: [first, other], currentKey: "key-2" };
    expect(maySwitch(question)).toBe(true);
  });
});
