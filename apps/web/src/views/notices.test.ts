// @vitest-environment happy-dom
import type { FolderSummary } from "@justus/core";
import { describe, expect, it, vi } from "vite-plus/test";
import { copy } from "../copy/copy";
import { render } from "lit-html";
import { folders } from "../machines/folders-machine";
import {
  albumNoticeText,
  deletedNoticeText,
  joinedText,
  noHelperNotice,
  photosLeftOutText,
  peersBehindLine,
  updateBanner,
  updateLines,
  updateStoreUrl,
} from "./notices";

describe("updateBanner", () => {
  const url = "https://play.google.com/store/apps/details?id=no.cankode.justus";
  const lines = ["Update Justus to see new photos"];

  it("shows an Update Justus link to the store when given a URL", () => {
    const div = document.createElement("div");
    render(updateBanner(lines, url), div);
    const links = div.querySelectorAll("a");
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute("href")).toBe(url);
    expect(links[0]?.textContent?.trim()).toBe("Update Justus");
    expect(links[0]?.getAttribute("target")).toBeNull();
  });

  it("shows no link without a URL", () => {
    const div = document.createElement("div");
    render(updateBanner(lines), div);
    expect(div.querySelectorAll("a")).toHaveLength(0);
    expect(div.textContent).toContain("Update Justus to see new photos");
  });
});

describe("noHelperNotice", () => {
  const plain = { id: "f1", name: "Trip", role: "creator" } as FolderSummary;

  it("is there once for all albums, until the Admin wants no computer", () => {
    expect(noHelperNotice([plain], false)).toBeNull();
    const choose = vi.spyOn(folders, "chooseComputer").mockImplementation(() => {});
    const told: FolderSummary = { ...plain, hasNoHelper: true };
    const div = document.createElement("div");
    render(noHelperNotice([plain, told, { ...told, id: "f2" }], false), div);
    expect(div.querySelectorAll("[role=status]")).toHaveLength(1);
    expect(div.textContent).toContain("No computer takes join requests while your phone is off.");
    div.querySelector("button")?.click();
    expect(choose).toHaveBeenCalledWith({ identity: null, name: "Trip" });
    choose.mockRestore();
  });
});

describe("updateStoreUrl", () => {
  const url = "https://apps.apple.com/app/id6849627255";

  it("passes the URL when this phone must update", () => {
    expect(updateStoreUrl({ updateNeeded: true }, url)).toBe(url);
  });

  it("drops the URL when this phone does not need to update", () => {
    expect(updateStoreUrl({ updateNeeded: false }, url)).toBeUndefined();
  });

  it("drops the URL when there is no status", () => {
    expect(updateStoreUrl(null, url)).toBeUndefined();
  });
});

describe("deletedNoticeText", () => {
  it("names the Admin and the album", () => {
    expect(deletedNoticeText({ id: "f", name: "Hytta 2025", adminName: "Nils" })).toBe(
      "Nils deleted “Hytta 2025”. Its photos and videos were removed from this phone.",
    );
  });

  it("falls back to the Admin when the name is unknown", () => {
    expect(deletedNoticeText({ id: "f", name: "Hytta", adminName: "" })).toBe(
      "The Admin deleted “Hytta”. Its photos and videos were removed from this phone.",
    );
  });
});

describe("a deleted album other phones still have", () => {
  const line = (stillToDrop: string[]) =>
    deletedNoticeText({ id: "f", name: "Summer", adminName: "Ada", stillToDrop });

  it("names one and two phones", () => {
    expect(line(["Ben"])).toBe(
      "Ben's phone still has the deleted album “Summer”. It deletes it when it connects.",
    );
    expect(line(["Ben", "Cy"])).toBe(
      "Ben's and Cy's phones still have the deleted album “Summer”. They delete it when they connect.",
    );
  });

  it("says Unknown device for a phone with no name", () => {
    expect(line([""])).toContain("Unknown device's phone still has");
  });
});

describe("albumNoticeText", () => {
  it("is empty without a notice", () => {
    expect(albumNoticeText(undefined, "Trip")).toBeNull();
  });
});

describe("updateLines", () => {
  it("is empty when everyone matches", () => {
    expect(updateLines(null)).toEqual([]);
    expect(updateLines({ updateNeeded: false })).toEqual([]);
  });

  it("says when this phone must update", () => {
    expect(updateLines({ updateNeeded: true })).toEqual(["Update Justus to see new photos"]);
  });
});

describe("peersBehindLine", () => {
  it("is nothing when nobody is behind", () => {
    expect(peersBehindLine(null)).toBeNull();
    expect(peersBehindLine({ peersBehind: [] })).toBeNull();
  });

  it.each([
    [["Nils"], "No new photos to or from Nils until Justus is updated there."],
    [["Nils", "Ida"], "No new photos to or from Nils and Ida until Justus is updated there."],
  ])("says what stops and what to do, in one line for %j", (peersBehind, says) => {
    const div = document.createElement("div");
    render(peersBehindLine({ peersBehind }), div);
    const lines = [...div.querySelectorAll('[role="status"]')].map((line) =>
      line.textContent?.trim(),
    );
    expect(lines).toEqual([says]);
  });
});

describe("albumNoticeText old version", () => {
  it("says it can only be looked at, and what to do", () => {
    expect(albumNoticeText({ kind: "oldVersion" }, "Trip")).toBe(
      "This album is from an old version of Justus, so you can only look at it. To add photos, start a new album.",
    );
  });
});

describe("albumNoticeText removed", () => {
  it("names the album", () => {
    expect(albumNoticeText({ kind: "removed" }, "Trip")).toBe("You're no longer in Trip.");
  });
});

describe("joinedText", () => {
  it("says the person is now in the album", () => {
    expect(joinedText("Summer")).toBe("You're now in “Summer”.");
  });
});

describe("photosLeftOutText", () => {
  it.each([
    [["a.jpg"], "a.jpg isn't in this album any more. No connected phone has it."],
    [
      ["a.jpg", "b.jpg"],
      "a.jpg and b.jpg aren't in this album any more. No connected phone has them.",
    ],
    [
      ["a.jpg", "b.jpg", "c.jpg", "d.jpg", "e.jpg"],
      "a.jpg, b.jpg, c.jpg and 2 more aren't in this album any more. No connected phone has them.",
    ],
  ])("names %j", (names, text) => {
    expect(photosLeftOutText(names)).toBe(text);
  });
});

it("what was saved was damaged: a line says so, also when a phone runs another version", () => {
  const status = { updateNeeded: true };
  expect(updateLines({ ...status, savedDamage: "restored" })).toEqual([
    copy("notices.saved_data_restored"),
    copy("notices.update_justus_to_keep_syncing"),
  ]);
  expect(updateLines({ ...status, updateNeeded: false, savedDamage: "lost" })).toEqual([
    copy("notices.saved_data_lost"),
  ]);
});
