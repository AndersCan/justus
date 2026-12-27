import type { AlbumHelper, FolderSummary } from "@justus/core";
import { describe, expect, test } from "vite-plus/test";
import { homeComputers } from "./home-computers";

const HOME = "a".repeat(64);
const WORK = "b".repeat(64);

function albumWith(helper?: Partial<AlbumHelper>): FolderSummary {
  const album = { id: "f1", name: "Trip", role: "creator" } as FolderSummary;
  if (!helper) return album;
  return {
    ...album,
    helper: { identity: HOME, state: "ready", answersOnTheWay: 0, connected: false, ...helper },
  } as FolderSummary;
}

describe("homeComputers", () => {
  test("no album has a helper: none", () => {
    expect(homeComputers([albumWith(), albumWith()])).toEqual([]);
  });

  test("the same identity in several albums, in any case, is one computer", () => {
    const computers = homeComputers([
      albumWith({ identity: HOME }),
      albumWith({ identity: HOME.toUpperCase() }),
    ]);
    expect(computers).toHaveLength(1);
  });

  test("connected when any album's helper is, newest lastSeenAt, first name that is set", () => {
    const computers = homeComputers([
      albumWith({ name: "", connected: false, lastSeenAt: 100 }),
      albumWith({ name: "Home", connected: true, lastSeenAt: 300 }),
      albumWith({ name: "Other", connected: false, lastSeenAt: 200 }),
    ]);
    expect(computers).toEqual([{ identity: HOME, name: "Home", connected: true, lastSeenAt: 300 }]);
  });

  test("two identities are two computers, in album order", () => {
    const computers = homeComputers([
      albumWith({ identity: WORK, name: "Work", connected: false }),
      albumWith({ identity: HOME, name: "Home", connected: true }),
    ]);
    expect(computers.map((c) => c.identity)).toEqual([WORK, HOME]);
  });
});
