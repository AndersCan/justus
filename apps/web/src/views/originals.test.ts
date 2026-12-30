// @vitest-environment happy-dom
import type { FolderSummary, InAlbumHolders, Photo } from "@justus/core";
import { html, render } from "lit-html";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

const hoisted = vi.hoisted(() => ({
  folders: vi.fn(),
  createFolder: vi.fn(),
  uploadOriginal: vi.fn(),
  addOriginal: vi.fn(),
  add: vi.fn(),
  media: { pickMedia: vi.fn(), capture: vi.fn() },
  confirmAction: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("../gateway", () => ({ gateway: hoisted }));
vi.mock("./confirm", () => ({ confirmAction: hoisted.confirmAction }));
vi.mock("./toast", () => ({ toast: hoisted.toast }));

import { folders, foldersActor } from "../machines/folders-machine";
import { photoAddActor } from "../machines/photo-add-machine";
import { newAlbumKind } from "../machines/new-album-kind-machine";
import type { FullPhotoState } from "../machines/photo/full-photo-machine";
import { onlyOnPhone } from "../utils/holders";
import { leaveDetail } from "./album-menu";
import { photoTile } from "./gallery";
import { agreeToAddOriginals, albumKindLine, originalsLine, refusalLines } from "./originals";
import { addableAlbum, addFiles, startAdd } from "./photo-picker";
import { addableAlbums } from "./share-to-album";
import { startAlbum } from "./start-album";
import { viewerSlides } from "./viewer-slides";

const album = { role: "creator", members: 2, shareKey: "s", driveKey: "d", addedAt: 0 } as const;
const trip: FolderSummary = { ...album, id: "trip", name: "Trip", kind: "originals" };
const later: FolderSummary = { ...album, id: "later", name: "Later", kind: "newer" };
const early: FolderSummary = { ...album, id: "early", name: "Early", kind: "unread" };

const original: Photo = {
  id: "beach",
  url: "/full/beach",
  name: "beach.heic",
  mime: "image/heic",
  size: 5_000_000,
  addedAt: 0,
  member: { key: "ben", name: "Ben" },
  folderId: "trip",
  original: { v: 1, format: "heic", bytes: 5_000_000, hdr: "no" },
};

beforeEach(async () => {
  hoisted.folders.mockResolvedValue([
    null,
    {
      folders: [trip, later, early],
      archived: [],
      deleted: [],
      activeFolderId: "trip",
      asks: [],
      offers: [],
    },
  ]);
  folders.refresh();
  await foldersActor.settled();
});

afterEach(() => {
  newAlbumKind.forget();
  Reflect.deleteProperty(window, "BareShell");
  document.body.replaceChildren();
  localStorage.clear();
  vi.clearAllMocks();
});

function kindCards() {
  return [...document.querySelectorAll<HTMLInputElement>("[data-album-kinds] [type=radio]")];
}

/** The line that says what the kind does. */
function aboutOf(card: HTMLInputElement | undefined) {
  return document.getElementById(card?.getAttribute("aria-describedby") ?? "");
}

function createTrip() {
  const field = document.querySelector("input");
  if (field) field.value = "Trip";
  document.querySelector("form")?.dispatchEvent(new Event("submit", { cancelable: true }));
}

test("a new album holds originals, unless the person picks smaller copies", async () => {
  hoisted.createFolder.mockResolvedValue([null, { folder: trip }]);
  const first = startAlbum("Create", { mayHoldOriginals: true });
  expect(kindCards().map((card) => card.checked)).toEqual([true, false]);
  createTrip();
  await first;
  expect(hoisted.createFolder).toHaveBeenLastCalledWith("Trip", "originals");
  const second = startAlbum("Create", { mayHoldOriginals: true });
  kindCards()[1]?.click();
  expect(kindCards().map((card) => card.checked)).toEqual([false, true]);
  createTrip();
  await second;
  expect(hoisted.createFolder).toHaveBeenLastCalledWith("Trip");
  void startAlbum("Create", { mayHoldOriginals: true });
  expect(kindCards()[0]?.checked).toBe(true);
});

/** For each kind, whether its line is hidden. */
function hiddenLines() {
  return kindCards().map((card) => aboutOf(card)?.classList.contains("invisible"));
}

test("only the picked kind says what it does", () => {
  void startAlbum("Create", { mayHoldOriginals: true });
  expect(hiddenLines()).toEqual([false, true]);
  kindCards()[1]?.click();
  expect(hiddenLines()).toEqual([true, false]);
});

test("an album that could not be made is tried again with the kind that was picked", async () => {
  hoisted.createFolder.mockResolvedValueOnce([new Error("disk full"), null]);
  const first = startAlbum("Create", { mayHoldOriginals: true });
  kindCards()[1]?.click();
  createTrip();
  expect(await first).toBeNull();
  void startAlbum("Create", { mayHoldOriginals: true });
  expect(kindCards()[1]?.checked).toBe(true);
  document.querySelector<HTMLElement>("[data-dismiss]")?.click();
});

test("an album made for photos that are copies already is not asked about, and holds copies", async () => {
  hoisted.createFolder.mockResolvedValue([null, { folder: trip }]);
  const starting = startAlbum("Create");
  expect(kindCards()).toEqual([]);
  createTrip();
  await starting;
  expect(hoisted.createFolder).toHaveBeenLastCalledWith("Trip");
});

test("an album of a newer kind or not read yet takes no photos and says why", () => {
  expect(addableAlbum("later")).toBeNull();
  expect(addableAlbum("early")).toBeNull();
  const said = hoisted.toast.mock.calls.map(([text]) => String(text));
  expect(said[0]).toContain("Update Justus");
  expect(said[1]).toContain("hasn't arrived yet");
});

test("a phone says who gets the originals before it picks them, then adds the untouched file", async () => {
  Object.assign(window, { BareShell: true });
  hoisted.confirmAction.mockResolvedValueOnce(false);
  await startAdd("trip");
  expect(hoisted.media.pickMedia).not.toHaveBeenCalled();

  hoisted.confirmAction.mockResolvedValueOnce(true);
  hoisted.addOriginal.mockResolvedValue([null, { photo: original, wasHere: true }]);
  const picked = { kind: "photo", path: "/cache/a.heic", name: "beach.heic", untouched: true };
  hoisted.media.pickMedia.mockResolvedValue([null, { items: [picked], tooLarge: 2, noSpace: 1 }]);
  await startAdd("trip");
  await photoAddActor.settled();
  expect(hoisted.confirmAction.mock.calls[1][0].detail).toContain("now and later");
  expect(hoisted.media.pickMedia.mock.calls[0][0]).toMatchObject({ originals: true });
  expect(hoisted.addOriginal.mock.calls[0][0]).toMatchObject({
    path: "/cache/a.heic",
    folderId: "trip",
  });
  expect(hoisted.add).not.toHaveBeenCalled();
  const said = hoisted.toast.mock.calls.map(([text]) => String(text));
  expect(said[0]).toBe(
    "2 photos not added. They're over 100 MB. 1 photo not added. This phone is out of space",
  );
  expect(said.join()).toContain("already in Trip");
});

test("a yes to adding originals counts for later adds to that album, and a no does not", async () => {
  Object.assign(window, { BareShell: true });
  hoisted.media.pickMedia.mockResolvedValue([null, { items: [] }]);
  hoisted.confirmAction.mockResolvedValueOnce(false).mockResolvedValue(true);
  await startAdd("trip");
  await startAdd("trip");
  await startAdd("trip");
  expect(hoisted.confirmAction).toHaveBeenCalledTimes(2);
  expect(hoisted.media.pickMedia).toHaveBeenCalledTimes(2);
  expect(await agreeToAddOriginals("other")).toBe(true);
  expect(hoisted.confirmAction).toHaveBeenCalledTimes(3);
});

test("shared photos are offered albums of originals too, but none of a kind this phone cannot tell", () => {
  const home: FolderSummary = { ...album, id: "home", name: "Home" };
  expect(addableAlbums([trip, later, early, home])).toEqual([trip, home]);
});

test("the camera in the app adds nothing to an Originals album", async () => {
  Object.assign(window, { BareShell: true });
  await startAdd("trip", "camera");
  expect(hoisted.media.capture).not.toHaveBeenCalled();
});

test("a browser sends the file itself, and leaves out one over the limit", async () => {
  hoisted.uploadOriginal.mockResolvedValue([null, { photo: original }]);
  const file = new File(["bytes"], "a.jpg", { type: "image/jpeg" });
  const huge = new File(["bytes"], "b.jpg", { type: "image/jpeg" });
  Object.defineProperty(huge, "size", { value: 200_000_000 });
  addFiles("trip", { images: [file, huge], videos: [] });
  await photoAddActor.settled();
  expect(hoisted.uploadOriginal.mock.calls).toEqual([[file, "trip"]]);
  expect(hoisted.toast.mock.calls.map(([said]) => said)).toEqual([
    "1 photo not added. It's over 100 MB.",
    "Added to Trip",
  ]);
});

test("People says what an Originals album holds, and the album page keeps the room for photos", () => {
  const host = document.createElement("div");
  render(originalsLine(trip), host);
  expect(host.textContent).toContain("Photos are originals. Videos are smaller copies.");
  render(
    html`${albumKindLine(trip)}${originalsLine({})}${albumKindLine({ role: "creator" })}`,
    host,
  );
  expect(host.textContent?.trim()).toBe("");
});

test("only somebody who can add photos is told to update for it", () => {
  const host = document.createElement("div");
  render(albumKindLine(later), host);
  expect(host.textContent).toContain("Update Justus to add photos.");
  render(albumKindLine({ ...later, role: "reader" }), host);
  expect(host.textContent?.trim()).toBe("");
});

test("an original without a grid picture shows its name in the grid and is not loaded", () => {
  const host = document.createElement("div");
  render(photoTile(original, [original]), host);
  expect(host.querySelector("img")).toBeNull();
  expect(host.querySelector("[data-no-picture]")?.textContent).toContain("beach.heic");
});

test("somebody else's photo without a grid picture asks for a small one, over its name", () => {
  const host = document.createElement("div");
  const { original: _facts, ...old } = original;
  render(photoTile(old, [old]), host);
  expect(host.querySelector("img")?.getAttribute("src")).toBe("/full/beach?for=grid");
  expect(host.querySelector("[data-no-picture]")?.textContent).toContain("beach.heic");
  render(photoTile({ ...old, mine: true }, [old]), host);
  expect(host.querySelector("img")?.getAttribute("src")).toBe("/full/beach");
});

test.each([
  ["nobodyHasIt", "No phone with this photo"],
  ["cannotShow", "Couldn't show the full photo. Open it again."],
  ["cannotOpen", "Justus can't open"],
] satisfies [FullPhotoState, string][])("the viewer says it when a photo is %s", (now, text) => {
  const host = document.createElement("div");
  const fullPhoto = {
    drawn: () => {},
    failed: () => {},
    withState: (draw: (state: FullPhotoState) => unknown) => draw(now),
  };
  render(viewerSlides(original, { sequence: [original], player: undefined, fullPhoto }), host);
  expect(host.querySelector("[data-small-copy]")?.textContent).toContain(text);
});

test("a photo this phone never can show does not say to open it again", () => {
  const host = document.createElement("div");
  const photo: Photo = { ...original, originalState: "cannotShow" };
  const fullPhoto = {
    drawn: () => {},
    failed: () => {},
    withState: (draw: (state: FullPhotoState) => unknown) => draw("cannotShow"),
  };
  render(viewerSlides(photo, { sequence: [photo], player: undefined, fullPhoto }), host);
  const label = host.querySelector("[data-small-copy]")?.textContent;
  expect(label).toBe("Can't show the full photo here.");
});

test("an original that could not be shown is loaded again when it is opened again", () => {
  const host = document.createElement("div");
  const cake: Photo = { ...original, id: "cake", url: "/full/cake" };
  const sequence = [original, cake];
  function open(photo: Photo) {
    render(viewerSlides(photo, { sequence, player: undefined }), host);
    return host.querySelector("[data-open-photo]");
  }
  const failed = open(original);
  open(cake);
  // A new image element asks for the photo anew.
  const isNew = open(original) !== failed;
  const loaded = [...host.querySelectorAll("img")].map((image) => image.getAttribute("src"));
  expect({ isNew, loaded }).toEqual({ isNew: true, loaded: ["/full/beach"] });
});

test("a Viewer who leaves hears of originals that are on no other phone", () => {
  const detail = leaveDetail({
    role: "reader",
    adminName: "Ben",
    mine: [],
    people: [],
    shown: { lastCopies: 1 },
  });
  expect(detail).toContain("1 photo from others may be only on this phone");
});

test("a person who leaves hears that Justus could not check for last copies, and what to do", () => {
  const shown = { isUnchecked: true };
  const detail = leaveDetail({ role: "reader", adminName: "Ben", mine: [], people: [], shown });
  expect(detail).toContain("Justus couldn't check for them. Try again in a minute.");
});

const nobody = {
  others: [],
  quiet: [],
  unsure: [],
  waiting: [],
  previews: [],
  former: [],
  left: [],
};
const ben = { key: "ben", name: "Ben", connected: false };
const eva = { key: "eva", name: "Eva", connected: false, lastSeenAt: 1 };

function originalWith(holders: Partial<InAlbumHolders>): Photo {
  return {
    ...original,
    holders: { kind: "inAlbum", here: false, previewHere: false, ...nobody, ...holders },
  };
}

test.each([
  ["nobody else is in the album", {}],
  ["somebody else has its grid picture", { previews: [eva] }],
  ["somebody else's phone has not said what it has", { unsure: [eva] }],
  ["the other phone that has it was not seen for 30 days", { quiet: [eva] }],
] satisfies [string, Partial<InAlbumHolders>][])(
  "an original on one phone counts as only there when %s",
  (_when, holders) => {
    const alone = originalWith({ others: [ben], ...holders });
    expect(onlyOnPhone([alone], "ben")).toEqual([alone]);
  },
);

test("an original counts as only on a phone when the other one that has it was never seen", () => {
  const stranger = { key: "cy", name: "Cy", connected: false };
  const photo = originalWith({ quiet: [{ ...ben, lastSeenAt: 1 }], others: [stranger] });
  expect(onlyOnPhone([photo], "ben")).toEqual([photo]);
});

test("an original on two phones, on this one, or in an album of smaller copies is not counted", () => {
  const copyOnly = { ...originalWith({ others: [ben] }), original: undefined };
  const photos = [
    originalWith({ others: [ben, eva] }),
    originalWith({ others: [ben], here: true }),
    copyOnly,
  ];
  expect(onlyOnPhone(photos, "ben")).toEqual([]);
});

test("leaving tells of an own original that others have only the grid picture of", () => {
  const mine = originalWith({ here: true, previews: [ben] });
  const people = [{ ...ben, you: false, admin: true, connected: true }];
  const detail = leaveDetail({ role: "member", adminName: "Ben", mine: [mine], people });
  expect(detail).toContain("1 photo is on no other phone yet");
  expect(detail).toContain("Ben");
});

test("leaving tells of the last copies while the list of photos is read again", () => {
  const detail = leaveDetail({
    role: "member",
    adminName: "Ben",
    mine: undefined,
    people: [],
    shown: { lastCopies: 1 },
  });
  expect(detail).toContain("1 photo from others may be only on this phone");
});

test("a phone that takes no photos until Justus was reopened says so once, in any album", () => {
  const code = "justus.photos/store-locked";
  expect(refusalLines([{ code }, { code }])).toEqual([
    "Close Justus and open it again to add or clear photos.",
  ]);
});

test("a refused original says why, once for each reason", () => {
  const codes = [
    "original-no-space",
    "original-not-a-photo",
    "original-no-space",
    "original-failed",
  ];
  const failed = codes.map((code) => ({ code: `justus.photos/${code}` }));
  expect(refusalLines([...failed, {}])).toEqual([
    "2 photos not added. This phone is out of space.",
    "1 file not added. Justus can't open it.",
  ]);
});

test("the choice and the question before the first add both name the metadata, and the question says that everybody gets it", async () => {
  const everybodyGets = /^Everyone .*gets the originals/;
  const metadata = /metadata, such as location/;
  const canSave = /save|share/;
  void startAlbum("Create", { mayHoldOriginals: true });
  const [originals, copies] = kindCards().map(aboutOf);
  expect(copies?.textContent).not.toMatch(metadata);
  expect(originals?.textContent).toMatch(metadata);
  expect(originals?.textContent).not.toMatch(canSave);
  hoisted.confirmAction.mockResolvedValueOnce(false);
  await agreeToAddOriginals("trip");
  const { detail } = hoisted.confirmAction.mock.calls[0][0];
  expect(detail).toMatch(everybodyGets);
  expect(detail).toMatch(metadata);
  expect(detail).not.toMatch(canSave);
});

test("an original that nothing can open is added, and the person is told", async () => {
  const unopened = { ...original, id: "raw", originalState: "cannotOpen" };
  hoisted.uploadOriginal.mockResolvedValue([null, { photo: unopened }]);
  addFiles("trip", { images: [new File(["x"], "raw.jpg", { type: "image/jpeg" })], videos: [] });
  await photoAddActor.settled();
  const said = hoisted.toast.mock.calls.map(([text]) => String(text));
  expect(said).toContain("1 photo added, but Justus can't open it.");
});
