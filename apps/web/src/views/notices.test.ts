// @vitest-environment happy-dom
import type { FolderSummary } from "@justus/core";
import { describe, expect, it, vi } from "vite-plus/test";
import { copy } from "../copy/copy";
import { render } from "lit-html";
import { folders } from "../machines/folders-machine";
import {
  adminChangedText,
  albumNoticeText,
  deletedNoticeText,
  joinedText,
  noHelperNotice,
  photosLeftOutText,
  updateBanner,
  updateLines,
  updateStoreUrl,
  youLeftText,
} from "./notices";

describe("updateBanner", () => {
  const url = "https://play.google.com/store/apps/details?id=no.cankode.justus";
  const lines = ["Update Justus to see new photos and videos"];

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
    expect(div.textContent).toContain("Update Justus to see new photos and videos");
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
    expect(updateStoreUrl({ updateNeeded: true, peersBehind: [] }, url)).toBe(url);
  });

  it("drops the URL when this phone does not need to update", () => {
    expect(updateStoreUrl({ updateNeeded: false, peersBehind: [] }, url)).toBeUndefined();
  });

  it("drops the URL when there is no status", () => {
    expect(updateStoreUrl(null, url)).toBeUndefined();
  });

  it("drops the URL when only peers are behind", () => {
    expect(updateStoreUrl({ updateNeeded: false, peersBehind: ["Nils"] }, url)).toBeUndefined();
  });
});

describe("deletedNoticeText", () => {
  it("names the Admin and the album", () => {
    expect(deletedNoticeText({ id: "f", name: "Hytta 2025", adminName: "Nils" })).toBe(
      "Nils deleted “Hytta 2025”. The album and its photos and videos were removed from this phone.",
    );
  });

  it("falls back to the Admin when the name is unknown", () => {
    expect(deletedNoticeText({ id: "f", name: "Hytta", adminName: "" })).toBe(
      "The Admin deleted “Hytta”. The album and its photos and videos were removed from this phone.",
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
  it("tells the Admin to invite again", () => {
    expect(albumNoticeText({ kind: "newKey" }, "Trip")).toBe(
      "Old invite links stopped working. Invite people again.",
    );
  });

  it("tells a member who to ask", () => {
    expect(albumNoticeText({ kind: "moved", ownerName: "Nils" }, "Trip")).toBe(
      "This album moved. Ask Nils for a new invite link.",
    );
    expect(albumNoticeText({ kind: "moved" }, "Trip")).toBe(
      "This album moved. Ask the Admin for a new invite link.",
    );
  });

  it("tells the new Admin who handed the album over", () => {
    expect(albumNoticeText({ kind: "madeAdmin", fromName: "Ada" }, "Summer")).toBe(
      "Ada handed Summer to you. You're the Admin now: you accept new people.",
    );
  });

  it("names the Admin generically when the old Admin's name is empty", () => {
    expect(albumNoticeText({ kind: "madeAdmin", fromName: "" }, "Summer")).toBe(
      "The Admin handed Summer to you. You're the Admin now: you accept new people.",
    );
  });

  it("is empty without a notice", () => {
    expect(albumNoticeText(undefined, "Trip")).toBeNull();
  });
});

describe("updateLines", () => {
  it("is empty when everyone matches", () => {
    expect(updateLines(null)).toEqual([]);
    expect(updateLines({ updateNeeded: false, peersBehind: [] })).toEqual([]);
  });

  it("says who must update", () => {
    expect(updateLines({ updateNeeded: true, peersBehind: ["Nils", "Ida"] })).toEqual([
      "Update Justus to see new photos and videos",
      "Nils needs to update Justus",
      "Ida needs to update Justus",
    ]);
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

describe("youLeftText", () => {
  it("says the person left the album", () => {
    expect(youLeftText("Summer")).toBe("You left “Summer”.");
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

describe("adminChangedText", () => {
  it("names who handed the album to whom", () => {
    expect(adminChangedText({ fromName: "Ada", toName: "Ben" }, "Summer")).toBe(
      "Ada handed “Summer” to Ben. Ben is the Admin now and accepts new people.",
    );
  });

  it("says The Admin for a name this phone does not know", () => {
    expect(adminChangedText({ fromName: "", toName: "Ben" }, "Summer")).toBe(
      "The Admin handed “Summer” to Ben. Ben is the Admin now and accepts new people.",
    );
    expect(adminChangedText({ fromName: "Ada", toName: "" }, "Summer")).toBe(
      "Ada handed “Summer” to The Admin. The Admin is the Admin now and accepts new people.",
    );
  });
});

it("what was saved was damaged: a line says so, also when a phone runs another version", () => {
  const status = { updateNeeded: true, peersBehind: [] };
  expect(updateLines({ ...status, savedDamage: "restored" })).toEqual([
    copy("notices.saved_data_restored"),
    copy("notices.update_justus_to_keep_syncing"),
  ]);
  expect(updateLines({ ...status, updateNeeded: false, savedDamage: "lost" })).toEqual([
    copy("notices.saved_data_lost"),
  ]);
});
