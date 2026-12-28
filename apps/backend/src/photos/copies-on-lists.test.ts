import { describe, expect, it } from "vite-plus/test";
import { copiesOnLists, drivesWithPhotos } from "./copies-on-lists.ts";

const ada = { key: "ada", name: "Ada", addedAt: 1 };
const ben = { key: "ben", name: "Ben", addedAt: 2, keptVersion: 4 };
const cleo = { key: "cleo", name: "Cleo", addedAt: 3 };

describe("copiesOnLists", () => {
  it("names a Collaborator who became a Viewer, and no other Viewer", () => {
    expect(copiesOnLists({ members: { ada }, viewers: { ben, cleo } })).toEqual([
      { key: "ben", name: "Ben", keptVersion: 4 },
    ]);
  });

  it("names nobody who is a Collaborator again", () => {
    expect(copiesOnLists({ members: { ben }, viewers: { ben } })).toEqual([]);
  });

  it("names the copies from before a move, once and by the newest list", () => {
    const old = { key: "old", name: "Dora", keptVersion: 7 };
    const earlier = [old, { ...ben, keptVersion: 2 }, { key: "live", name: "Eli" }];
    expect(copiesOnLists({ members: {}, viewers: { ben }, earlier })).toEqual([
      { key: "ben", name: "Ben", keptVersion: 4 },
      old,
    ]);
  });
});

describe("drivesWithPhotos", () => {
  it("counts the photos of a Collaborator who became a Viewer", () => {
    const lists = { members: { ada }, viewers: { ben, cleo }, earlier: [] };
    expect(drivesWithPhotos(lists)).toEqual(["ada", "ben"]);
  });

  it("counts the photos of a lost phone, whose drive is only among the earlier ones", () => {
    const earlier = [
      { key: "lost", name: "Dora" },
      { key: "copy", name: "Eli", keptVersion: 3 },
      { key: "ada", name: "Ada" },
    ];
    const lists = { members: { ada }, viewers: {}, earlier };
    expect(drivesWithPhotos(lists)).toEqual(["ada", "copy", "lost"]);
  });
});
