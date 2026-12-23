// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import type { Photo } from "@justus/core";

const hoisted = vi.hoisted(() => ({ copyTo: vi.fn(), folders: vi.fn(), toast: vi.fn() }));
vi.mock("../gateway", () => ({ gateway: hoisted }));
vi.mock("./toast", () => ({ toast: hoisted.toast }));

import { folders } from "../machines/folders-machine";
import { copyPhotos } from "../machines/copy-photos/copy-photos";
import { copyPhotosSheet, ownPhotosToCopy, sayWhatWasCopied } from "./copy-photos-sheet";

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

test("only the photos this phone added to the album can be copied, oldest first", () => {
  const photos = [
    { id: "newest", mine: true, folderId: "hytta", addedAt: 30, video: {} },
    { id: "nils", mine: false, folderId: "hytta", addedAt: 20 },
    { id: "elsewhere", mine: true, folderId: "family", addedAt: 15 },
    { id: "oldest", mine: true, folderId: "hytta", addedAt: 10 },
  ] as Photo[];
  expect(ownPhotosToCopy(photos, { folderId: "hytta" })).toEqual({
    fromFolderId: "hytta",
    ids: ["oldest", "newest"],
    videoIds: ["newest"],
  });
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

test("the heading names the videos among what is copied", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  render(copyPhotosSheet(), host);
  copyPhotos.start({ fromFolderId: "hytta", ids: ["lake", "fire"], videoIds: ["fire"] });
  await vi.waitFor(() =>
    expect(host.querySelector("h3")?.textContent).toBe("Copy 1 photo and 1 video to"),
  );
  copyPhotos.cancel();
});

test("Stop closes the sheet at once, and the photo on its way is told when it lands", async () => {
  let land = () => {};
  hoisted.copyTo.mockReturnValue(
    new Promise((resolve) => (land = () => resolve([null, { copied: true }]))),
  );
  const host = document.createElement("div");
  document.body.append(host);
  render(copyPhotosSheet(), host);
  copyPhotos.start({ fromFolderId: "hytta", ids: ["lake", "fire"] });
  copyPhotos.to({ folderId: "family", name: "Family" });
  await vi.waitFor(() => expect(host.querySelector("[data-dismiss]")).not.toBeNull());
  host.querySelector<HTMLElement>("[data-dismiss]")?.click();
  await vi.waitFor(() => expect(host.querySelector("dialog")).toBeNull());
  expect(hoisted.toast).not.toHaveBeenCalled();
  copyPhotos.start({ fromFolderId: "hytta", ids: ["boat"] });
  expect(hoisted.toast.mock.calls).toEqual([["Still copying to Family. Try again soon."]]);

  land();
  await vi.waitFor(() =>
    expect(hoisted.toast.mock.calls.at(-1)).toEqual(["Copied 1 photo to Family."]),
  );
  expect(hoisted.copyTo).toHaveBeenCalledTimes(1);
});

const none = { copied: 0, copiedVideos: 0, alreadyThere: 0, videosThere: 0, failures: [] };

test.each([
  [
    {
      ...none,
      copied: 1,
      alreadyThere: 1,
      failures: [
        { message: "The photo has no small copy", isVideo: false },
        { message: "disk full: no room for the copy", isVideo: true },
      ],
    },
    [
      "Copied 1 photo to Family.",
      "Couldn't copy 1 photo. Add it from your phone instead.",
      "This phone is out of space.",
    ],
  ],
  [{ ...none, alreadyThere: 2 }, ["Your photos are already in Family."]],
  [
    {
      ...none,
      failures: [
        { message: "disk full: a", isVideo: false },
        { message: "disk full: b", isVideo: false },
      ],
    },
    ["This phone is out of space."],
  ],
  [
    { ...none, failures: [{ message: "small copy: timed-out", isVideo: true }] },
    ["Couldn't copy 1 video. Add it from your phone instead."],
  ],
  [
    {
      ...none,
      failures: [
        { message: "small copy: timed-out", isVideo: true },
        { message: "The photo has no small copy", isVideo: false },
      ],
    },
    ["Couldn't copy 1 photo and 1 video. Add them from your phone instead."],
  ],
  [{ ...none, copied: 1, copiedVideos: 1 }, ["Copied 1 video to Family."]],
  [{ ...none, copied: 3, copiedVideos: 1 }, ["Copied 2 photos and 1 video to Family."]],
  [{ ...none, alreadyThere: 1, videosThere: 1 }, ["Already in Family."]],
])("says what happened: %j", (tally, said) => {
  sayWhatWasCopied({ name: "Family", ...tally });
  expect(hoisted.toast.mock.calls.flat()).toEqual(said);
});
