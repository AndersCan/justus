// @vitest-environment happy-dom
import type { OwnComputer } from "@justus/core";
import { render } from "lit-html";
import { expect, test } from "vite-plus/test";

import { copy } from "../../copy/copy";
import { type AlbumOnComputer } from "../../machines/own-computer/album-on-computer";
import { albumRowWords, computerAlbumRows } from "./computer-album-rows";

const laptop = { identity: "laptop", name: "Laptop", isOnline: false };

interface DrawOptions {
  albums: { id: string; name: string }[];
  openId?: string;
}

function stateOf(
  kind: AlbumOnComputer["kind"],
  counts: Partial<AlbumOnComputer> = {},
): AlbumOnComputer {
  return { computer: laptop, kind, photosLeft: 0, notKept: 0, ...counts };
}

function draw(computer: OwnComputer, options: DrawOptions): HTMLElement {
  const host = document.createElement("div");
  render(computerAlbumRows(computer, { ...options, photos: [] }), host);
  return host;
}

function rowsOf(host: HTMLElement) {
  return [...host.querySelectorAll("li")].map((row) => {
    const [name, words] = [...row.querySelectorAll("span")];
    return { name: name?.textContent, words: words?.textContent, wordsClass: words?.className };
  });
}

test("an album nobody has said anything about reads as left to save", () => {
  expect(albumRowWords(stateOf("unread"))).toBe(copy("own_computers.album_left_here"));
});

test("photos left to save read as their count", () => {
  expect(albumRowWords(stateOf("left", { photosLeft: 3 }))).toBe(
    copy("own_computers.photos_left_here", { n: 3 }),
  );
});

test("a held album without originals not kept reads as has everything", () => {
  expect(albumRowWords(stateOf("has"))).toBe(copy("own_computers.has_everything_here"));
});

test("a held album with originals not kept names how many", () => {
  expect(albumRowWords(stateOf("has", { notKept: 2 }))).toBe(
    copy("own_computers.has_everything_except_here", { n: 2 }),
  );
});

test("an album held when last connected without originals not kept reads as had everything", () => {
  expect(albumRowWords(stateOf("had"))).toBe(copy("own_computers.had_everything_here"));
});

test("an album held when last connected with originals not kept names how many", () => {
  expect(albumRowWords(stateOf("had", { notKept: 1 }))).toBe(
    copy("own_computers.had_everything_except_here", { n: 1 }),
  );
});

test("an album the computer has no state for gets no row", () => {
  const host = draw({ ...laptop, albums: [] }, { albums: [{ id: "hytta", name: "Hytta" }] });
  expect(host.querySelector("[data-computer-albums]")).toBeNull();
});

test("no albums at all renders nothing", () => {
  const computer = { ...laptop, albums: [{ id: "hytta", photosLeft: 1 }] };
  const host = draw(computer, { albums: [] });
  expect({ text: host.textContent, elements: host.children.length }).toEqual({
    text: "",
    elements: 0,
  });
});

test("rows follow the order of the albums", () => {
  const computer = {
    ...laptop,
    albums: [
      { id: "hytta", photosLeft: 1 },
      { id: "jul", photosLeft: 2 },
    ],
  };
  const host = draw(computer, {
    albums: [
      { id: "jul", name: "Jul" },
      { id: "hytta", name: "Hytta" },
    ],
  });
  expect(rowsOf(host).map((row) => row.name)).toEqual(["Jul", "Hytta"]);
});

test("the album whose page is open comes first, and what waits for a computer that is off stands out", () => {
  const albums = [
    { id: "jul", photosLeft: 0, readTo: 1 },
    { id: "hytta", photosLeft: 1 },
  ];
  const named = albums.map(({ id }) => ({ id, name: id }));
  const host = draw({ ...laptop, isOnline: false, albums }, { albums: named, openId: "hytta" });
  const rows = Array.from(host.querySelectorAll("li"), (row) => ({
    name: row.firstElementChild?.textContent,
    isStuck: row.querySelector(".text-warn-fg") !== null,
  }));
  expect(rows).toEqual([
    { name: "hytta", isStuck: true },
    { name: "jul", isStuck: false },
  ]);
});

test("only a row the computer has entirely is ticked", () => {
  const albums = [
    { id: "whole", photosLeft: 0, readTo: 1, isNow: true as const },
    { id: "some", photosLeft: 0, readTo: 1, isNow: true as const, notKept: 2 },
    { id: "had", photosLeft: 0, readTo: 1 },
    { id: "left", photosLeft: 2 },
    { id: "unread" },
  ];
  const named = albums.map(({ id }) => ({ id, name: id }));
  const host = draw({ ...laptop, isOnline: true, albums }, { albums: named });
  const rows = Array.from(host.querySelectorAll("li"), (row) => ({
    text: row.textContent?.replace(/\s+/g, " ").trim(),
    isTicked: row.querySelector("svg") !== null,
  }));
  expect(rows).toEqual([
    { text: "whole Has everything", isTicked: true },
    { text: "some Has everything except 2 originals", isTicked: false },
    { text: "had Can't tell yet", isTicked: false },
    { text: "left 2 photos left to save", isTicked: false },
    { text: "unread Can't tell yet", isTicked: false },
  ]);
});

test("says once over the list to update a computer that is too old, and nothing beside its albums", () => {
  const albums = ["jul", "hytta"].map((id) => ({
    id,
    photosLeft: 0,
    isOld: true as const,
    isNow: true as const,
  }));
  const named = albums.map(({ id }) => ({ id, name: id }));
  const host = draw({ ...laptop, isOnline: true, albums }, { albums: named });
  const texts = Array.from(host.querySelectorAll("li, [data-needs-update]"), (each) =>
    each.textContent?.replace(/\s+/g, " ").trim(),
  );
  expect(texts).toEqual(["Update Justus on Laptop to see what it has", "jul", "hytta"]);
});

test("an album switched off says not saved, with no count", () => {
  const albums = [
    { id: "jul", isOff: true as const },
    { id: "hytta", photosLeft: 1 },
  ];
  const named = albums.map(({ id }) => ({ id, name: id }));
  const host = draw({ ...laptop, isOnline: true, albums }, { albums: named });
  expect(rowsOf(host).map(({ name, words }) => ({ name, words: words?.trim() }))).toEqual([
    { name: "jul", words: copy("own_computers.not_saved") },
    { name: "hytta", words: copy("own_computers.photos_left_here", { n: 1 }) },
  ]);
});

test("says nothing about updating when every album has a readTo", () => {
  const albums = [{ id: "jul", photosLeft: 0, readTo: 1, isNow: true as const }];
  const host = draw(
    { ...laptop, isOnline: true, albums },
    { albums: [{ id: "jul", name: "Jul" }] },
  );
  expect(host.querySelector("[data-needs-update]")).toBeNull();
});
