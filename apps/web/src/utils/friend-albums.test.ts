import { describe, expect, test } from "vite-plus/test";
import type { FolderSummary } from "@justus/core";
import { albumsWithFriend } from "./friend-albums";

const BEN = "b".repeat(64);

function album(extra: Partial<FolderSummary>): FolderSummary {
  return {
    id: "a",
    name: "Summer",
    role: "creator",
    shareKey: "s",
    driveKey: "d",
    members: 2,
    addedAt: 0,
    ...extra,
  };
}

describe("albumsWithFriend", () => {
  test("lists only albums the person runs, with every key the friend has there", () => {
    const albums = [
      album({
        id: "a",
        identities: [
          { key: "k1", identity: BEN },
          { key: "k2", identity: BEN },
        ],
      }),
      album({ id: "b", role: "member", identities: [{ key: "k3", identity: BEN }] }),
      album({ id: "c", identities: [{ key: "k4", identity: "c".repeat(64) }] }),
      album({ id: "d" }),
    ];
    expect(albumsWithFriend({ albums, identity: BEN })).toEqual([
      { id: "a", name: "Summer", keys: ["k1", "k2"] },
    ]);
  });

  test("compares identities in lower case", () => {
    const albums = [album({ identities: [{ key: "k1", identity: BEN.toUpperCase() }] })];
    expect(albumsWithFriend({ albums, identity: BEN })).toHaveLength(1);
  });
});
