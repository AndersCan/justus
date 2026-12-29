// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import { albumAddRow } from "./gallery";
import { toast } from "./toast";
import { folders } from "../machines/folders-machine";
import { gateway } from "../gateway";

vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("../gateway", () => ({
  gateway: { folders: vi.fn(), askToAddPhotos: vi.fn() },
}));

const album = {
  id: "f1",
  name: "Summer",
  role: "reader",
  members: 2,
  invite: { code: "c", owner: "Maya" },
};
const status = {
  folder: { id: "f1", role: "reader" },
  members: [
    { name: "Me", admin: false, viewer: true },
    { name: "Maya", admin: true },
  ],
};
interface DrawOver {
  album?: object;
  status?: unknown;
  foldersCanChange?: boolean;
  host?: HTMLElement;
}
function draw(over: DrawOver = {}) {
  const host = over.host ?? document.createElement("div");
  const shown = { ...album, ...over.album };
  const page = {
    status: over.status === undefined ? status : over.status,
    folders: [shown],
    foldersCanChange: over.foldersCanChange ?? true,
  };
  render(albumAddRow(page as never, shown as never), host);
  return host;
}
const words = (el: Element | null) => el?.textContent?.replace(/\s+/g, " ").trim();
const ask = (host: Element) => host.querySelector<HTMLButtonElement>("[data-ask-to-add]");
const asked = (host: Element) => host.querySelector("[data-asked-to-add]");
afterEach(() => {
  vi.restoreAllMocks();
});

describe("album page: a Viewer asks to add photos and videos", () => {
  test("the button names the Admin", () => {
    const host = draw();
    expect(words(ask(host))).toBe("Ask Maya to let you add photos and videos");
    expect(ask(host)?.disabled).toBe(false);
    expect(asked(host)).toBeNull();
    expect(words(host)).toBe("Ask Maya to let you add photos and videos");
  });

  test("says the Admin when the status is for another album or missing", () => {
    const other = { ...status, folder: { id: "f2" } };
    for (const s of [other, null]) {
      expect(words(ask(draw({ status: s, album: { invite: undefined } })))).toBe(
        "Ask the Admin to let you add photos and videos",
      );
    }
  });

  test("nobody is asked when the Admin's phone was replaced, also after an ask", () => {
    for (const askedToAdd of [undefined, 5]) {
      const host = draw({ album: { ledByLostPhone: "theirs", askedToAdd } });
      expect(words(host)).toBe("You can see everything here but not add to it.");
    }
  });

  test("a tap asks for this album, and ask again asks too", () => {
    const send = vi.spyOn(folders, "askToAddPhotos").mockImplementation(() => undefined as never);
    ask(draw())!.click();
    draw({ album: { askedToAdd: 5, askPutAway: true } })
      .querySelector<HTMLButtonElement>("[data-ask-again]")
      ?.click();
    expect(send.mock.calls).toEqual([
      ["f1", "Summer"],
      ["f1", "Summer"],
    ]);
  });

  test("the button waits while the albums are busy", () => {
    expect(ask(draw({ foldersCanChange: false }))?.disabled).toBe(true);
  });

  test("once asked, a line replaces the button", () => {
    const host = draw({ album: { askedToAdd: 5 } });
    expect(words(asked(host))).toBe(
      "Asked Maya. You'll see the answer when you both have Justus open.",
    );
    expect(ask(host)).toBeNull();
  });

  test("the asked line says the Admin when the name is unknown", () => {
    const host = draw({ status: null, album: { askedToAdd: 5, invite: undefined } });
    expect(words(asked(host))).toBe(
      "Asked the Admin. You'll see the answer when you both have Justus open.",
    );
  });

  test("once the Admin puts the ask away, the Viewer reads it and can ask again", () => {
    const host = draw({ album: { askedToAdd: 5, askPutAway: true } });
    expect(words(host.querySelector("[data-ask-put-away]"))).toBe(
      "You can't add to this album for now.",
    );
    expect(asked(host)).toBeNull();
    expect(ask(host)).toBeNull();
    expect(host.querySelector<HTMLButtonElement>("[data-ask-again]")?.textContent?.trim()).toBe(
      "Ask Maya again",
    );
  });

  test("ask again waits while the albums are busy", () => {
    const host = draw({ album: { askedToAdd: 5, askPutAway: true }, foldersCanChange: false });
    expect(host.querySelector<HTMLButtonElement>("[data-ask-again]")?.disabled).toBe(true);
  });

  test("the status region stays the same element when the answer arrives, so it is announced", () => {
    const askedLine = "Asked Maya. You'll see the answer when you both have Justus open.";
    const putAwayLine = "You can't add to this album for now.";
    const cases: [object, object, string][] = [
      [{}, { askedToAdd: 5 }, askedLine],
      [{ askedToAdd: 5 }, { askedToAdd: 5, askPutAway: true }, putAwayLine],
      [{ askedToAdd: 5, askPutAway: true }, { askedToAdd: 6 }, askedLine],
    ];
    for (const [before, after, text] of cases) {
      const host = document.createElement("div");
      const first = draw({ album: before, host }).querySelector("[data-ask-line]");
      expect(first?.getAttribute("role")).toBe("status");
      const second = draw({ album: after, host }).querySelector("[data-ask-line]");
      expect.soft(second === first, JSON.stringify([before, after])).toBe(true);
      expect.soft(second?.textContent?.trim(), JSON.stringify([before, after])).toBe(text);
    }
  });

  test("no button or asked line on a removed, old, pending or Collaborator album", () => {
    for (const over of [
      { notice: { kind: "removed" } },
      { notice: { kind: "oldVersion" }, askedToAdd: 5 },
      { pending: true },
      { role: "member" },
    ]) {
      const host = draw({ album: over });
      expect(ask(host)).toBeNull();
      expect(asked(host)).toBeNull();
    }
  });

  test("a failed ask toasts what and which album, and the button comes back", async () => {
    vi.mocked(gateway.folders).mockResolvedValue([null, { folders: [album] }] as never);
    vi.mocked(gateway.askToAddPhotos).mockResolvedValue([new Error("disk full"), null] as never);
    folders.refresh();
    await vi.waitFor(() => expect(folders.state()).toBe("showingAlbums"));
    ask(draw())!.click();
    await vi.waitFor(() => expect(folders.state()).toBe("couldNotChangeAlbum"));
    expect(gateway.askToAddPhotos).toHaveBeenCalledWith("f1");
    expect(vi.mocked(toast).mock.calls).toEqual([
      ["Couldn't ask to add photos and videos to “Summer”. Try again."],
    ]);
    expect(ask(draw())?.disabled).toBe(false);
    ask(draw())!.click();
    await vi.waitFor(() => expect(gateway.askToAddPhotos).toHaveBeenCalledTimes(2));
  });
});

test("on somebody's own computer nothing is asked, and an album about to go says when", () => {
  expect(words(draw({ album: { keptForPerson: {} } }))).toBe("");
  const endsAt = new Date(2026, 5, 9).getTime();
  const date = new Date(endsAt).toLocaleDateString(undefined, { dateStyle: "long" });
  expect(words(draw({ album: { keptForPerson: { endsAt } } }))).toBe(
    `This album is no longer on the phone. This computer keeps it until ${date}.`,
  );
});
