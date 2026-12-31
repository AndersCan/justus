// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vite-plus/test";
import { render } from "lit-html";
import type { Photo, PhotoHolders } from "@justus/core";
import { downloadProgress } from "../machines/download-progress-machine";
import { detailsSheet, notHereYet } from "./photo-holders";
import { memberColor } from "../utils/palette";

const m = (name: string) => ({ key: name, name, connected: true });
const w = (name: string, connected = true) => ({ key: name, name, connected });
function photo(holders: PhotoHolders | undefined): Photo {
  return {
    id: "a",
    url: "blob:a",
    name: "a",
    mime: "image/jpeg",
    size: 1,
    addedAt: 0,
    member: m("M"),
    holders,
  };
}
const h = (p: Partial<PhotoHolders>): PhotoHolders => ({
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
  ...p,
});
const nobody = { yourName: "", friends: {} };
const removedBen = { yourName: "Ben", friends: {} };
const draw = (t: unknown) => {
  const el = document.createElement("div");
  render(t as never, el);
  return el;
};

const video = {
  codec: "h264",
  durationMs: 42_000,
  width: 720,
  height: 1280,
  quality: "default" as const,
};

describe("what the bar says", () => {
  const bar = (p: Photo) => draw(notHereYet(p, 0)).textContent?.trim();
  it("says where a video is while it is not on this phone", () => {
    const away = { ...photo(h({ here: false, others: [m("Ada")] })), video };
    expect(bar(away)).toBe("On Ada's phone. Downloads to yours when you play it.");
  });
  it("says how far it is while it comes, not that playing brings it", () => {
    const coming = { ...photo(h({ here: false, others: [m("Ada")] })), video };
    downloadProgress.seen({
      folderId: coming.folderId ?? "",
      photoId: coming.id,
      bytesHere: 71,
      bytes: 100,
      next: [],
    });
    expect(bar({ ...coming, folderId: coming.folderId ?? "" })).toBe("Downloading, 71%");
  });
  it("says nothing of a photo: the label over the picture does", () => {
    expect(bar(photo(h({ here: false, others: [m("Ada")] })))).toBe("");
  });
  it("says nothing once it is here, when you added it, or when nobody has told", () => {
    const mine = { ...photo(h({ here: false })), mine: true, video };
    const here = { ...photo(h({})), video };
    const unknown = { ...photo(undefined), video };
    expect([here, mine, unknown].map(bar)).toEqual(["", "", ""]);
  });
});

describe("the note over the lists", () => {
  const line = (p: Photo) =>
    draw(detailsSheet(p, nobody, 0)).querySelector(".justus-holders-text")?.textContent;
  it("says nothing the lists say", () => {
    expect(line(photo(h({ waiting: [w("Nils")] })))).toBeUndefined();
    expect(line(photo(h({ here: false, others: [m("Ada")], former: ["Ola"] })))).toBeUndefined();
  });
  it("says how the others get a video only this phone has", () => {
    const mine = { ...photo(h({ waiting: [w("Nils")] })), video };
    expect(line(mine)).toBe("Only on your phone until someone else plays all of it.");
  });
  it("says it can't tell, and lists nobody", () => {
    expect(line(photo(undefined))).toContain("Can't tell who has this photo yet");
    expect(line({ ...photo(undefined), video })).toContain("Can't tell who has this video yet");
    expect(draw(detailsSheet(photo(undefined), nobody)).querySelectorAll("li")).toHaveLength(0);
  });
  it("leaves out 'only on your phone' while a small copy is listed", () => {
    expect(line(photo(h({ previews: [m("Ben")] })))).toBeUndefined();
  });
  it("keeps 'only on your phone' when you are alone", () => {
    expect(line(photo(h({})))).toBe("Only on your phone");
  });
  it("is a new element when the text changes, so its fade plays again", () => {
    const el = document.createElement("div");
    render(detailsSheet(photo(h({})), nobody, 0), el);
    const before = el.querySelector(".justus-holders-text");
    render(detailsSheet(photo(undefined), nobody, 0), el);
    const after = el.querySelector(".justus-holders-text");
    expect(after).not.toBeNull();
    expect(after).not.toBe(before);
  });
});

describe("the facts in the sheet", () => {
  const text = (p: Photo, who = {}) =>
    draw(detailsSheet(p, { ...nobody, ...who })).textContent?.replace(/\s+/g, " ") ?? "";
  it("say the date taken and the size, for a photo and a video alike", () => {
    const takenAt = "2026-07-04T12:00:00";
    for (const p of [photo(h({})), { ...photo(h({})), video }]) {
      expect(text({ ...p, takenAt, size: 2_400_000 })).toContain("Taken July 4, 2026 Size: 2.4 MB");
    }
  });
  it("leave out a date nobody knows, and name high quality", () => {
    const high = { ...photo(h({})), video: { ...video, quality: "high" as const } };
    expect(text(high)).not.toContain("Taken");
    expect(text(high)).toContain("Size: 0.1 MB, high quality");
  });
  it("say who can delete it only to a phone that can't", () => {
    expect(text(photo(h({})), { noDelete: "viewer" })).toContain("You can only look");
    expect(text(photo(h({})), { noDelete: "adder_admin" })).toContain("the Admin can delete it");
    expect(text(photo(h({})))).not.toContain("delete");
  });
});

describe("detailsSheet", () => {
  it("lists You first and leaves out empty sections", () => {
    const el = draw(detailsSheet(photo(h({ others: [m("Nils")] })), nobody));
    const names = [...el.querySelectorAll("li .text-fg")].map((n) => n.textContent);
    expect(names).toEqual(["You", "Nils"]);
    expect(el.textContent).not.toContain("Hasn't said yet");
    expect(el.textContent).not.toContain("Doesn't have the full photo");
    expect(el.textContent).not.toContain("No longer in this album");
    expect(el.textContent).not.toContain("Arriving…");
  });
  it("shows the unsure and former sections when they have rows", () => {
    const el = draw(
      detailsSheet(
        photo(h({ here: false, others: [m("Ada")], unsure: [m("Jo")], former: ["Ola"] })),
        nobody,
      ),
    );
    expect(el.textContent).toContain("Hasn't said yet");
    expect(el.textContent).toContain("No longer in this album");
    expect(el.textContent).toContain("Arriving…");
    expect(el.querySelector("dialog")?.getAttribute("aria-label")).toBe("Details");
  });
});

describe("detailsSheet arriving when holders are off", () => {
  function arrivingShown(holders: PhotoHolders) {
    const text = draw(detailsSheet(photo(holders), nobody, 0)).textContent ?? "";
    return text.includes("Arriving…");
  }
  it("does not say Arriving when the only holder is off", () => {
    expect(arrivingShown(h({ here: false, others: [w("Ada", false)] }))).toBe(false);
  });
  it("does not say Arriving when the only holder is quiet, off for 3 days or more", () => {
    const quiet = [{ ...w("Ben", false), lastSeenAt: 0 }];
    expect(arrivingShown(h({ here: false, quiet }))).toBe(false);
  });
  it("still says Arriving when one holder is off and another is on", () => {
    expect(arrivingShown(h({ here: false, others: [w("Ada", false), m("Ben")] }))).toBe(true);
  });
  it("still says Arriving when the holder is on", () => {
    expect(arrivingShown(h({ here: false, others: [m("Ada")] }))).toBe(true);
  });
});

describe("a removed phone's sheet", () => {
  const removed = { kind: "removed", here: true } as never;
  const note = (el: HTMLElement) =>
    el.querySelector('[data-copy-id^="photo_holders.removed_"]')?.textContent?.trim();
  it.each([
    { what: "its own photo", mine: true },
    { what: "someone else's photo", mine: false },
  ])("on $what says that the list shows only this phone, and blames nobody", ({ mine }) => {
    const el = draw(detailsSheet({ ...photo(removed), mine }, removedBen));
    expect(note(el)).toBe("This list shows only your phone now.");
    expect([...el.querySelectorAll("li .text-fg")].map((n) => n.textContent)).toEqual(["You"]);
  });
  it("leaves the note out on a phone still in the album", () => {
    const el = draw(detailsSheet({ ...photo(h({})), mine: true }, removedBen));
    expect(note(el)).toBeUndefined();
  });
});

describe("detailsSheet dismiss", () => {
  it("Escape and a tap outside press Close", () => {
    const el = draw(detailsSheet(photo(h({})), nobody));
    document.body.append(el);
    const close = el.querySelector<HTMLButtonElement>("button[data-dismiss]")!;
    const pressed = vi.fn();
    close.addEventListener("click", pressed);
    const dialog = el.querySelector("dialog")!;
    dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
    expect(pressed).toHaveBeenCalledTimes(1);
    dialog.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    dialog.click();
    expect(pressed).toHaveBeenCalledTimes(2);
    el.remove();
  });
});

describe("detailsSheet leavers", () => {
  it("says a leaver's phone deleted its copy", () => {
    const text = draw(detailsSheet(photo(h({ left: ["Cleo"] })), nobody)).textContent ?? "";
    expect(text).toContain("No longer in this album");
    expect(text).toContain("Cleo");
    expect(text).toContain("Their phone deleted its copy.");
    expect(text).not.toContain("Left.");
    expect(text).not.toContain("Has the full photo from before");
  });
  it("lists removed people before leavers, each with its own text", () => {
    const text =
      draw(detailsSheet(photo(h({ former: ["Maya"], left: ["Cleo"] })), nobody)).textContent ?? "";
    expect(text.indexOf("Maya")).toBeLessThan(text.indexOf("Cleo"));
    expect(text).toContain("Has the full photo from before they were removed.");
    expect(text).toContain("Their phone deleted its copy.");
    expect(text).not.toContain("Left.");
  });
});

describe("detailsSheet waiting", () => {
  function details(shown: Photo) {
    const rows = draw(detailsSheet(shown, nobody, 0)).querySelectorAll("li .text-xs");
    return [...rows].map((detail) => detail.textContent);
  }
  it("says whose phone the photo is on its way to, and whose is not connected", () => {
    const waiting = [w("Ben"), w("Cy", false)];
    expect(details(photo(h({ waiting })))).toEqual(["On its way", "Not connected"]);
  });
  it("says neither for a video, which comes when they play it, nor while this phone waits too", () => {
    const waiting = [w("Ben"), w("Cy", false)];
    expect(details({ ...photo(h({ waiting })), video })).toEqual([]);
    expect(details(photo(h({ here: false, waiting })))).toEqual([]);
  });
  it("says Arriving… beside You only while a phone that has the photo is connected", () => {
    expect(details(photo(h({ here: false, others: [m("Ada")] })))).toEqual(["Arriving…"]);
    expect(details(photo(h({ here: false, others: [{ ...m("Ada"), connected: false }] })))).toEqual(
      [],
    );
    expect(details(photo(h({ here: false, others: [] })))).toEqual([]);
  });
  it("does not say this phone gets a photo it cannot show, only that somebody else's can", () => {
    function smallLines(waiting: ReturnType<typeof w>[]) {
      const away = photo(h({ here: false, others: [m("Ada")], waiting }));
      const sheet = draw(detailsSheet({ ...away, originalState: "cannotShow" }, nobody));
      const lines = sheet.querySelectorAll("li .min-w-0, p.text-xs");
      return [...lines].map((line) => line.textContent?.replace(/\s+/g, " ").trim());
    }
    expect(smallLines([])).toEqual(["Ada", "You"]);
    expect(smallLines([w("Cy")])).toEqual(["Ada", "Can still get it from Ada", "You", "Cy"]);
  });
  it("names the phones a waiting friend gets the photo from, above Hasn't said yet", () => {
    const el = draw(detailsSheet(photo(h({ waiting: [w("Maya")], unsure: [m("Jo")] })), nobody));
    const text = el.textContent ?? "";
    expect(text).toContain("Maya");
    expect(text).toContain("Doesn't have the full photo");
    expect(text.indexOf("Can still get it from you")).toBeGreaterThan(-1);
    expect(text.indexOf("Can still get it from you")).toBeLessThan(text.indexOf("Hasn't said yet"));
  });
  it("on a waiting phone, lists the holders and moves You under the heading", () => {
    const el = draw(detailsSheet(photo(h({ here: false, others: [m("Ada"), m("Ben")] })), nobody));
    const headings = [...el.querySelectorAll("h4")].map((x) => x.textContent?.trim());
    expect(headings).toEqual(["Has the full photo", "Doesn't have the full photo"]);
    const note = el.querySelector("p.text-xs");
    expect(note?.textContent?.trim()).toBe("Can still get it from Ada and Ben");
    const lists = el.querySelectorAll("ul");
    expect([...lists[0].querySelectorAll(".text-fg")].map((n) => n.textContent)).toEqual([
      "Ada",
      "Ben",
    ]);
    expect(lists[1].textContent).toContain("You");
    expect(lists[1].textContent).toContain("Arriving…");
    expect(el.querySelector('[data-copy-id="photo_holders.can_still_get_it_from"]')).not.toBeNull();
  });
  it("puts you last in the list of sources", () => {
    const el = draw(
      detailsSheet(photo(h({ here: true, others: [m("Ben")], waiting: [w("Cy")] })), nobody),
    );
    expect(el.querySelector("p.text-xs")?.textContent?.trim()).toBe(
      "Can still get it from Ben and you",
    );
  });
  it("claims no source when nobody holds a copy", () => {
    const el = draw(detailsSheet(photo(h({ here: false, others: [] })), nobody));
    expect(el.querySelector("h4")?.textContent?.trim()).toBe("Doesn't have the full photo");
    expect(el.querySelector("p.text-xs")).toBeNull();
  });
});

const ben = { yourName: "Ben", friends: { "id-1": "Mum" } };
const fillOf = (li: Element) => li.querySelector("span[style]")?.getAttribute("style");
const initialsOfRow = (li: Element) => li.querySelector("span[aria-hidden]")?.textContent;
const ours = (p: Partial<PhotoHolders>) => h({ yourColor: 0, ...p });

describe("detailsSheet colours", () => {
  it("shows a keyed row with the saved friend name, initials and its own colour", () => {
    const el = draw(
      detailsSheet(
        photo(
          ours({
            others: [{ key: "k1", name: "Ada", identity: "id-1", color: 1, connected: true }],
          }),
        ),
        ben,
      ),
    );
    const row = el.querySelectorAll("li")[1];
    expect(row.querySelector(".text-fg")?.textContent).toBe("Mum");
    expect(initialsOfRow(row)).toBe("MU");
    expect(fillOf(row)).toBe(`background:${memberColor(1)}`);
  });
  it("shows your own row as You with your initials and colour, here or arriving", () => {
    const here = draw(detailsSheet(photo(ours({ waiting: [m("Cy")] })), ben)).querySelector("li")!;
    expect(here.querySelector(".text-fg")?.textContent).toBe("You");
    expect(initialsOfRow(here)).toBe("BE");
    expect(fillOf(here)).toBe(`background:${memberColor(0)}`);
    const arriving = draw(
      detailsSheet(
        photo(
          ours({
            here: false,
            waiting: [{ key: "k2", name: "Cy", color: 2, connected: true }],
          }),
        ),
        ben,
      ),
    ).querySelectorAll("li");
    expect(initialsOfRow(arriving[0])).toBe("BE");
    expect(fillOf(arriving[0])).toBe(`background:${memberColor(0)}`);
    expect(fillOf(arriving[1])).toBe(`background:${memberColor(2)}`);
  });
  it("shows an entry without a colour, and former people, outlined", () => {
    const el = draw(
      detailsSheet(
        photo(
          ours({ unsure: [{ key: "k9", name: "Old phone", connected: true }], former: ["Ola"] }),
        ),
        ben,
      ),
    );
    const rows = [...el.querySelectorAll("li")];
    expect(fillOf(rows[1])).toBeUndefined();
    expect(fillOf(rows[2])).toBeUndefined();
    expect(rows[2].querySelector("span[aria-hidden]")?.className).toContain("ui-avatar-outline");
  });
  it("shows a hasn't-said-yet row with its colour", () => {
    const el = draw(
      detailsSheet(
        photo(ours({ unsure: [{ key: "k2", name: "Cy", color: 2, connected: true }] })),
        ben,
      ),
    );
    const row = el.querySelectorAll("li")[1];
    expect(row.querySelector(".text-fg")?.textContent).toBe("Cy");
    expect(fillOf(row)).toBe(`background:${memberColor(2)}`);
  });
  it("shows a left name outlined", () => {
    const el = draw(detailsSheet(photo(ours({ left: ["Cleo"] })), ben));
    const row = el.querySelectorAll("li")[1];
    expect(row.querySelector(".text-fg")?.textContent).toBe("Cleo");
    expect(fillOf(row)).toBeUndefined();
  });
  it("names the friend name in the Can still get it from heading", () => {
    const el = draw(
      detailsSheet(
        photo(
          ours({
            others: [{ key: "k1", name: "Ada", identity: "id-1", connected: true }],
            waiting: [{ key: "k2", name: "Cy", connected: true }],
          }),
        ),
        ben,
      ),
    );
    expect(el.querySelector("p.text-xs")?.textContent?.trim()).toBe(
      "Can still get it from Mum and you",
    );
  });
  it("has no subtitle and heads the first list", () => {
    const el = draw(detailsSheet(photo(h({ others: [m("Nils")], former: ["Ola"] })), ben));
    expect(el.textContent).not.toContain("as of when they last connected");
    expect(el.querySelector("h4")?.textContent?.trim()).toBe("Has the full photo");
  });
});

describe("detailsSheet without a colour for you", () => {
  it("shows your own row as You outlined when the album gave you none", () => {
    const row = draw(detailsSheet(photo(h({ waiting: [m("Cy")] })), nobody)).querySelector("li")!;
    expect(row.querySelector(".text-fg")?.textContent).toBe("You");
    expect(fillOf(row)).toBeUndefined();
  });
});

describe("detailsSheet previews", () => {
  const headings = (el: HTMLElement) =>
    [...el.querySelectorAll("h4")].map((x) => x.firstElementChild?.getAttribute("data-copy-id"));
  it("lists a preview-only phone under its own heading, with no 'Can still get it' line", () => {
    const el = draw(detailsSheet(photo(h({ previews: [m("Ben")] })), nobody));
    expect(headings(el)).toEqual(["full_photo.has", "full_photo.only_preview"]);
    expect(el.textContent).toContain("Ben");
    expect(el.textContent).not.toContain("Can still get it from");
    expect(el.textContent).not.toContain("Doesn't have the full photo");
  });
  it("says a phone with only a video's still picture has no more than that", () => {
    const video = { ...photo(h({ previews: [m("Ben")] })), video: { seconds: 8 } } as never;
    const el = draw(detailsSheet(video, nobody));
    expect(headings(el)).toEqual(["full_photo.has_video", "full_photo.only_picture_video"]);
    expect(el.textContent).not.toContain("small copy");
  });
  it("keeps 'Can still get it from' under 'Doesn't have' and Ben under 'Seen, not opened'", () => {
    const el = draw(detailsSheet(photo(h({ previews: [m("Ben")], waiting: [w("Cy")] })), nobody));
    expect(headings(el)).toEqual(["full_photo.has", "full_photo.only_preview", "full_photo.lacks"]);
    const lists = el.querySelectorAll("ul");
    expect(lists[1].textContent).toContain("Ben");
    expect(lists[1].textContent).not.toContain("Cy");
    expect(lists[2].textContent).toContain("Cy");
    expect(
      el.querySelector('[data-copy-id="photo_holders.can_still_get_it_from"]')?.textContent?.trim(),
    ).toBe("Can still get it from you");
  });
});

describe("detailsSheet quiet phones", () => {
  const now = new Date(2025, 5, 18, 9, 0).getTime();
  const friday = new Date(2025, 5, 13, 20, 0).getTime();
  const q = (name: string, lastSeenAt: number) => ({
    key: name,
    name,
    connected: false,
    lastSeenAt,
  });
  const headings = (el: HTMLElement) =>
    [...el.querySelectorAll("h4")].map((x) => x.textContent?.trim());

  it("lists a quiet phone under its own heading with the day and one note", () => {
    const el = draw(detailsSheet(photo(h({ quiet: [q("Ben", friday)] })), nobody, now));
    expect(headings(el)).toEqual(["Has the full photo", "Last had the full photo"]);
    const lists = el.querySelectorAll("ul");
    expect(lists).toHaveLength(2);
    expect(lists[1].textContent).toContain("Ben");
    expect(lists[1].textContent).toContain("Last confirmed Friday");
    expect(el.querySelector("p.text-xs")?.textContent?.trim()).toBe(
      "A phone that is off or wiped can't say. Ben may still have it.",
    );
  });
  it("puts a quiet phone after Has the full photo and out of the sources", () => {
    const el = draw(
      detailsSheet(
        photo(h({ here: false, others: [m("Ada")], quiet: [q("Ben", friday)] })),
        nobody,
        now,
      ),
    );
    expect(headings(el)).toEqual([
      "Has the full photo",
      "Last had the full photo",
      "Doesn't have the full photo",
    ]);
    expect(el.textContent).toContain("Can still get it from Ada");
    expect(el.textContent).not.toContain("Can still get it from Ada and Ben");
  });
  it("names several quiet phones in the one note, with friend names", () => {
    const friends = { "id-ben": "Benny" };
    const el = draw(
      detailsSheet(
        photo(h({ quiet: [{ ...q("Ben", friday), identity: "id-ben" }, q("Cy", friday)] })),
        { yourName: "", friends },
        now,
      ),
    );
    expect(el.querySelector("p.text-xs")?.textContent?.trim()).toBe(
      "A phone that is off or wiped can't say. Benny and Cy may still have it.",
    );
  });
  it("leaves the section out when nobody is quiet", () => {
    const el = draw(detailsSheet(photo(h({})), nobody, now));
    expect(el.textContent).not.toContain("Last had the full photo");
  });
});

describe("detailsSheet outside Justus", () => {
  it("says copies outside Justus aren't listed", () => {
    const el = draw(detailsSheet(photo(h({ others: [m("Ben")] })), nobody));
    const line = el.querySelectorAll(
      '[data-copy-id="photo_holders.copies_outside_justus_not_listed"]',
    );
    expect(line.length).toBe(1);
    expect(line[0]?.textContent).toBe(
      "Copies someone saved or sent outside Justus aren't shown here.",
    );
  });
});

describe("detailsSheet while only you have it", () => {
  function sheetOf(shown: Photo) {
    return draw(detailsSheet(shown, nobody));
  }
  it.each([
    ["photo", {}],
    ["video", { video }],
  ])("a %s: one line says so, with no list under it", (_what, kind) => {
    const sheet = sheetOf({ ...photo(h({})), ...kind });
    expect(sheet.querySelector(".justus-holders-text")?.textContent).toBe("Only on your phone");
    expect(sheet.querySelectorAll("h4, li")).toHaveLength(0);
  });
  it.each([
    ["still waits for it", { waiting: [m("Ben")] }],
    ["has not said", { unsure: [m("Ben")] }],
    ["has the small copy", { previews: [m("Ben")] }],
    ["had it", { quiet: [{ ...m("Ben"), lastSeenAt: 1 }] }],
    ["was removed and keeps it", { former: ["Ben"] }],
    ["left", { left: ["Ben"] }],
  ])("the list names someone who %s", (_what, others) => {
    const names = [...sheetOf(photo(h(others))).querySelectorAll("li")].map((li) => li.textContent);
    expect(names.some((name) => name?.includes("Ben"))).toBe(true);
  });
  it("a removed phone keeps the list its note is about", () => {
    const sheet = draw(detailsSheet(photo(h({ kind: "removed" })), removedBen));
    expect(sheet.querySelectorAll("li")).toHaveLength(1);
  });
});

describe("a video's holders", () => {
  it("never calls it a photo in the sheet", () => {
    const quiet = [{ ...m("Cy"), lastSeenAt: 1 }];
    const holders = h({ others: [m("Ada")], quiet, previews: [m("Dan")], former: ["Eve"] });
    const inAlbum = draw(detailsSheet({ ...photo(holders), video }, nobody));
    const removed = h({ kind: "removed" });
    const kept = draw(detailsSheet({ ...photo(removed), video, mine: true }, removedBen));
    const notHere = h({ here: false, others: [m("Ada")], waiting: [m("Dan")] });
    const elsewhere = draw(detailsSheet({ ...photo(notHere), video }, nobody));
    expect(elsewhere.textContent).toContain("When you play it");
    for (const sheet of [inAlbum, kept, elsewhere]) {
      expect(sheet.textContent).toContain("Who has this video");
      expect(sheet.innerHTML).not.toMatch(/photo(?![-_.])/i);
    }
  });
});

describe("a photo that a computer of the person can have too", () => {
  function lineOf(shown: Photo, hasComputer: boolean) {
    const sheet = draw(detailsSheet(shown, { ...nobody, hasComputer }, 0));
    return sheet.querySelector(".justus-holders-text")?.textContent;
  }
  const onlyYours = photo(h({}));
  const unplayed = { ...photo(h({ waiting: [w("Ben")] })), video };

  it.each([
    // Not that the computer has it: this phone cannot know.
    { hasComputer: true, line: "On your phone" },
    { hasComputer: false, line: "Only on your phone" },
  ])("a photo, with a computer: $hasComputer", ({ hasComputer, line }) => {
    expect(lineOf(onlyYours, hasComputer)).toBe(line);
  });

  it.each([
    // The list under it says the same.
    { hasComputer: true, line: undefined },
    { hasComputer: false, line: "Only on your phone until someone else plays all of it." },
  ])("a video nobody else played, with a computer: $hasComputer", ({ hasComputer, line }) => {
    expect(lineOf(unplayed, hasComputer)).toBe(line);
  });

  it("leaves the line out over a list that says the same", () => {
    expect(lineOf(photo(h({ previews: [m("Ben")] })), true)).toBeUndefined();
  });
});
