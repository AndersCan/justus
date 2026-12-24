import { describe, expect, it } from "vite-plus/test";
import type { Drive } from "../ports/drive-store";
import { gonePeopleOnDisk } from "./gone-people";

const ALBUM_KEY = new Uint8Array(32).fill(7);

/** Drives on the disk under the album's key: drive key to who signed its device file. */
function disk(signedBy: Record<string, string | undefined>) {
  const released: string[] = [];
  return {
    released,
    ports: {
      drives: {
        drivesUnder: async () =>
          [...Object.keys(signedBy), "unopenable"].map((key) => ({ key, isOwn: false })),
        async open(key: string): Promise<[Error, null] | [null, Drive]> {
          if (key === "unopenable") return [new Error("timeout"), null];
          return [null, { key } as Drive];
        },
        async release({ key }: Drive) {
          released.push(key);
        },
      },
      identityOf: async ({ key }: Drive) => signedBy[key],
    },
  };
}

describe("the people of an album put away by v0.6.0", () => {
  it("are those whose signed device file is here, and nobody else", async () => {
    const { ports, released } = disk({ bens: "ben", unsigned: undefined });
    const people = await gonePeopleOnDisk(ports, { albumKey: ALBUM_KEY, toDrop: undefined });
    expect(people).toEqual(["ben"]);
    expect(released).toEqual(["bens", "unsigned"]);
  });

  it("are also those the Admin's phone waits for, when their identity was saved", async () => {
    const toDrop = { cys: { identity: "cy" }, unknown: {} };
    const { ports } = disk({ cys: "cy" });
    expect(await gonePeopleOnDisk(ports, { albumKey: ALBUM_KEY, toDrop })).toEqual(["cy"]);
    expect(await gonePeopleOnDisk(ports, { albumKey: undefined, toDrop })).toEqual(["cy"]);
  });

  it("are nobody when nothing here says who they were", async () => {
    const { ports } = disk({ unsigned: undefined });
    const nothing = { albumKey: undefined, toDrop: undefined };
    expect(await gonePeopleOnDisk(ports, nothing)).toEqual([]);
    expect(await gonePeopleOnDisk(ports, { ...nothing, albumKey: ALBUM_KEY })).toEqual([]);
  });
});
