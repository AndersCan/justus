// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vite-plus/test";
import { render } from "lit-html";
import type { Photo, PhotoHolders } from "@justus/core";
import { copy } from "../copy/copy";
import { holdersRow, holdersSheet } from "./photo-holders";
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
const nobody = { yourName: "", friends: {}, album: "", admin: "" };
const removedBen = { yourName: "Ben", friends: {}, album: "Summer", admin: "Ada" };
const draw = (t: unknown) => {
  const el = document.createElement("div");
  render(t as never, el);
  return el;
};

describe("holdersRow", () => {
  it("is min-h-11 when tappable", () => {
    const el = draw(holdersRow(photo(h({})), 0));
    const b = el.querySelector("button");
    expect(b?.className).toContain("min-h-11");
    expect(b?.getAttribute("aria-label")).toBe("Only on your phone, show who has this photo");
  });
  it("wraps long text instead of cutting it", () => {
    const el = draw(holdersRow(photo(h({ waiting: [w("Nils")] })), 0));
    const text = el.querySelector(".justus-holders-text");
    expect(text?.textContent).toContain("On its way to Nils's phone");
    expect(text?.className).not.toContain("truncate");
  });
  it("is min-h-11 and not a button when it can't tell", () => {
    const el = draw(holdersRow(photo(undefined), 0));
    expect(el.querySelector("button")).toBeNull();
    expect(el.firstElementChild?.className).toContain("min-h-11");
    expect(el.textContent).toContain("Can't tell who has this photo yet");
  });
});

describe("holdersSheet", () => {
  it("lists You first and leaves out empty sections", () => {
    const el = draw(holdersSheet(photo(h({ others: [m("Nils")] })), nobody));
    const names = [...el.querySelectorAll("li .text-fg")].map((n) => n.textContent);
    expect(names).toEqual(["You", "Nils"]);
    expect(el.textContent).not.toContain("Hasn't said yet");
    expect(el.textContent).not.toContain("Doesn't have the full photo");
    expect(el.textContent).not.toContain("No longer in this album");
    expect(el.textContent).not.toContain("Arriving…");
  });
  it("shows the unsure and former sections when they have rows", () => {
    const el = draw(
      holdersSheet(photo(h({ here: false, unsure: [m("Jo")], former: ["Ola"] })), nobody),
    );
    expect(el.textContent).toContain("Hasn't said yet");
    expect(el.textContent).toContain("No longer in this album");
    expect(el.textContent).toContain("Arriving…");
    expect(el.querySelector("dialog")?.getAttribute("aria-label")).toBe("Who has this photo");
  });
});

describe("a removed phone's sheet", () => {
  const removed = { kind: "removed", here: true } as never;
  const note = (el: HTMLElement) =>
    el.querySelector('[data-copy-id^="photo_holders.removed_"]')?.textContent?.trim();
  it("on its own photo says the Admin's phone no longer shows it", () => {
    const el = draw(holdersSheet({ ...photo(removed), mine: true }, removedBen));
    expect(note(el)).toBe(
      "Ada removed you from “Summer”, so Ada's phone no longer shows this photo there.",
    );
    expect([...el.querySelectorAll("li .text-fg")].map((n) => n.textContent)).toEqual(["You"]);
  });
  it("on someone else's photo says the list shows only this phone", () => {
    const el = draw(holdersSheet({ ...photo(removed), mine: false }, removedBen));
    expect(note(el)).toBe("Ada removed you from “Summer”. This list shows only your phone now.");
  });
  it("says the Admin when this phone has no name for them", () => {
    const own = draw(holdersSheet({ ...photo(removed), mine: true }, { ...removedBen, admin: "" }));
    expect(note(own)).toBe(
      "The Admin removed you from “Summer”, so the Admin's phone no longer shows this photo there.",
    );
    const other = draw(
      holdersSheet({ ...photo(removed), mine: false }, { ...removedBen, admin: "" }),
    );
    expect(note(other)).toBe(
      "The Admin removed you from “Summer”. This list shows only your phone now.",
    );
  });
  it("leaves the note out when the album's name is unknown", () => {
    const el = draw(holdersSheet({ ...photo(removed), mine: true }, { ...removedBen, album: "" }));
    expect(note(el)).toBeUndefined();
    expect(
      [...el.querySelectorAll("p")].map((p) => p.textContent?.replace(/\s+/g, " ").trim()),
    ).toEqual([
      "No server in the middle keeps a copy. Copies someone saved or sent outside Justus aren't on this list.",
    ]);
  });
  it("leaves the note out on a phone still in the album", () => {
    const el = draw(holdersSheet({ ...photo(h({})), mine: true }, removedBen));
    expect(note(el)).toBeUndefined();
  });
});

describe("holdersSheet dismiss", () => {
  it("Escape and a tap outside press Close", () => {
    const el = draw(holdersSheet(photo(h({})), nobody));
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

describe("holdersSheet leavers", () => {
  it("says a leaver's phone deleted its copy", () => {
    const text = draw(holdersSheet(photo(h({ left: ["Cleo"] })), nobody)).textContent ?? "";
    expect(text).toContain("No longer in this album");
    expect(text).toContain("Cleo");
    expect(text).toContain("Their phone deleted its copy.");
    expect(text).not.toContain("Left.");
    expect(text).not.toContain("Has the full photo from before");
  });
  it("lists removed people before leavers, each with its own text", () => {
    const text =
      draw(holdersSheet(photo(h({ former: ["Maya"], left: ["Cleo"] })), nobody)).textContent ?? "";
    expect(text.indexOf("Maya")).toBeLessThan(text.indexOf("Cleo"));
    expect(text).toContain("Has the full photo from before they were removed.");
    expect(text).toContain("Their phone deleted its copy.");
    expect(text).not.toContain("Left.");
  });
});

describe("holdersSheet waiting", () => {
  it("names the phones a waiting friend gets the photo from, above Hasn't said yet", () => {
    const el = draw(holdersSheet(photo(h({ waiting: [w("Maya")], unsure: [m("Jo")] })), nobody));
    const text = el.textContent ?? "";
    expect(text).toContain("Maya");
    expect(text).toContain("Doesn't have the full photo");
    expect(text.indexOf("Can still get it from you")).toBeGreaterThan(-1);
    expect(text.indexOf("Can still get it from you")).toBeLessThan(text.indexOf("Hasn't said yet"));
  });
  it("on a waiting phone, lists the holders and moves You under the heading", () => {
    const el = draw(holdersSheet(photo(h({ here: false, others: [m("Ada"), m("Ben")] })), nobody));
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
      holdersSheet(photo(h({ here: true, others: [m("Ben")], waiting: [w("Cy")] })), nobody),
    );
    expect(el.querySelector("p.text-xs")?.textContent?.trim()).toBe(
      "Can still get it from Ben and you",
    );
  });
  it("claims no source when nobody holds a copy", () => {
    const el = draw(holdersSheet(photo(h({ here: false, others: [] })), nobody));
    expect(el.querySelector("h4")?.textContent?.trim()).toBe("Doesn't have the full photo");
    expect(el.querySelector("p.text-xs")).toBeNull();
  });
});

describe("holdersRow line", () => {
  it("has no live region of its own", () => {
    const el = draw(holdersRow(photo(h({})), 0));
    expect(el.querySelector("[aria-live]")).toBeNull();
  });
});

const ben = { yourName: "Ben", friends: { "id-1": "Mum" }, album: "", admin: "" };
const fillOf = (li: Element) => li.querySelector("span[style]")?.getAttribute("style");
const initialsOfRow = (li: Element) => li.querySelector("span[aria-hidden]")?.textContent;
const ours = (p: Partial<PhotoHolders>) => h({ yourColor: 0, ...p });

describe("holdersSheet colours", () => {
  it("shows a keyed row with the saved friend name, initials and its own colour", () => {
    const el = draw(
      holdersSheet(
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
    const here = draw(holdersSheet(photo(ours({})), ben)).querySelector("li")!;
    expect(here.querySelector(".text-fg")?.textContent).toBe("You");
    expect(initialsOfRow(here)).toBe("BE");
    expect(fillOf(here)).toBe(`background:${memberColor(0)}`);
    const arriving = draw(
      holdersSheet(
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
      holdersSheet(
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
      holdersSheet(
        photo(ours({ unsure: [{ key: "k2", name: "Cy", color: 2, connected: true }] })),
        ben,
      ),
    );
    const row = el.querySelectorAll("li")[1];
    expect(row.querySelector(".text-fg")?.textContent).toBe("Cy");
    expect(fillOf(row)).toBe(`background:${memberColor(2)}`);
  });
  it("shows a left name outlined", () => {
    const el = draw(holdersSheet(photo(ours({ left: ["Cleo"] })), ben));
    const row = el.querySelectorAll("li")[1];
    expect(row.querySelector(".text-fg")?.textContent).toBe("Cleo");
    expect(fillOf(row)).toBeUndefined();
  });
  it("names the friend name in the Can still get it from heading", () => {
    const el = draw(
      holdersSheet(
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
    const el = draw(holdersSheet(photo(h({ others: [m("Nils")], former: ["Ola"] })), ben));
    expect(el.textContent).not.toContain("as of when they last connected");
    expect(el.querySelector("h4")?.textContent?.trim()).toBe("Has the full photo");
  });
});

describe("holdersSheet without a colour for you", () => {
  it("shows your own row as You outlined when the album gave you none", () => {
    const row = draw(holdersSheet(photo(h({})), nobody)).querySelector("li")!;
    expect(row.querySelector(".text-fg")?.textContent).toBe("You");
    expect(fillOf(row)).toBeUndefined();
  });
});

describe("holdersSheet previews", () => {
  const headings = (el: HTMLElement) =>
    [...el.querySelectorAll("h4")].map((x) => x.firstElementChild?.getAttribute("data-copy-id"));
  it("lists a preview-only phone under its own heading, with no 'Can still get it' line", () => {
    const el = draw(holdersSheet(photo(h({ previews: [m("Ben")] })), nobody));
    expect(headings(el)).toEqual(["full_photo.has", "full_photo.only_preview"]);
    expect(el.textContent).toContain("Ben");
    expect(el.textContent).not.toContain("Can still get it from");
    expect(el.textContent).not.toContain("Doesn't have the full photo");
  });
  it("says a phone with only a video's still picture has no more than that", () => {
    const video = { ...photo(h({ previews: [m("Ben")] })), video: { seconds: 8 } } as never;
    const el = draw(holdersSheet(video, nobody));
    expect(headings(el)).toEqual(["full_photo.has_video", "full_photo.only_picture_video"]);
    expect(el.textContent).not.toContain("small copy");
  });
  it("keeps 'Can still get it from' under 'Doesn't have' and Ben under 'Seen, not opened'", () => {
    const el = draw(holdersSheet(photo(h({ previews: [m("Ben")], waiting: [w("Cy")] })), nobody));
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

describe("holdersSheet quiet phones", () => {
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
    const el = draw(holdersSheet(photo(h({ quiet: [q("Ben", friday)] })), nobody, now));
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
      holdersSheet(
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
      holdersSheet(
        photo(h({ quiet: [{ ...q("Ben", friday), identity: "id-ben" }, q("Cy", friday)] })),
        { yourName: "", friends, album: "", admin: "" },
        now,
      ),
    );
    expect(el.querySelector("p.text-xs")?.textContent?.trim()).toBe(
      "A phone that is off or wiped can't say. Benny and Cy may still have it.",
    );
  });
  it("leaves the section out when nobody is quiet", () => {
    const el = draw(holdersSheet(photo(h({})), nobody, now));
    expect(el.textContent).not.toContain("Last had the full photo");
  });
});

describe("holdersSheet outside Justus", () => {
  it("says copies outside Justus aren't listed", () => {
    const el = draw(holdersSheet(photo(h({ others: [m("Ben")] })), nobody));
    const line = el.querySelectorAll(
      '[data-copy-id="photo_holders.copies_outside_justus_not_listed"]',
    );
    expect(line.length).toBe(1);
    expect(line[0]?.textContent).toBe(
      "Copies someone saved or sent outside Justus aren't on this list.",
    );
  });
  it("says no server keeps a copy, before the outside-Justus line", () => {
    const el = draw(holdersSheet(photo(h({ others: [m("Ben")] })), nobody));
    const line = el.querySelectorAll('[data-copy-id="photo_holders.no_server_keeps_a_copy"]');
    expect(line.length).toBe(1);
    expect(line[0]?.closest("p")?.textContent?.replace(/\s+/g, " ").trim()).toBe(
      `${copy("photo_holders.no_server_keeps_a_copy")} ${copy("photo_holders.copies_outside_justus_not_listed")}`,
    );
  });
});

describe("holdersRow change", () => {
  it("draws a new line element when the text changes, so its fade plays again", () => {
    const el = document.createElement("div");
    render(holdersRow(photo(h({})), 0), el);
    const before = el.querySelector(".justus-holders-text");
    const beforeText = before?.textContent;
    render(holdersRow(photo(h({ others: [m("Ben")] })), 0), el);
    const after = el.querySelector(".justus-holders-text");
    expect(after?.textContent).not.toBe(beforeText);
    expect(after).not.toBe(before);
  });
});

describe("a video's holders", () => {
  const video = {
    codec: "h264",
    durationMs: 42_000,
    width: 720,
    height: 1280,
    quality: "default" as const,
  };

  it("never calls it a photo in the row", () => {
    expect(draw(holdersRow({ ...photo(undefined), video }, 0)).textContent).toContain(
      "Can't tell who has this video yet",
    );
    const row = draw(holdersRow({ ...photo(h({})), video }, 0)).querySelector("button");
    expect(row?.getAttribute("aria-label")).toBe("Only on your phone, show who has this video");
  });

  it("never calls it a photo in the sheet", () => {
    const quiet = [{ ...m("Cy"), lastSeenAt: 1 }];
    const holders = h({ others: [m("Ada")], quiet, previews: [m("Dan")], former: ["Eve"] });
    const inAlbum = draw(holdersSheet({ ...photo(holders), video }, nobody));
    const removed = h({ kind: "removed" });
    const kept = draw(holdersSheet({ ...photo(removed), video, mine: true }, removedBen));
    const notHere = h({ here: false, others: [m("Ada")], waiting: [m("Dan")] });
    const elsewhere = draw(holdersSheet({ ...photo(notHere), video }, nobody));
    expect(elsewhere.textContent).toContain("When you play it");
    for (const sheet of [inAlbum, kept, elsewhere]) {
      expect(sheet.textContent).toContain("Who has this video");
      expect(sheet.innerHTML).not.toMatch(/photo(?![-_.])/i);
    }
  });
});
