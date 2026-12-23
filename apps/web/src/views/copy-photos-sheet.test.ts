// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import type { Photo } from "@justus/core";

const hoisted = vi.hoisted(() => ({ copyTo: vi.fn(), folders: vi.fn(), toast: vi.fn() }));
vi.mock("../gateway", () => ({ gateway: hoisted }));
vi.mock("./toast", () => ({ toast: hoisted.toast }));

import { folders } from "../machines/folders-machine";
import { copyPhotos } from "../machines/copy-photos/copy-photos";
import { copyPhotosSheet, ownPhotoIds, sayWhatWasCopied } from "./copy-photos-sheet";

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

test("only the photos this phone added to the album can be copied", () => {
  const photos = [
    { id: "mine", mine: true, folderId: "hytta" },
    { id: "nils", mine: false, folderId: "hytta" },
    { id: "elsewhere", mine: true, folderId: "family" },
  ] as Photo[];
  expect(ownPhotoIds(photos, { folderId: "hytta" })).toEqual(["mine"]);
});

function album(id: string, name: string) {
  return { id, name, role: "creator", members: 2, shareKey: id, driveKey: id, active: false };
}

test("the sheet lists the other albums, and a tap copies each photo there", async () => {
  hoisted.folders.mockResolvedValue([
    null,
    {
      folders: [album("hytta", "Hytta"), album("family", "Family")],
      archived: [],
      offers: [],
      asks: [],
    },
  ]);
  hoisted.copyTo.mockResolvedValue([null, { copied: true }]);
  const host = document.createElement("div");
  document.body.append(host);
  render(copyPhotosSheet(), host);
  folders.refresh();
  copyPhotos.start({ fromFolderId: "hytta", ids: ["lake", "fire"] });
  await vi.waitFor(() => expect(host.querySelectorAll("li")).toHaveLength(1));
  expect(host.querySelector("h3")?.textContent).toBe("Copy 2 photos to");
  expect(host.querySelector("li")?.textContent).toContain("Family");
  host.querySelector<HTMLElement>("li button")?.click();
  await vi.waitFor(() =>
    expect(hoisted.toast.mock.calls).toEqual([["Copied 2 photos to Family."]]),
  );
  expect(hoisted.copyTo.mock.calls).toEqual([
    [{ id: "lake", fromFolderId: "hytta", toFolderId: "family" }],
    [{ id: "fire", fromFolderId: "hytta", toFolderId: "family" }],
  ]);
  expect(host.querySelector("dialog")).toBeNull();
});

test.each([
  [
    { copied: 1, alreadyThere: 1, failed: 1, message: "The photo has no small copy" },
    ["Copied 1 photo to Family.", "Couldn't copy 1 photo. Add it from your phone instead."],
  ],
  [{ copied: 0, alreadyThere: 2, failed: 0 }, ["Your photos are already in Family."]],
  [
    { copied: 0, alreadyThere: 0, failed: 2, message: "disk full: no room for the copy" },
    ["This phone is out of space."],
  ],
])("says what happened: %j", (tally, said) => {
  sayWhatWasCopied({ name: "Family", ...tally });
  expect(hoisted.toast.mock.calls.flat()).toEqual(said);
});
