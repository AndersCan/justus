// @vitest-environment happy-dom
import type {
  ComputersSummary,
  FolderSummary,
  OwnComputer,
  Photo,
  PhotoHolders,
} from "@justus/core";
import { render } from "lit-html";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { ownComputers } from "../../machines/own-computer/own-computers";
import { pathFor } from "../../machines/router-machine";
import { albumBackupLine } from "./album-on-computers";

/** What lit-html leaves in a container for `nothing`: a marker comment. */
const NOTHING = "<!---->";

const ALBUM: FolderSummary = {
  id: "garden",
  name: "Garden",
  role: "creator",
  shareKey: "5a".repeat(32),
  driveKey: "6b".repeat(32),
  members: 1,
  addedAt: 1,
};

const ONLY_YOURS: PhotoHolders = {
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
};

const BEN_HAS_IT: PhotoHolders = {
  ...ONLY_YOURS,
  others: [{ key: "ben", name: "Ben", connected: true }],
};

interface PhotoInOptions {
  holders: PhotoHolders | undefined;
}

function photoIn(folderId: string, options: PhotoInOptions): Photo {
  return {
    id: `photo-${folderId}`,
    url: "http://127.0.0.1/photo.jpg",
    name: "photo.jpg",
    mime: "image/jpeg",
    size: 1,
    addedAt: 1,
    folderId,
    mine: true,
    driveVersion: 1,
    member: { key: "anders", name: "Anders" },
    holders: options.holders,
  };
}

interface ComputerWithOptions {
  identity?: string;
  name?: string;
  isOnline?: boolean;
  albums: OwnComputer["albums"];
}

function computerWith(options: ComputerWithOptions): OwnComputer {
  return {
    identity: options.identity ?? "0c".repeat(32),
    name: options.name ?? "Home Mac",
    isOnline: options.isOnline ?? true,
    saves: { photosLeft: 0, albumsLeft: 0 },
    albums: options.albums,
  };
}

const HAS_ALBUM = computerWith({
  albums: [{ id: "garden", photosLeft: 0, readTo: 1, isNow: true }],
});

interface PhoneSummaryOptions {
  computers?: OwnComputer[];
  isComputer?: boolean;
}

function phoneSummary(options: PhoneSummaryOptions = {}): ComputersSummary {
  return { isComputer: options.isComputer ?? false, computers: options.computers ?? [] };
}

interface LineOptions {
  album?: FolderSummary;
  summary: ComputersSummary | undefined;
  photos: Photo[];
}

function lineFor(options: LineOptions): HTMLDivElement {
  const container = document.createElement("div");
  const { album = ALBUM } = options;
  render(albumBackupLine(album, options), container);
  return container;
}

interface LineShape {
  text: string;
  isTicked: boolean;
}

function requireButton(container: Element): HTMLButtonElement {
  const found = container.querySelector("button[data-album-computer]");
  if (!(found instanceof HTMLButtonElement)) throw new Error("no album button");
  return found;
}

function requireLink(container: Element): HTMLAnchorElement {
  const found = container.querySelector("a[data-only-on-phone]");
  if (!(found instanceof HTMLAnchorElement)) throw new Error("no phone link");
  return found;
}

function lineShape(element: Element): LineShape {
  return {
    text: element.textContent?.replace("›", "").trim() ?? "",
    isTicked: element.querySelector(".text-ok-fg svg") !== null,
  };
}

const realOpen = ownComputers.open;

afterEach(() => {
  ownComputers.open = realOpen;
});

describe("only on your phone", () => {
  test("is not said while the summary is not known", () => {
    const photos = [photoIn("garden", { holders: ONLY_YOURS })];
    expect(lineFor({ summary: undefined, photos }).querySelector("a")).toBeNull();
  });

  test("is not said on a computer", () => {
    const photos = [photoIn("garden", { holders: ONLY_YOURS })];
    const summary = phoneSummary({ isComputer: true });
    expect(lineFor({ summary, photos }).querySelector("a")).toBeNull();
  });

  test("is not said when the phone lists a computer", () => {
    const photos = [photoIn("garden", { holders: ONLY_YOURS })];
    const summary = phoneSummary({ computers: [HAS_ALBUM] });
    expect(lineFor({ summary, photos }).querySelector("a")).toBeNull();
  });

  test("is not said when the album has more than one member", () => {
    const photos = [photoIn("garden", { holders: ONLY_YOURS })];
    const album = { ...ALBUM, members: 2 };
    expect(lineFor({ album, summary: phoneSummary(), photos }).querySelector("a")).toBeNull();
  });

  test("is not said when the album has no photo", () => {
    const photos = [photoIn("other", { holders: ONLY_YOURS })];
    expect(lineFor({ summary: phoneSummary(), photos }).querySelector("a")).toBeNull();
  });

  test("is not said when a photo of the album has no holders", () => {
    const photos = [photoIn("garden", { holders: undefined })];
    expect(lineFor({ summary: phoneSummary(), photos }).querySelector("a")).toBeNull();
  });

  test("is not said when another person holds a photo of the album", () => {
    const photos = [photoIn("garden", { holders: BEN_HAS_IT })];
    expect(lineFor({ summary: phoneSummary(), photos }).querySelector("a")).toBeNull();
  });
});

describe("albumBackupLine", () => {
  test("is nothing when no photo is in the album", () => {
    const summary = phoneSummary({ computers: [HAS_ALBUM] });
    expect(lineFor({ summary, photos: [] }).innerHTML).toBe(NOTHING);
  });

  test("shows a button with the check icon for a computer that has everything", () => {
    const summary = phoneSummary({ computers: [HAS_ALBUM] });
    const photos = [photoIn("garden", { holders: ONLY_YOURS })];
    const button = requireButton(lineFor({ summary, photos }));
    expect(lineShape(button)).toEqual({
      text: "Home Mac has this album",
      isTicked: true,
    });
  });

  test("names the originals a computer does not keep", () => {
    const computer = computerWith({
      albums: [{ id: "garden", photosLeft: 0, readTo: 1, isNow: true, notKept: 2 }],
    });
    const summary = phoneSummary({ computers: [computer] });
    const photos = [photoIn("garden", { holders: ONLY_YOURS })];
    const button = requireButton(lineFor({ summary, photos }));
    expect(lineShape(button)).toEqual({
      text: "Home Mac has this album except 2 originals",
      isTicked: false,
    });
  });

  test("says the album is not saved to a computer that has it switched off", () => {
    const off = computerWith({ albums: [{ id: "garden", isOff: true }] });
    const summary = phoneSummary({ computers: [off] });
    const photos = [photoIn("garden", { holders: ONLY_YOURS })];
    const button = requireButton(lineFor({ summary, photos }));
    expect(lineShape(button)).toEqual({
      text: "Saving to Home Mac is off",
      isTicked: false,
    });
  });

  test("calls ownComputers.open with the computer's identity when tapped", () => {
    const opened: string[] = [];
    ownComputers.open = (identity: string) => {
      opened.push(identity);
    };
    const summary = phoneSummary({ computers: [HAS_ALBUM] });
    const photos = [photoIn("garden", { holders: ONLY_YOURS })];
    requireButton(lineFor({ summary, photos })).click();
    expect(opened).toEqual([HAS_ALBUM.identity]);
  });

  test("keeps the place of the line while a connected computer has not counted for long", () => {
    const telling = computerWith({ albums: [{ id: "garden", photosLeft: 0 }] });
    const photos = [photoIn("garden", { holders: ONLY_YOURS })];
    const line = lineFor({ summary: phoneSummary({ computers: [telling] }), photos });
    expect({ text: line.textContent?.trim(), places: line.querySelectorAll("div").length }).toEqual(
      {
        text: "",
        places: 1,
      },
    );
  });

  test("skips a computer that said nothing about the album and shows the next", () => {
    const unread = computerWith({
      identity: "1c".repeat(32),
      name: "Office",
      albums: [{ id: "garden" }],
    });
    const left = computerWith({
      identity: "2c".repeat(32),
      name: "Laptop",
      albums: [{ id: "garden", photosLeft: 3, readTo: 1, isNow: true }],
    });
    const summary = phoneSummary({ computers: [unread, left] });
    const photos = [photoIn("garden", { holders: ONLY_YOURS })];
    const button = requireButton(lineFor({ summary, photos }));
    expect(lineShape(button).text).toBe("3 photos left to save to Laptop");
  });

  test("shows the phone link when only this phone has the album", () => {
    const photos = [photoIn("garden", { holders: ONLY_YOURS })];
    const link = requireLink(lineFor({ summary: phoneSummary(), photos }));
    expect(link.textContent?.replace("›", "").trim()).toBe("Only on your phone");
    expect(link.getAttribute("href")).toBe(pathFor("computers"));
  });

  test("is nothing when no computer has a line and this phone is not the only holder", () => {
    const photos = [photoIn("garden", { holders: BEN_HAS_IT })];
    expect(lineFor({ summary: phoneSummary(), photos }).innerHTML).toBe(NOTHING);
  });

  test.each([{ isOnline: true }, { isOnline: false }])(
    "asks to update a computer that is too old to say what it has, and opens nothing: $isOnline",
    ({ isOnline }) => {
      const albums = [{ id: "garden", photosLeft: 0, isOld: true as const, isNow: true as const }];
      const summary = phoneSummary({ computers: [computerWith({ isOnline, albums })] });
      const photos = [photoIn("garden", { holders: ONLY_YOURS })];
      const line = lineFor({ summary, photos });
      expect({ ...lineShape(line), buttons: line.querySelectorAll("button").length }).toEqual({
        text: "Update Justus on Home Mac to see what it has",
        isTicked: false,
        buttons: 0,
      });
    },
  );

  test("shows no line for a computer that is off and has a count from before this start", () => {
    const off = computerWith({ isOnline: false, albums: [{ id: "garden", photosLeft: 0 }] });
    const photos = [photoIn("garden", { holders: ONLY_YOURS })];
    const line = lineFor({ summary: phoneSummary({ computers: [off] }), photos });
    expect(line.innerHTML).toBe(NOTHING);
  });
});
