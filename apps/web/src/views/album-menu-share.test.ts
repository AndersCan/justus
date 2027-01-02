// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import type { SyncStatus } from "@justus/core";
import { gateway } from "../gateway";
import { folders, foldersActor } from "../machines/folders-machine";
import { gallery, galleryActor, galleryViewModel } from "../machines/gallery-machine";
import { statusSeen, syncActor } from "../machines/sync-machine";
import { sharePhotos, sharePhotosActor } from "../machines/share-photos/share-photos";
import { albumMenu } from "./album-menu";
import { confirmAction } from "./confirm";
import { toast } from "./toast";
import { copy } from "../copy/copy";

vi.mock("../gateway", () => ({
  gateway: { list: vi.fn(), requests: vi.fn(), folders: vi.fn(), leaveAlbum: vi.fn() },
}));
vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("./confirm", () => ({ confirmAction: vi.fn(async () => true) }));

const status = {
  name: "Me",
  peers: 1,
  photos: 0,
  driveKey: "d",
  discoveryKey: "dk",
  members: [{ key: "k0", name: "Me", admin: true, connected: true, color: 0 }],
  folder: { id: "f1", name: "Trip", role: "creator", shareKey: "s", driveKey: "d", members: 1 },
} as unknown as SyncStatus;

/** Loads the album's photos through the mocked gateway, then renders its menu. */
async function menuWith(photos: unknown[], shown = status) {
  vi.mocked(gateway.list).mockResolvedValue([null, { photos }] as never);
  await gallery.load();
  await vi.waitFor(() =>
    expect(galleryViewModel(galleryActor.snapshot(), null).state).toBe("showingPhotos"),
  );
  syncActor.send(statusSeen.create({ status: shown }));
  const host = document.createElement("div");
  render(albumMenu(shown, { sort: "added" }), host);
  return host;
}

const ownPhoto = { id: "a", folderId: "f1", mine: true, holders: undefined };
const othersPhoto = { id: "b", folderId: "f1", mine: false, holders: undefined };

const shareItem = (host: HTMLElement) =>
  host.querySelector("wa-dropdown-item[value='sharePhotos']");

describe("album menu offers sharing photos out", () => {
  beforeEach(() => {
    vi.mocked(gateway.requests).mockResolvedValue([null, { requests: [] }] as never);
  });

  afterEach(() => {
    sharePhotos.cancel();
    Reflect.deleteProperty(window, "BareShell");
    Reflect.deleteProperty(window, "__ekrooh");
    vi.restoreAllMocks();
  });

  test("offered in a phone app, when the person added photos to the album", async () => {
    Object.assign(window, { BareShell: true });
    const host = await menuWith([ownPhoto]);
    expect(shareItem(host)).not.toBeNull();
  });

  test("offered for photos the person added on the phone this one replaced", async () => {
    Object.assign(window, { BareShell: true });
    const host = await menuWith([{ ...othersPhoto, fromOldPhone: true }]);
    expect(shareItem(host)).not.toBeNull();
  });

  test("not offered in a browser", async () => {
    const host = await menuWith([ownPhoto]);
    expect(shareItem(host)).toBeNull();
  });

  test("not offered in a phone app with no photos of the person's own in the album", async () => {
    Object.assign(window, { BareShell: true });
    const host = await menuWith([othersPhoto]);
    expect(shareItem(host)).toBeNull();
  });

  test("offered in an album that can only be looked at, which nothing can be added to", async () => {
    Object.assign(window, { BareShell: true });
    const folder = { ...status.folder, role: "reader", notice: { kind: "oldVersion" } };
    const ben = { key: "k1", name: "Ben", identity: "ben", connected: false, color: 1 };
    const members = [...status.members, ben];
    const old = { ...status, folder, members } as unknown as SyncStatus;
    const host = await menuWith([ownPhoto, othersPhoto], old);
    const items = [...host.querySelectorAll("wa-dropdown-item")];
    const values = items.map((each) => each.getAttribute("value"));
    expect(values).toContain("sharePhotos");
    expect(values).toContain("newAlbum");
  });

  describe("in an Originals album", () => {
    const originals = {
      ...status,
      folder: { ...status.folder, kind: "originals" },
    } as unknown as SyncStatus;
    const labelOf = (host: HTMLElement) => shareItem(host)?.textContent?.trim();

    test("a phone shares or saves photos of others too, and copies none", async () => {
      Object.assign(window, { BareShell: true });
      const host = await menuWith([ownPhoto, othersPhoto], originals);
      expect(labelOf(host)).toBe("Share or save photos");
      expect(host.querySelector("wa-dropdown-item[value='copyPhotos']")).toBeNull();
      const onlyTheirs = await menuWith([othersPhoto], originals);
      expect(labelOf(onlyTheirs)).toBe("Share or save photos");
    });

    test("a computer saves them, and a page in a browser does not", async () => {
      expect(shareItem(await menuWith([ownPhoto], originals))).toBeNull();
      Object.assign(window, { __ekrooh: { bootstrap: "key" } });
      expect(labelOf(await menuWith([othersPhoto], originals))).toBe("Save photos");
    });

    test("offered with a video from the person's old phone", async () => {
      Object.assign(window, { BareShell: true });
      const video = { ...othersPhoto, video: {}, fromOldPhone: true };
      expect(shareItem(await menuWith([video], originals))).not.toBeNull();
    });

    test("somebody who was removed is offered it for their own photos only", async () => {
      Object.assign(window, { BareShell: true });
      const folder = { ...originals.folder, role: "reader", notice: { kind: "removed" } };
      const removed = { ...originals, folder } as unknown as SyncStatus;
      expect(shareItem(await menuWith([othersPhoto], removed))).toBeNull();
      expect(labelOf(await menuWith([ownPhoto, othersPhoto], removed))).toBe(
        "Share or save photos",
      );
    });

    test("a computer offers none in an album its person left, which it keeps for 30 days", async () => {
      Object.assign(window, { __ekrooh: { bootstrap: "key" } });
      const folder = { ...originals.folder, role: "reader", keptForPerson: {} };
      const kept = { ...originals, folder } as unknown as SyncStatus;
      expect(labelOf(await menuWith([othersPhoto], kept))).toBe("Save photos");
      const left = { ...folder, keptForPerson: { endsAt: 9 } };
      const ending = { ...originals, folder: left } as unknown as SyncStatus;
      expect(shareItem(await menuWith([othersPhoto], ending))).toBeNull();
    });

    test("not offered with only videos of others", async () => {
      Object.assign(window, { BareShell: true });
      expect(shareItem(await menuWith([{ ...othersPhoto, video: {} }], originals))).toBeNull();
    });
  });

  test("choosing it puts the actor in pickingPhotos for that album", async () => {
    Object.assign(window, { BareShell: true });
    const host = await menuWith([ownPhoto]);
    const menu = host.querySelector("wa-dropdown");
    expect(menu).not.toBeNull();
    menu!.dispatchEvent(
      new CustomEvent("wa-select", { detail: { item: { value: "sharePhotos" } } }),
    );
    expect(sharePhotosActor.snapshot().path[0]).toBe("pickingPhotos");
    expect(sharePhotosActor.snapshot().context.folderId).toBe("f1");
  });
});

describe("album menu while the Admin has Sharing off for this person", () => {
  const off = {
    ...status,
    members: [{ key: "k0", name: "Ada", admin: true, connected: true, color: 0 }],
    folder: { ...status.folder, kind: "originals", isSharingOff: true },
  } as unknown as SyncStatus;
  function lineOf(host: HTMLElement) {
    return host.querySelector("[data-sharing-off-line]");
  }

  beforeEach(() => {
    vi.mocked(gateway.requests).mockResolvedValue([null, { requests: [] }] as never);
  });

  afterEach(() => {
    sharePhotos.cancel();
    Reflect.deleteProperty(window, "BareShell");
    Reflect.deleteProperty(window, "__ekrooh");
    vi.restoreAllMocks();
  });

  test("the pick entry is missing with only others' photos, and there with one of your own", async () => {
    Object.assign(window, { BareShell: true });
    expect(shareItem(await menuWith([othersPhoto], off))).toBeNull();
    const phone = await menuWith([ownPhoto, othersPhoto], off);
    expect(shareItem(phone)?.textContent?.trim()).toBe("Share your photos");
    Reflect.deleteProperty(window, "BareShell");
    Object.assign(window, { __ekrooh: { bootstrap: "key" } });
    const computer = await menuWith([ownPhoto, othersPhoto], off);
    expect(shareItem(computer)?.textContent?.trim()).toBe("Save your photos");
  });

  test("in an album of smaller copies the line names only screenshots, and a computer has none", async () => {
    const folder = { ...off.folder, kind: undefined };
    const copies = { ...off, folder } as unknown as SyncStatus;
    expect(lineOf(await menuWith([ownPhoto], copies))).toBeNull();
    Object.assign(window, { BareShell: true });
    const line = lineOf(await menuWith([ownPhoto], copies));
    expect(line?.textContent).toBe("Ada turned off screenshots here for you.");
  });

  test("says so at the top, names the Admin, and mentions screenshots only in the phone app", async () => {
    Object.assign(window, { BareShell: true });
    const phone = lineOf(await menuWith([ownPhoto], off));
    expect(phone?.textContent).toContain("Ada");
    expect(phone?.textContent).toContain("screenshots");
    Reflect.deleteProperty(window, "BareShell");
    const browser = lineOf(await menuWith([ownPhoto], off));
    expect(browser?.textContent).toContain("Ada");
    expect(browser?.textContent).not.toContain("screenshots");
  });

  test("the line is not there with Sharing on, or with a notice of kind removed", async () => {
    Object.assign(window, { BareShell: true });
    const on = { ...off, folder: { ...off.folder, isSharingOff: false } } as unknown as SyncStatus;
    expect(lineOf(await menuWith([ownPhoto], on))).toBeNull();
    const removed = {
      ...off,
      folder: { ...off.folder, role: "reader", notice: { kind: "removed" } },
    } as unknown as SyncStatus;
    expect(lineOf(await menuWith([ownPhoto], removed))).toBeNull();
  });
});

describe("album menu on somebody's own computer", () => {
  const kept = {
    ...status,
    folder: { ...status.folder, role: "reader", keptForPerson: {} },
  } as unknown as SyncStatus;

  test("only how the photos show, with no line under it", async () => {
    const host = await menuWith([othersPhoto], kept);
    expect(
      [...host.querySelectorAll("wa-dropdown-item")].map((entry) => entry.getAttribute("value")),
    ).toEqual(["sortAdded", "sortTaken", "calendar"]);
    expect(host.querySelector("wa-dropdown-item:last-of-type ~ [role=separator]")).toBeNull();
  });

  test("is not there while the album has no photos", async () => {
    const host = await menuWith([], kept);
    expect(host.querySelector("wa-dropdown")).toBeNull();
  });
});

describe("leaving an album the person led on a lost phone", () => {
  const led = {
    ...status,
    folder: { ...status.folder, role: "reader", kind: "originals", ledByLostPhone: "yours" },
  } as unknown as SyncStatus;
  const nobody = { quiet: [], unsure: [], waiting: [], previews: [], former: [], left: [] };
  const holds = { kind: "inAlbum", here: false, previewHere: false, others: [], ...nobody };

  const ben = { key: "ben", name: "Ben", connected: true };
  const neverOpened = { ...othersPhoto, holders: holds };
  const lastHere = {
    ...othersPhoto,
    id: "c",
    holders: { ...holds, here: true },
    mark: "onlyHere",
  };
  const benHasIt = { ...othersPhoto, id: "d", holders: { ...holds, others: [ben] } };
  const rest =
    "The album disappears from this phone now, and from your backups after 30 days. You can't get it back.";
  function only(count: string): string {
    return `${count} may be only on this phone or your backups, and gone for everyone after you leave.\n${rest}`;
  }
  const unchecked = `Justus couldn't check which photos are only on this phone or your backups. Try again in a minute.\n${rest}`;

  const said = () => vi.mocked(confirmAction).mock.calls.map(([{ detail }]) => detail);
  const sent = () => vi.mocked(gateway.leaveAlbum).mock.calls.map(([, shown]) => shown);

  /** Taps Leave album; the person says yes to every question. The phone answers in turn with `answers`. */
  interface LeaveWithOptions {
    answers: object[];
    folder: SyncStatus["folder"];
  }

  async function leaveWith(host: HTMLElement, options: LeaveWithOptions): Promise<void> {
    const { answers, folder } = options;
    vi.mocked(gateway.requests).mockResolvedValue([null, { requests: [] }] as never);
    vi.mocked(gateway.folders).mockResolvedValue([null, { folders: [folder] }] as never);
    folders.refresh();
    await foldersActor.settled();
    vi.mocked(confirmAction).mockReset().mockResolvedValue(true);
    vi.mocked(gateway.leaveAlbum).mockReset();
    for (const answer of answers) {
      vi.mocked(gateway.leaveAlbum).mockResolvedValueOnce([null, answer] as never);
    }
    const chosen = { detail: { item: { value: "leave" } } };
    host.querySelector("wa-dropdown")!.dispatchEvent(new CustomEvent("wa-select", chosen));
    await vi.waitFor(() => expect(gateway.leaveAlbum).toHaveBeenCalledTimes(answers.length));
    await foldersActor.settled();
  }

  test("tells of photos never opened here that no other phone has", async () => {
    const host = await menuWith([neverOpened, lastHere, benHasIt], led);
    await leaveWith(host, { answers: [{ ok: true }], folder: led.folder });
    expect(said()).toEqual([only("2 photos")]);
    // Only what the phone counts itself is compared with its count.
    expect(sent()).toEqual([{ lastCopies: 1, isUnchecked: false }]);
  });

  test("asks again with one more when Ben cleared his meanwhile, however many were never opened", async () => {
    const more = ["e", "f"].map((id) => ({ ...neverOpened, id }));
    const host = await menuWith([neverOpened, ...more, lastHere, benHasIt], led);
    await leaveWith(host, {
      answers: [{ ok: false, lastCopies: 2 }, { ok: true }],
      folder: led.folder,
    });
    expect(said()).toEqual([only("4 photos"), only("5 photos")]);
    expect(sent().map((shown) => shown?.lastCopies)).toEqual([1, 2]);
  });

  test("says it could not check while it is not known who has a photo", async () => {
    const host = await menuWith([neverOpened, othersPhoto], led);
    await leaveWith(host, {
      answers: [{ ok: false, lastCopies: 1 }, { ok: true }],
      folder: led.folder,
    });
    expect(said()).toEqual([unchecked, unchecked]);
  });

  test("says it could not check while the album's photos have not come to the new phone", async () => {
    const host = await menuWith([{ ...neverOpened, folderId: "f2" }], led);
    await leaveWith(host, { answers: [{ ok: true }], folder: led.folder });
    expect(said()).toEqual([unchecked]);
  });

  test("says it could not check while the photos are not read", async () => {
    const host = await menuWith([neverOpened, lastHere], led);
    vi.mocked(gateway.list).mockResolvedValueOnce([new Error("no answer"), null] as never);
    gallery.load();
    await vi.waitFor(() =>
      expect(galleryViewModel(galleryActor.snapshot(), null).state).toBe("couldNotLoadPhotos"),
    );
    await leaveWith(host, { answers: [{ ok: true }], folder: led.folder });
    expect(said()).toEqual([unchecked]);
  });

  describe("while the lost phone can still say no", () => {
    function holdingUntil(leaveHeldUntil: number | undefined) {
      return { ...led.folder, leaveHeldUntil };
    }
    function shownWith(folder: object) {
      return { ...led, folder } as unknown as SyncStatus;
    }
    const cannotYet = copy("new_phone.cannot_yet", { name: "Trip" });

    beforeEach(() => {
      vi.mocked(toast).mockClear();
    });

    test("says it cannot be left yet, and asks nothing and sends no leave", async () => {
      const folder = holdingUntil(Date.now() + 60_000);
      const host = await menuWith([othersPhoto], shownWith(folder));
      await leaveWith(host, { answers: [], folder });
      await vi.waitFor(() => expect(toast).toHaveBeenCalledWith(cannotYet));
      expect(said()).toEqual([]);
      expect(sent()).toEqual([]);
    });

    test("the Leave line is grey while held, and red once the hold has passed", async () => {
      async function leaveLine(folder: object) {
        const host = await menuWith([othersPhoto], shownWith(folder));
        const line = host.querySelector('wa-dropdown-item[value="leave"]');
        return {
          variant: line?.getAttribute("variant"),
          isGrey: line?.querySelector(".text-muted") !== null,
        };
      }
      expect(await leaveLine(holdingUntil(Date.now() + 60_000))).toEqual({
        variant: "default",
        isGrey: true,
      });
      expect(await leaveLine(holdingUntil(Date.now() - 1))).toEqual({
        variant: "danger",
        isGrey: false,
      });
    });

    test("shows the sheet once the hold has passed", async () => {
      const folder = holdingUntil(Date.now() - 1);
      const host = await menuWith([othersPhoto], shownWith(folder));
      await leaveWith(host, { answers: [{ ok: true }], folder });
      expect(said()).toHaveLength(1);
      expect(toast).not.toHaveBeenCalled();
    });

    test("shows the sheet when the album has no hold", async () => {
      const host = await menuWith([othersPhoto], led);
      await leaveWith(host, { answers: [{ ok: true }], folder: led.folder });
      expect(said()).toHaveLength(1);
      expect(toast).not.toHaveBeenCalled();
    });

    test("an ordinary album that came back is held the same way", async () => {
      const folder = {
        ...status.folder,
        role: "reader" as const,
        leaveHeldUntil: Date.now() + 60_000,
      };
      const host = await menuWith([ownPhoto], shownWith(folder));
      await leaveWith(host, { answers: [], folder });
      await vi.waitFor(() => expect(toast).toHaveBeenCalledWith(cannotYet));
      expect(said()).toEqual([]);
      expect(sent()).toEqual([]);
    });
  });
});
