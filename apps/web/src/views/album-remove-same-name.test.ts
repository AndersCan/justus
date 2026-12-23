// @vitest-environment happy-dom
import { describe, expect, test } from "vite-plus/test";
import type { Photo, PhotoHolders } from "@justus/core";
import { removeDetail } from "./album";

describe("the Remove sheet's drop line with two phones of one name", () => {
  const ben = { key: "k3", name: "Ben" };
  const holders = (p: Partial<PhotoHolders>) =>
    ({
      kind: "inAlbum",
      here: true,
      previewHere: false,
      others: [],
      quiet: [],
      unsure: [],
      waiting: [],
      previews: [],
      former: [],
      left: [],
      ...p,
    }) as PhotoHolders;
  const hm = (key: string) => ({ key, name: key, connected: true });
  const photo = (by: string, h: PhotoHolders) =>
    ({ id: `${by}${Math.random()}`, mine: false, member: hm(by), holders: h }) as unknown as Photo;
  const lastLine = (secondName: string) => {
    const people = [
      { key: "k0", name: "Ada", you: true, connected: true },
      { key: "k1", name: "Sam", you: false, connected: true },
      { key: "k2", name: secondName, you: false, connected: true },
      { key: "k3", name: "Ben", you: false, connected: true },
    ];
    const photos = [
      photo("k3", holders({ others: [hm("k1"), hm("k2")] })),
      photo("k3", holders({ others: [hm("k1"), hm("k2")] })),
    ];
    return removeDetail({ person: ben, photos, people }).split("\n").at(-1);
  };

  test("two different phones named Sam are counted, not named twice", () => {
    expect(lastLine("Sam")).toBe("2 phones delete them now.");
  });

  test("two differently named phones are still named", () => {
    expect(lastLine("Lee")).toBe("Sam's and Lee's phones delete them now.");
  });
});
