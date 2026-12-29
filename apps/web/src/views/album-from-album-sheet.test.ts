// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";

const hoisted = vi.hoisted(() => ({
  createFolder: vi.fn(),
  offerAlbum: vi.fn(),
  list: vi.fn(),
  folders: vi.fn(),
}));
vi.mock("../gateway", () => ({ gateway: hoisted }));

import { albumFromAlbum, albumFromAlbumActor } from "../machines/sharing/album-from-album";
import { albumFromAlbumSheetView, peopleToAsk } from "./album-from-album-sheet";
import { galleryView } from "./gallery";
import type { Person } from "../utils/people";

function person(overrides: Partial<Person>): Person {
  const base = { key: "k", name: "Nils", ownName: "Nils", friend: false, tappable: true };
  return { ...base, admin: false, viewer: false, you: false, ...overrides } as Person;
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

test("only other people who are known and not blocked can be asked, each as what they were", () => {
  const people = [
    person({ identity: "me", you: true }),
    person({ identity: "nils", name: "Nils", admin: true }),
    person({ identity: "ben", name: "Ben", viewer: true }),
    person({ identity: "kari", name: "Kari" }),
    person({ name: "Old phone" }),
  ];
  expect(peopleToAsk(people, { blocked: { kari: "Kari" } })).toEqual([
    { identity: "nils", name: "Nils", role: "member" },
    { identity: "ben", name: "Ben", role: "reader" },
  ]);
});

test("Create makes the album with the typed name and asks only the ticked people", async () => {
  hoisted.createFolder.mockResolvedValue([null, { folder: { id: "new" } }]);
  hoisted.offerAlbum.mockResolvedValue([null, { ok: true }]);
  const host = document.createElement("div");
  document.body.append(host);
  render(albumFromAlbumSheetView(), host);
  albumFromAlbum.start({
    name: "Hytta",
    people: [
      { identity: "nils", name: "Nils", role: "member" },
      { identity: "ben", name: "Ben", role: "reader" },
    ],
  });
  await vi.waitFor(() => expect(host.querySelectorAll("[type=checkbox]")).toHaveLength(2));
  host.querySelector<HTMLInputElement>("[type=checkbox]")?.dispatchEvent(new Event("change"));
  const name = host.querySelector<HTMLInputElement>("[data-new-album-name]");
  if (name) name.value = " Hytta 2027 ";
  host.querySelector("form")?.dispatchEvent(new Event("submit", { cancelable: true }));
  await albumFromAlbumActor.settled();
  expect(hoisted.createFolder).toHaveBeenCalledWith("Hytta 2027", "originals");
  expect(hoisted.offerAlbum.mock.calls).toEqual([["new", "ben", "reader"]]);
  expect(location.pathname).toBe("/albums/new");
  expect(host.querySelector("dialog")).toBeNull();
});

test("on the album's page the sheet stands outside the column, whose gaps would push it down", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  render(galleryView({ kind: "album", id: "trip" }), host);
  albumFromAlbum.start({ name: "Hytta", people: [] });
  await vi.waitFor(() => expect(host.querySelector("[data-new-album-name]")).not.toBeNull());
  expect(host.querySelector("dialog")?.closest(".space-y-5")).toBeNull();
});
